import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { type Actor, createApp } from "../worker/apps";
import { guide } from "../worker/guide";
import { addPublicKey } from "../worker/public-keys";
import { SITE, madeStudio, secretFor, worker } from "./agent";

/*
 * The sample for a game without a server, taken out of the guide and run as it stands against the real Worker.
 * The test is the game: it fills in load() and save(), and it sends what a browser would add.
 */

const GAME = "https://game.example";
const text = guide("no_server", SITE);
const [fill, sample, small, action] = [...text.matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!) as [string, string, string, string];
const boards = JSON.parse(/```json\n(.*)\n```/.exec(text)![1]!) as object;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse("2026-12-23T12:30:00Z"));
});
afterAll(() => vi.useRealTimers());

/** `studio`: another one for tests that need many keys, because a person makes only so many in an hour. */
async function newApp(studio = "sample") {
  const actor: Actor = { user: `user of ${studio}`, workspace: studio, role: "owner" };
  await madeStudio(studio);
  const app = (await createApp(env.DB, actor, "sample"))!;
  const secret = await secretFor(actor, app);
  const saved = await worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(boards) });
  expect(await saved.json()).toMatchObject({ saved: true });
  const { key } = (await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string };
  return { app, key, secret };
}

/** One start of the game on one device. `disk` is its save, which stays between starts. `net` is its connection. */
async function device(key: string, disk: { kept?: unknown } = {}) {
  const net = { down: false, lost: false, sent: [] as string[] };
  const send = async (url: string, init: RequestInit = {}) => {
    net.sent.push(`${init.method ?? "GET"} ${new URL(url).pathname.replace(/.*PUBLIC_KEY/, "")}`);
    if (net.down) throw new TypeError("offline");
    const res = await worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
    // The server took it, and the answer did not arrive.
    if (net.lost) throw new TypeError("lost");
    return res;
  };
  const load = async () => structuredClone(disk.kept);
  const save = async (value: unknown) => void (disk.kept = structuredClone(value));
  // The developer's two functions take the place of the empty ones. All the rest runs as the guide has it.
  const game = await new Function("load", "save", "fetch", `return (async () => {\n${sample}\nreturn { join, startRound, finishRound, myPlace, leave };\n})();`)(load, save, send);
  return { ...game, net, disk } as {
    join(): Promise<boolean>;
    startRound(): Promise<void>;
    finishRound(score: number): Promise<any>;
    myPlace(): Promise<any>;
    leave(): Promise<boolean>;
    net: typeof net;
    disk: typeof disk & { kept?: any };
  };
}
const play = () => vi.setSystemTime(Date.now() + 11_000);

describe("the sample of the guide for a game without a server", () => {
  it("leaves load() and save() to the developer", () => {
    expect([...fill.matchAll(/async function (\w+)/g)].map(([, name]) => name)).toEqual(["load", "save"]);
    expect(sample).not.toMatch(/function (load|save)\b/);
  });

  it("joins, counts, keeps a result through a fault, waits when told, and removes the player", async () => {
    const { app, key } = await newApp();
    const first = await device(key);

    // Nothing is sent before the player asked to join.
    await first.startRound();
    await first.finishRound(5);
    expect([first.net.sent, first.disk.kept]).toEqual([[], undefined]);

    // A second press while the first one runs, and one after it: one player.
    expect(await Promise.all([first.join(), first.join()])).toEqual([true, true]);
    expect(await first.join()).toBe(true);
    expect(first.net.sent).toEqual(["POST /players"]);
    // The id stays beside the secret: a player who asks for their data needs it.
    expect(first.disk.kept).toEqual({ player: expect.stringMatching(/^open-/), secret: expect.stringMatching(/^sr_ps_/) });
    const { player } = first.disk.kept;
    await first.startRound();
    play();
    expect(await first.finishRound(700)).toMatchObject({ duplicate: false, scores: [{ result: "counted" }] });
    expect(first.disk.kept).toEqual({ player, secret: expect.any(String) });
    expect(await first.myPlace()).toMatchObject({ unchecked: true, place: 1, of: 1, list: [{ score: 700, me: true }] });

    // Offline at the end of a round: the result is saved, and no new run takes the place of its run.
    await first.startRound();
    play();
    first.net.down = true;
    expect(await first.finishRound(800)).toEqual({ error: "offline" });
    expect(first.disk.kept.waiting).toEqual({ key: expect.any(String), at: Date.now(), board: "arcade", score: 800, run: expect.any(String) });
    first.net.sent.length = 0;
    await first.startRound();
    expect(first.net.sent).toEqual(["POST /events"]);

    // The next start of the game sends it.
    const second = await device(key, first.disk);
    expect([second.net.sent, second.disk.kept.waiting]).toEqual([["POST /events"], undefined]);
    expect((await second.myPlace()).list[0].score).toBe(800);

    // The answer gets lost: the same key again counts once.
    await second.startRound();
    play();
    second.net.lost = true;
    await second.finishRound(900);
    second.net.lost = false;
    expect(second.disk.kept.waiting).toBeDefined();
    second.net.sent.length = 0;
    await second.startRound();
    expect([second.net.sent, second.disk.kept.waiting]).toEqual([["POST /events", "POST /runs"], undefined]);

    // Games used their part of the day: the result waits as long as the server says.
    const used = (n: number) =>
      runInDurableObject(appObject(env, app), ({ store }) => void store.all("UPDATE usage_day SET open_calls = ?", n));
    play();
    await used(1e9);
    expect(await second.finishRound(950)).toMatchObject({ error: "games_share_used" });
    await used(0);
    second.net.sent.length = 0;
    await second.startRound();
    expect([second.net.sent, second.disk.kept.waiting?.score]).toEqual([[], 950]);
    vi.setSystemTime(Date.parse("2026-12-23T13:00:01Z"));
    await second.startRound();
    expect([second.net.sent, second.disk.kept.waiting]).toEqual([["POST /events", "POST /runs"], undefined]);
    expect((await second.myPlace()).list[0].score).toBe(950);

    // The player removes their scores. A second device with the same secret learns that it is worth nothing.
    const copy = await device(key, { kept: structuredClone(second.disk.kept) });
    const late = await device(key, { kept: structuredClone(second.disk.kept) });
    expect(await second.leave()).toBe(true);
    expect(second.disk.kept).toEqual({});
    // Gone is gone, whoever removed them. With no player left, nothing is sent.
    expect([await late.leave(), late.disk.kept]).toEqual([true, {}]);
    second.net.sent.length = 0;
    expect([await second.leave(), second.net.sent]).toEqual([true, []]);
    await copy.startRound();
    expect(copy.disk.kept).toEqual({});
    expect(await copy.join()).toBe(true);
  });
});

describe("what the guide says beside the sample", () => {
  /** A call of the list "for any engine", as a phone game sends it. */
  const caller = (key: string) => async (method: string, path: string, body?: object, bearer?: string, id?: string) => {
    const headers = { ...(bearer && { Authorization: `Bearer ${bearer}` }), ...(id && { "Idempotency-Key": id }) };
    return (await worker(`${SITE}/v1/public/${key}${path}`, { method, headers, body: body && JSON.stringify(body) })).json<any>();
  };
  const server = (secret: string, path: string, body: object) =>
    worker(`${SITE}/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) }).then((res) => res.json<any>());

  it("names a guest with the small function, for the right token only, and gives them a streak", async () => {
    const { key, secret } = await newApp();
    await server(secret, "/setup", { names: true, streaks: [{ key: "days", title: "Days", on: "played" }] });
    const game = caller(key);
    const [ann, bob] = [await game("POST", "/players", {}), await game("POST", "/players", {})];
    const { token } = await game("POST", "/player-tokens", {}, ann.secret);
    const send = (url: string, init?: RequestInit) => worker(url.replace("PUBLIC_KEY", key), init);
    const setName = new Function("fetch", "process", `${small}\nreturn setName;`)(send, { env: { SCOREROOST_KEY: secret } });
    for (const [player, by] of [[bob.player, token], [ann.player, "sr_pt_wrong"], ["nobody", token], ["nobody", "sr_pt_wrong"]]) expect(await setName(player, by, "Nightjar")).toEqual({ error: "not_this_player" });
    expect(await setName(ann.player, token, "Nightjar")).toMatchObject({ name: { result: "set" } });
    expect(await server(secret, "/events", { player: ann.player, occurred_at: new Date().toISOString(), actions: [{ name: "played" }] })).toMatchObject({ streaks: [{ streak: "days", run: 1 }] });
    expect(await game("GET", "/progress", undefined, token)).toMatchObject({ name: "Nightjar", streaks: [{ run: 1 }] });
  });

  it("counts a streak and an achievement with the small addition, also after a fault, and once", async () => {
    const { key, secret } = await newApp();
    const [, marks] = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, code]) => JSON.parse(code!));
    expect(await server(secret, "/setup", marks)).toMatchObject({ saved: true });
    let kept: any;
    let fault = "";
    const net = async (url: string, init: RequestInit = {}) => {
      if (fault === "down") throw new TypeError("offline");
      const res = await worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
      if (fault === "lost") throw new TypeError("lost");
      return res;
    };
    const { join, did, sendDid } = await new Function("load", "save", "fetch", `return (async () => {\n${sample}\n${action}\nreturn { join, did, sendDid };\n})();`)(async () => undefined, async (value: unknown) => void (kept = structuredClone(value)), net);
    expect(await did("round_done")).toBeUndefined();
    await join();
    expect(await did("round_done")).toMatchObject({ streaks: [{ streak: "arcade-days", run: 1, unchecked: true }], goals: [] });
    for (fault of ["down", "lost"]) await did("round_done");
    fault = "";
    expect(kept.did).toHaveLength(2);
    await sendDid();
    expect(kept.did).toEqual([]);
    for (let i = 0; i < 6; i++) await did("round_done");
    expect(await did("round_done")).toMatchObject({ goals: [{ goal: "ten-rounds", level: 1, unchecked: true }] });
    // One that nothing counts does not hold up the next one.
    expect(await did("nothing")).toMatchObject({ error: "unknown_action" });
    expect(kept.did).toEqual([]);
  });

  it("makes the calls of the list, and reads the badges from the boards", async () => {
    const { key, secret } = await newApp();
    const limits = { public: true, run_code: true, least_seconds: 10, unchecked: true };
    const more = [{ key: "daily", title: "Daily", mode: "best", period: "day", most: 100_000, ...limits }, { key: "rounds", title: "Rounds", mode: "total", most: 1, ...limits }];
    expect(await server(secret, "/boards", { boards: more })).toMatchObject({ saved: true });
    const game = caller(key);
    const made = await game("POST", "/players", {});
    const runs = async () => Promise.all(["arcade", "daily", "rounds"].map(async (board) => ({ board, score: board === "rounds" ? 1 : 1234, run: (await game("POST", "/runs", { board }, made.secret)).run })));
    const [old, scores] = [await runs(), await runs()];
    play();
    // A new run ends the older one.
    expect((await game("POST", "/events", { scores: old }, made.secret, "old")).scores.map(({ reason }: any) => reason)).toEqual(["run_used", "run_used", "run_used"]);
    expect((await game("POST", "/events", { scores: [{ ...scores[0], score: 12.34 }] }, made.secret, "part")).error).toBe("bad_request");
    expect((await game("POST", "/events", { scores: [...scores, scores[0]] }, made.secret, "four")).error).toBe("bad_request");
    expect((await game("POST", "/events", { scores }, made.secret, "one")).scores.map(({ result }: any) => result)).toEqual(["counted", "counted", "counted"]);
    expect(await game("POST", "/events", { scores }, made.secret, "one")).toMatchObject({ duplicate: true });

    const { token } = await game("POST", "/player-tokens", {}, made.secret);
    expect((await game("GET", "/boards/arcade/top?limit=10")).list).toMatchObject([{ place: 1, score: 1234 }]);
    const mine = async (path: string) => (await game("GET", `/boards/${path}`, undefined, token));
    expect((await mine("arcade/view")).list).toMatchObject([{ me: true, score: 1234 }]);
    expect((await mine("rounds/view")).list).toMatchObject([{ me: true, score: 1 }]);
    expect([(await mine("daily/view?period=2026-12-23")).place, (await mine("daily/view?period=2026-12-21")).place]).toEqual([1, null]);

    const { code } = await game("POST", "/move-code", {}, made.secret);
    const moved = await game("POST", "/moves", { code });
    expect(moved.player).toBe(made.player);
    expect(await game("DELETE", "/player", undefined, moved.secret)).toEqual({ deleted: true });
    expect((await game("GET", "/boards/arcade/top?limit=10")).list).toEqual([]);
  });

  it("refuses a browser when the key has no website, and lets a phone game pass", async () => {
    const { app, key } = await newApp();
    const { key: bare } = (await addPublicKey(env.DB, { user: "user of sample", workspace: "sample", role: "owner" }, app, { name: "phone", origins: [] })) as { key: string };
    const read = async (which: string, headers = {}) => (await worker(`${SITE}/v1/public/${which}/boards/arcade/top`, { headers })).status;
    expect([await read(bare), await read(bare, { Origin: GAME }), await read(key, { Origin: "http://localhost:5173" }), await read(key, { Origin: GAME })]).toEqual([200, 403, 403, 200]);
    expect((await worker(`${SITE}/embed/${bare}/arcade`)).headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });
});

describe("the samples of the guide for online status", () => {
  const [ofGame, ofServer] = [...guide("online", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!) as [string, string];
  const post = async (secret: string, path: string, body: object, method = "POST") =>
    (await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) })).json<any>();
  const wait = async (until: () => unknown) => {
    for (let i = 0; i < 100 && !until(); i++) await new Promise((done) => setTimeout(done, 10));
    expect(until()).toBeTruthy();
  };

  it("connect a game, ping, come back after a lost connection, and stop with the switch", async () => {
    const { key, secret } = await newApp("online");
    expect(await post(secret, "/setup", { friends: "open", online: true })).toMatchObject({ saved: true });
    const opened: any[] = [];
    /** What a browser's WebSocket does, through the whole Worker. */
    class Socket {
      onmessage?: (event: { data: string }) => void;
      onclose?: () => void;
      real: WebSocket | null = null;
      heard: string[] = [];
      constructor(address: string, protocols: string[]) {
        opened.push(this);
        void worker(address.replace(/^ws/, "http").replace("PUBLIC_KEY", key), { headers: { Origin: GAME, Upgrade: "websocket", "Sec-WebSocket-Protocol": protocols.join(", ") } }).then((res) => {
          this.real = res.webSocket;
          if (!this.real) return this.onclose?.();
          this.real.addEventListener("message", ({ data }) => (this.heard.push(String(data)), this.onmessage?.({ data: String(data) })));
          this.real.addEventListener("close", () => this.onclose?.());
          this.real.accept();
        });
      }
      send = (text: string) => this.real!.send(text);
      close = () => this.real?.close();
    }
    const timers = new Map<number, { run: () => void; ms: number }>();
    let last = 0;
    const set = (run: () => void, ms: number) => (timers.set(++last, { run, ms }), last);
    const clear = (id: number) => void timers.delete(id);
    const player = async () => {
      let disk: unknown;
      const send = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
      const game = await new Function("load", "save", "fetch", "WebSocket", "setTimeout", "clearTimeout", "setInterval", "clearInterval", `return (async () => {\n${sample}\n${ofGame}\nreturn { join, showOnline, goOnline, goOffline, friends: () => call("GET", "/friends", undefined, state.secret), code: () => call("POST", "/friend-code", {}, state.secret), use: (code) => call("POST", "/friends", { code }, state.secret) };\n})();`)(
        async () => disk, async (value: unknown) => void (disk = structuredClone(value)), send, Socket, set, clear, set, clear);
      await game.join();
      return game;
    };
    const [one, two] = [await player(), await player()];
    expect(await two.use((await one.code()).code)).toHaveProperty("friend");
    expect(await one.showOnline(true)).toMatchObject({ show_online: true });
    expect(await two.showOnline(true)).toMatchObject({ show_online: true });
    await wait(() => timers.size === 4); // Of each: the ping, and the next connection.
    expect((await one.friends()).people).toEqual([expect.objectContaining({ online: true })]);
    expect([...timers.values()].map(({ ms }) => ms).sort()).toEqual([3_000_000, 3_000_000, 60_000, 60_000]);
    [...timers.values()].filter(({ ms }) => ms === 60_000).forEach(({ run }) => run());
    await wait(() => opened.every(({ heard }) => heard.includes("pong")));
    // The connection of the second is lost. It waits, connects again and shows once more.
    opened[1].real.close();
    opened[1].onclose();
    expect(timers.size).toBe(3);
    const wait2 = [...timers.values()].at(-1)!;
    expect(wait2.ms).toBeLessThan(60_000);
    wait2.run();
    await wait(() => opened.length === 3 && opened[2].heard.length);
    expect((await one.friends()).people[0].online).toBe(true);
    // Off ends it, with no try after it.
    expect(await two.showOnline(false)).toMatchObject({ show_online: false });
    expect((await one.friends()).people[0]).not.toHaveProperty("online");
    expect(opened).toHaveLength(3);
    // One that is refused each time stops by itself.
    timers.clear();
    await two.goOnline();
    for (let tries = 1; tries <= 8; tries++) {
      await wait(() => timers.size);
      const [[id, next]] = [...timers] as [[number, { run: () => void; ms: number }]];
      expect(next.ms).toBeLessThan(Math.min(60_000 * 2 ** (tries - 1), 300_000));
      timers.delete(id);
      next.run();
    }
    await wait(() => opened.length === 12);
    await new Promise((done) => setTimeout(done, 100));
    expect([opened.length, timers.size]).toEqual([12, 0]);
  });

  it("save the switch and make a token on a server", async () => {
    const { secret } = await newApp("online");
    expect(await post(secret, "/setup", { friends: "open", online: true })).toMatchObject({ saved: true });
    await post(secret, "/events", { player: "ann", occurred_at: new Date().toISOString(), actions: [{ name: "go" }] });
    const { showOnline, onlineToken } = new Function("fetch", "process", "user", `${ofServer}\nreturn { showOnline, onlineToken };`)(worker, { env: { SCOREROOST_KEY: secret } }, { id: "ann" });
    expect(await showOnline(true)).toMatchObject({ show_online: true });
    expect(await onlineToken()).toMatchObject({ token: expect.stringMatching(/^sr_pt_/) });
  });
});

describe("the samples of the guide for friends", () => {
  const [ofServer, ofGame] = [...guide("friends", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!) as [string, string];
  const post = async (secret: string, path: string, body: object) =>
    (await worker(`${SITE}/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(body) })).json<any>();

  it("work on a server", async () => {
    const { secret } = await newApp("friends");
    expect(await post(secret, "/setup", { friends: "open", boards: [{ key: "wins", title: "Wins", mode: "best" }] })).toMatchObject({ saved: true });
    for (const [player, score] of [["ann", 3], ["bob", 7], ["cid", 9]] as const) await post(secret, "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "wins", score }] });
    const names = "friendCode, useCode, askOrAccept, block, remove, allowRequests, people, friendsBoard";
    const of = (id: string) => new Function("fetch", "process", "user", `${ofServer}\nreturn { ${names} };`)(worker, { env: { SCOREROOST_KEY: secret } }, { id }) as Record<string, (...args: any[]) => Promise<any>>;
    const [ann, bob, cid] = [of("ann"), of("bob"), of("cid")];
    const { code } = await ann.friendCode!();
    expect(await bob.useCode!(code)).toMatchObject({ friend: { player: "ann" } });
    expect(await bob.useCode!("AAAAAAAA")).toMatchObject({ error: "wrong_friend_code" });
    expect(await cid.askOrAccept!("ann")).toMatchObject({ error: "cannot_ask" });
    expect(await ann.allowRequests!(true)).toMatchObject({ takes_requests: true });
    expect(await cid.askOrAccept!("ann")).toEqual({ is: "asked" });
    expect(await ann.askOrAccept!("cid")).toEqual({ is: "friend" });
    const first = await ann.people!("friends");
    expect(first.people.map(({ player }: any) => player)).toEqual(["bob", "cid"]);
    expect((await ann.friendsBoard!("wins")).list.map(({ player }: any) => player)).toEqual(["cid", "bob", "ann"]);
    expect([await ann.block!("cid"), await ann.remove!("bob")]).toEqual([{ is: "block" }, { removed: true }]);
    expect((await ann.people!("friends")).people).toEqual([]);
  });

  it("work in a game without one, with both buttons beside a person", async () => {
    const { key, secret } = await newApp("friends");
    expect(await post(secret, "/setup", { friends: "open" })).toMatchObject({ saved: true });
    // What the row needs of a browser.
    const element = (tag: string): any => ({ tag, children: [] as any[], gone: false, appendChild(child: any) { this.children.push(child); return child; }, remove() { this.gone = true; } });
    const page = { createElement: element };
    const player = async () => {
      let disk: unknown;
      const send = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
      const names = "join, startRound, finishRound, friendCode, useCode, askOrAccept, block, remove, allowRequests, people, row, friendsBoard";
      const game = await new Function("load", "save", "fetch", "document", `return (async () => {\n${sample}\n${ofGame}\nreturn { ${names} };\n})();`)(async () => disk, async (value: unknown) => void (disk = structuredClone(value)), send, page);
      await game.join();
      await game.startRound();
      play();
      await game.finishRound(20);
      return game;
    };
    const [one, two] = [await player(), await player()];
    const befriend = async () => expect(await two.useCode((await one.friendCode()).code)).toHaveProperty("friend.handle");
    await befriend();
    expect(await one.friendsBoard()).toMatchObject({ of: 2, list: [{}, {}] });
    for (const which of [0, 1]) {
      const { people } = await one.people("friends");
      expect(people).toHaveLength(1);
      const line = one.row(people[0]);
      expect(line.children.map(({ textContent }: any) => textContent)).toEqual([people[0].label, "Remove", "Block"]);
      await line.children[1 + which].onclick();
      expect([line.gone, (await two.people("friends")).people]).toEqual([true, []]);
      if (which === 0) await befriend();
    }
    const { people } = await one.people("blocked");
    expect(await one.remove(people[0])).toEqual({ removed: true });
    expect(await one.askOrAccept(people[0])).toMatchObject({ error: "friend_sign_in_first" });
    expect(await one.allowRequests(true)).toMatchObject({ takes_requests: true });
  });
});
