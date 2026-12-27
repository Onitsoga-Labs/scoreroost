import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import type { App } from "../worker/apps";
import { Agent, Person, SITE, api, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";
import { limitRows, room } from "./room";

/* The calls of what players build and share: worker/calls/creations.ts, worker/public.ts and worker/pages.ts. What the engine does with them is in test/creations.test.ts, and every refusal of the docs in test/reference.test.ts. */

const TITLE = "Sly secret cave"; // In no log, no change line and no answer to an agent.
const CREATIONS = { from: "everyone", show: "after_person", contact: "https://game.example/report", tags: [{ key: "hard", title: "Hard" }] };
type Game = { app: App; secret: string; key: string };
let n = 0;
const said = async (res: Response) => {
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};
/** A call with this secret in the header: a secret key, a player's secret or none. */
const ask = async (secret: string, method: string, path: string, body?: unknown) =>
  said(await worker(`${SITE}/v1${path}`, { method, headers: { ...(secret && { Authorization: `Bearer ${secret}` }), "Idempotency-Key": `k-${++n}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
const server = (game: Game, method: string, path: string, body?: unknown) => ask(game.secret, method, path, body);
/** A call of the game, with the secret of a player. */
const play = (game: Game, secret: string, method: string, path: string, body?: unknown) => ask(secret, method, `/public/${game.key}${path}`, body);
const guestOf = async (game: Game) => (await play(game, "", "POST", "/players", {})).body as { player: string; secret: string };
const now = () => new Date().toISOString();
const setUp = async (game: Game, setup: object) => expect((await server(game, "POST", "/setup", setup)).body).toMatchObject({ saved: true });
const publish = (game: Game, player: string, more: object = {}) => server(game, "POST", `/players/${player}/creations`, { title: TITLE, content: "walls", occurred_at: now(), ...more });
const keep = async (game: Game, { code, version, changed_at }: { code: string; version: number; changed_at: string }) =>
  expect((await server(game, "POST", `/creations/${code}/decision`, { decision: "keep", version, changed_at })).body).toMatchObject({ state: "shown" });
const known = (game: Game, ...players: string[]) => Promise.all(players.map(async (player) => expect((await server(game, "POST", "/events", { player, occurred_at: now(), actions: [{ name: "go" }] })).status).toBe(200)));

const newGame = async (studio: string, setup: object = { creations: CREATIONS }): Promise<Game> => {
  await madeStudio(studio);
  const game = await liveApp({ user: `owner of ${studio}`, workspace: studio, role: "owner" });
  await setUp(game, setup);
  return game;
};

describe("what a caller cannot break", () => {
  it("reads the largest cursor of a public list, and refuses a longer one", async () => {
    const game = await newGame("levels-cursor");
    const nines = "9".repeat(15);
    for (const cursor of [nines, `${nines}.${nines}`]) expect([cursor, (await play(game, "", "GET", `/creations?cursor=${cursor}`)).status]).toEqual([cursor, 200]);
    for (const cursor of [`${nines}9`, `${nines}9.1`, `1.${nines}9`]) expect((await play(game, "", "GET", `/creations?cursor=${cursor}`)).body.error).toBe("bad_request");
  });

  it("removes the entry of an older version by its number", async () => {
    const game = await newGame("levels-entries", { creations: { ...CREATIONS, show: "at_once" }, boards: [{ key: "times", title: "Times", mode: "best", creations: true }] });
    const { code } = (await publish(game, "ann")).body;
    const score = async (score: number) => expect((await server(game, "POST", "/events", { player: "bob", occurred_at: now(), scores: [{ board: "times", creation: code, score }] })).body.scores[0].result).toBe("counted");
    await score(5);
    expect((await server(game, "PUT", `/players/ann/creations/${code}`, { content: "new", version: 1 })).body.version).toBe(2);
    await score(7);
    expect((await server(game, "DELETE", `/players/bob/entries?board=times&creation=${code}&creation_version=1`)).body.removed).toBeLessThan(2); // The alarm can have been first.
    expect((await server(game, "GET", `/players/bob/places?creation=${code}`)).body.places).toMatchObject([{ creation_version: 2, score: 7 }]);
    expect((await server(game, "DELETE", `/players/bob/entries?board=times&creation=${code}`)).body).toEqual({ removed: 1 });
  });
});

describe("the calls with a key", () => {
  let game: Game;
  let other: Game;
  let off: Game;
  let code: string;
  beforeAll(async () => {
    [game, other, off] = [await newGame("levels"), await newGame("levels-other"), await newGame("levels-off", {})];
    for (const one of [game, other, off]) await known(one, "ann", "bob");
    code = (await publish(game, "ann")).body.code;
  });

  /** Each call of a server on one creation, as `player` makes it. */
  const calls = (player: string, at = code): [string, string, unknown?][] => [
    ["GET", "/creations"],
    ["GET", `/creations/${at}`],
    ["POST", `/creations/${at}/decision`, { decision: "keep", version: 9, changed_at: now() }],
    ["GET", `/players/${player}/creations`],
    ["POST", `/players/${player}/creations`, { title: TITLE, content: "x", occurred_at: now() }],
    ["PUT", `/players/${player}/creations/${at}`, { content: "y", version: 9 }],
    ["POST", `/players/${player}/creations/${at}/hidden`, { hidden: true }],
    ["POST", `/players/${player}/creations/${at}/play`],
    ["POST", `/players/${player}/creations/${at}/like`, { liked: true }],
    ["POST", `/players/${player}/creations/${at}/report`, { reason: "other" }],
    ["POST", `/players/${player}/creations/stop`, { stop: false }],
    ["DELETE", `/players/${player}/creations/${at}`],
  ];

  it("need a secret key of the app, and a key of another app reaches nothing here", async () => {
    for (const [method, path, body] of calls("ann")) {
      for (const secret of ["", "sr_sk_nothing", game.key]) expect([path, (await ask(secret, method, path, body)).body.error]).toEqual([path, "bad_key"]);
    }
    expect((await ask(other.secret, "GET", `/creations/${code}`)).body.error).toBe("unknown_creation");
    expect((await ask(other.secret, "GET", "/creations")).body.creations).toEqual([]);
    expect((await ask(other.secret, "DELETE", `/players/ann/creations/${code}`)).body).toEqual({ deleted: false });
    expect((await ask(other.secret, "PUT", `/players/ann/creations/${code}`, { content: "y", version: 1 })).body.error).toBe("unknown_creation");
    expect((await server(game, "GET", `/creations/${code}`)).body).toMatchObject({ code, title: TITLE, content: "walls", player: "ann", state: "waiting" });
  });

  it("give a key for sending what players do, and a key for reading what is there", async () => {
    const actor = { user: "owner of levels", workspace: "levels", role: "owner" as const };
    const [sends, reads] = [await secretFor(actor, game.app, "send"), await secretFor(actor, game.app, "read")];
    const opens = async (key: string) => {
      const open: string[] = [];
      for (const [method, path, body] of calls("bob", "AAAAAAAA")) {
        const { body: answer } = await ask(key, method, path, body);
        if (!["key_only_sends", "key_only_reads"].includes(answer.error)) open.push(`${method} ${path.replace("AAAAAAAA", "x").replace("/players/bob", "")}`);
      }
      return open;
    };
    expect(await opens(sends)).toEqual(["POST /creations", "PUT /creations/x", "POST /creations/x/hidden", "POST /creations/x/play", "POST /creations/x/like", "POST /creations/x/report"]);
    expect(await opens(reads)).toEqual(["GET /creations", "GET /creations/x", "GET /creations"]);
    // Whose friend somebody is, no smaller key reads.
    await setUp(game, { friends: "codes" });
    expect((await ask(reads, "GET", "/players/ann/creations?of=friends")).body.error).toBe("key_only_reads");
    expect((await ask(game.secret, "GET", "/players/ann/creations?of=friends")).body).toEqual({ creations: [] });
  });

  it("say that the part is off, and still let a player list and delete their own", async () => {
    for (const [method, path, body] of calls("ann", "AAAAAAAA")) {
      const { status, body: answer } = await server(off, method, path, body);
      if (path.endsWith("/stop")) expect(answer).toEqual({ stopped: false });
      else if (method === "DELETE") expect(answer).toEqual({ deleted: false });
      else if (path === "/players/ann/creations" && method === "GET") expect(answer).toEqual({ creations: [] });
      else expect([method, path, status, answer]).toEqual([method, path, 409, expect.objectContaining({ error: "part_off", part: "creations" })]);
    }
    const gone = await newGame("levels-ended");
    const { code: old } = (await publish(gone, "ann")).body;
    await setUp(gone, { creations: null });
    expect((await server(gone, "GET", "/players/ann/creations")).body.creations).toMatchObject([{ code: old }]);
    expect((await publish(gone, "ann")).body.error).toBe("part_off");
    expect((await server(gone, "DELETE", `/players/ann/creations/${old}`)).body).toEqual({ deleted: true });
  });

  it("publish the same key once", async () => {
    const send = () => worker(`${SITE}/v1/players/dan/creations`, { method: "POST", headers: { Authorization: `Bearer ${game.secret}`, "Idempotency-Key": "press-1" }, body: JSON.stringify({ title: "Twice", content: "x", occurred_at: now() }) }).then(said);
    expect((await send()).body).toMatchObject({ title: "Twice", state: "waiting" });
    expect((await send()).body).toEqual({ duplicate: true });
    expect((await server(game, "GET", "/players/dan/creations")).body.creations).toHaveLength(1);
  });

  it("take the largest content, and say that a larger one is too large", async () => {
    const most = "\u0001".repeat(65_536); // JSON writes each as six characters.
    expect((await publish(game, "bob", { title: "Most", content: most })).status).toBe(200);
    expect(await publish(game, "bob", { title: "Most", content: `${most}x` })).toMatchObject({ status: 413, body: { error: "creation_too_large" } });
  });

  it("let nobody but the maker change, hide or delete one, whichever way they come", async () => {
    const [maker, stranger] = [await guestOf(game), await guestOf(game)];
    const { code: theirs, version } = (await play(game, maker.secret, "POST", "/creations", { title: TITLE, content: "x" })).body;
    for (const go of [(method: string, path: string, body?: unknown) => play(game, stranger.secret, method, path, body), (method: string, path: string, body?: unknown) => server(game, method, `/players/bob${path}`, body)]) {
      expect((await go("PUT", `/creations/${theirs}`, { content: "mine", version })).body.error).toBe("unknown_creation");
      expect((await go("POST", `/creations/${theirs}/hidden`, { hidden: true })).body.error).toBe("unknown_creation");
      expect((await go("DELETE", `/creations/${theirs}`)).body).toEqual({ deleted: false });
      // It waits, so for others it is not there.
      for (const what of ["play", "like", "report"]) expect((await go("POST", `/creations/${theirs}/${what}`, { like: { liked: true }, report: { reason: "other" } }[what])).body.error).toBe("unknown_creation");
    }
    expect((await play(game, maker.secret, "GET", `/creations/${theirs}`)).body).toMatchObject({ code: theirs, content: "x" });
    for (const secret of ["", stranger.secret]) expect((await play(game, secret, "GET", `/creations/${theirs}`)).body.error).toBe("unknown_creation");
    // A body cannot name the player.
    expect((await play(game, stranger.secret, "POST", "/creations", { title: "As ann", content: "x", player: "ann" })).body.error).toBe("bad_request");
    // The secret of a player of another app, and a player token.
    const far = await guestOf(other);
    const { token } = (await play(game, maker.secret, "POST", "/player-tokens", {})).body;
    for (const secret of [far.secret, token, game.secret]) {
      expect((await play(game, secret, "GET", "/player/creations")).body.error).toBe("bad_player_secret");
      expect((await play(game, secret, "POST", "/creations", { title: "Far", content: "x" })).body.error).toBe("bad_player_secret");
      expect((await play(game, secret, "DELETE", `/creations/${theirs}`)).body.error).toBe("bad_player_secret");
    }
  });

  it("show a game no id of the developer and no word on what waits", async () => {
    const shown = (await publish(game, "player_cara", { title: "Open cave", tags: ["hard"] })).body;
    await keep(game, shown);
    const guest = await guestOf(game);
    const answers = [
      await play(game, "", "GET", "/creations?limit=11"),
      await play(game, "", "GET", `/creations/${shown.code}`),
      await play(game, guest.secret, "GET", `/creations/${shown.code}`),
      await play(game, guest.secret, "POST", `/creations/${shown.code}/like`, { liked: true }),
      await play(game, guest.secret, "GET", "/player/creations?of=marks"),
    ];
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    expect(answers[0]!.body).toMatchObject({ creations: [{ code: shown.code, by: { handle: expect.any(String), label: expect.any(String) } }], contact: CREATIONS.contact });
    expect(answers[0]!.body.creations[0]).not.toHaveProperty("content");
    for (const { body } of answers) expect(JSON.stringify(body)).not.toMatch(/player_cara|"player"|"reports"|"reasons"|Sly secret/);
  });
});

describe("reports", () => {
  it("take one out of sight after enough known players, and a person brings it back for good", async () => {
    const game = await newGame("levels-reports", { creations: { ...CREATIONS, show: "at_once", reports: 2 } });
    await known(game, "ann", "bob", "cat", "dan");
    const { code } = (await publish(game, "ann")).body;
    const report = async (player: string) => (await server(game, "POST", `/players/${player}/creations/${code}/report`, { reason: "stolen" })).body;
    const opens = async () => (await server(game, "POST", `/players/dan/creations/${code}/play`)).status;
    expect(await report("bob")).toEqual({ reported: true, at: expect.any(String), contact: CREATIONS.contact });
    await report("bob"); // The same report again counts once.
    expect(await opens()).toBe(200);
    await report("cat");
    expect(await opens()).toBe(404);
    expect((await server(game, "GET", "/players/ann/creations")).body.creations).toMatchObject([{ code, state: "held", sentence: expect.any(String) }]);
    const [held] = (await server(game, "GET", "/creations?state=held")).body.creations;
    expect(held).toMatchObject({ code, reports: 2, reasons: { stolen: 2 } });
    await keep(game, held);
    await report("dan");
    expect(await opens()).toBe(200);
  });
});

describe("a closed app", () => {
  it("still lets a player list and delete what they made, and takes nothing new", async () => {
    const game = await newGame("levels-closed", { creations: { ...CREATIONS, show: "at_once" } });
    const guest = await guestOf(game);
    const [hers, theirs] = [(await publish(game, "ann")).body.code, (await play(game, guest.secret, "POST", "/creations", { title: TITLE, content: "x" })).body.code];
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    expect((await publish(game, "ann")).body.error).toBe("suspended");
    expect((await play(game, guest.secret, "POST", `/creations/${hers}/like`, { liked: true })).body.error).toBe("suspended");
    expect((await server(game, "GET", "/players/ann/creations?of=friends")).body.error).toBe("suspended");
    expect((await server(game, "GET", "/players/ann/creations")).body.creations).toMatchObject([{ code: hers }]);
    expect((await play(game, guest.secret, "GET", "/player/creations")).body.creations).toMatchObject([{ code: theirs }]);
    expect((await server(game, "DELETE", `/players/ann/creations/${hers}`)).body).toEqual({ deleted: true });
    expect((await play(game, guest.secret, "DELETE", `/creations/${theirs}`)).body).toEqual({ deleted: true });
  });
});

describe("a full day", () => {
  it("still lets a player hide, delete and take a like back, and asks for nothing new", async () => {
    const game = await newGame("levels-full", { creations: { ...CREATIONS, show: "at_once" } });
    await known(game, "ann", "bob");
    const [maker, friend] = [await guestOf(game), await guestOf(game)];
    const [hers, theirs] = [(await publish(game, "ann")).body.code, (await play(game, maker.secret, "POST", "/creations", { title: TITLE, content: "x" })).body.code];
    expect((await server(game, "POST", `/players/bob/creations/${hers}/like`, { liked: true })).body).toEqual({ likes: 1, liked: true });
    expect((await play(game, friend.secret, "POST", `/creations/${theirs}/like`, { liked: true })).body).toEqual({ likes: 1, liked: true });
    await limitRows(game.app.id, 0);
    for (const go of [
      () => publish(game, "ann"),
      () => play(game, maker.secret, "POST", "/creations", { title: "New", content: "x" }),
      () => server(game, "POST", `/players/bob/creations/${theirs}/like`, { liked: true }),
      () => server(game, "POST", `/players/ann/creations/${hers}/hidden`, { hidden: false }),
      () => server(game, "POST", "/players/ann/creations/stop", { stop: false }),
    ])
      expect((await go()).body.error).toBe("over_budget");
    expect((await server(game, "POST", `/players/bob/creations/${hers}/like`, { liked: false })).body).toEqual({ likes: 0, liked: false });
    expect((await play(game, friend.secret, "POST", `/creations/${theirs}/like`, { liked: false })).body).toEqual({ likes: 0, liked: false });
    expect((await server(game, "POST", `/players/ann/creations/${hers}/hidden`, { hidden: true })).body).toMatchObject({ hidden: true });
    expect((await play(game, maker.secret, "POST", `/creations/${theirs}/hidden`, { hidden: true })).body).toMatchObject({ hidden: true });
    expect((await server(game, "POST", "/players/ann/creations/stop", { stop: true })).body).toEqual({ stopped: true });
    expect((await play(game, maker.secret, "DELETE", `/creations/${theirs}`)).body).toEqual({ deleted: true });
    expect((await server(game, "DELETE", `/players/ann/creations/${hers}`)).body).toEqual({ deleted: true });
  });

  it("uses up a share of its own, and scores go on", async () => {
    const game = await newGame("levels-share", { creations: CREATIONS, boards: [{ key: "plain", title: "Plain", mode: "best" }] });
    const guest = await guestOf(game);
    await runInDurableObject(appObject(env, game.app), ({ store }) => void store.all("INSERT INTO usage_day (day, open_creations, creations) VALUES (?, 1e9, 1e9) ON CONFLICT DO UPDATE SET open_creations = 1e9, creations = 1e9", now().slice(0, 10)));
    const from = await worker(`${SITE}/v1/public/${game.key}/creations`, { method: "POST", headers: { Authorization: `Bearer ${guest.secret}`, "Idempotency-Key": "full" }, body: JSON.stringify({ title: "New", content: "x" }) });
    expect([from.status, ((await from.json()) as any).error]).toEqual([429, "share_used"]);
    expect(Number(from.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await publish(game, "ann")).body.error).toBe("share_used");
    expect((await server(game, "POST", "/events", { player: "ann", occurred_at: now(), scores: [{ board: "plain", score: 1 }] })).status).toBe(200);
  });
});

describe("the pages of the app", () => {
  const [owner, member, viewer, stranger] = ["owner", "member", "viewer", "stranger"].map((name) => new Person(`${name}@levels.test`, name === "owner" || name === "stranger")) as [Person, Person, Person, Person];
  const send = api();
  let game: Game;
  let at: string;
  let made: { code: string; version: number; changed_at: string };
  const verdict = (more: object = {}) => ({ code: made.code, version: made.version, changed_at: made.changed_at, decision: "keep", ...more });
  beforeAll(async () => {
    for (const person of [owner, member, viewer, stranger]) await person.signIn();
    const idOf = async ({ email }: Person) => (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<string>("id"))!;
    const actor = await studioOf(env.DB, await idOf(owner));
    for (const [person, role] of [[member, "member"], [viewer, "viewer"]] as const) await env.DB.prepare("INSERT INTO member VALUES (?, ?, ?, ?)").bind(actor.workspace, await idOf(person), role, Date.now()).run();
    game = await liveApp(actor);
    await setUp(game, { creations: CREATIONS, boards: [{ key: "times", title: "Times", mode: "best", creations: true, public: true }] });
    made = (await publish(game, "ann")).body;
    at = `/api/apps/${game.app.id}`;
  });

  it("show a viewer the counts only, and another studio nothing", async () => {
    expect((await send(viewer, "GET", `${at}/creations/counts`)).body).toMatchObject({ shown: 0, waiting: 1, held: 0, reported: 0, room_percent: 0 });
    for (const path of ["", `/${made.code}`]) expect(await send(viewer, "GET", `${at}/creations${path}`)).toMatchObject({ status: 403, body: { error: expect.any(String) } });
    for (const [method, path, body] of [["POST", "/creations/decide", verdict()], ["POST", "/creations/delete", { code: made.code }], ["POST", "/players/creations", { player: "ann", stop: true }]] as const)
      expect([path, (await send(viewer, method, `${at}${path}`, body)).status]).toEqual([path, 403]);
    for (const path of ["/creations", "/creations/counts", `/creations/${made.code}`]) expect([path, (await send(stranger, "GET", `${at}${path}`)).status]).toEqual([path, 404]);
    expect((await send(stranger, "POST", `${at}/creations/decide`, verdict())).status).toBe(404);
  });

  it("let a member decide about what they saw, and nothing more", async () => {
    expect((await send(member, "GET", `${at}/creations?state=waiting`)).body.creations).toMatchObject([{ code: made.code, title: TITLE, player: "ann" }]);
    expect((await send(member, "GET", `${at}/creations/${made.code}`)).body).toMatchObject({ content: "walls" });
    expect((await send(member, "POST", `${at}/creations/decide`, verdict({ version: 2 }))).body.error).toBe("creation_changed");
    expect((await send(member, "POST", `${at}/creations/decide`, verdict({ decision: "take_down" }))).body.error).toBe("bad_request"); // It needs a reason.
    expect((await send(member, "POST", `${at}/creations/decide`, verdict())).body).toMatchObject({ state: "shown" });
    expect((await send(member, "POST", `${at}/creations/decide`, verdict({ decision: "take_down", reason: "stolen", note: "Ask me first" }))).body).toMatchObject({ state: "down", reason: "stolen", note: "Ask me first" });
    expect((await send(member, "POST", `${at}/creations/delete`, { code: made.code })).status).toBe(403);
    expect((await send(member, "POST", `${at}/players/creations`, { player: "ann", stop: true })).status).toBe(403);
  });

  it("let the owner stop a player and delete one, and write down who did what without a title", async () => {
    expect((await send(owner, "POST", `${at}/players/creations`, { player: "ann", stop: true })).body).toEqual({ stopped: true });
    expect((await publish(game, "ann")).body.error).toBe("cannot_publish");
    expect((await send(owner, "POST", `${at}/players/find`, { player: "ann" })).body).toMatchObject({ no_creations: true });
    expect((await send(owner, "POST", `${at}/players/creations`, { player: "ann", stop: false })).body).toEqual({ stopped: false });
    const more = (await publish(game, "ann", { title: "Second" })).body;
    await keep(game, more);
    expect((await server(game, "POST", "/events", { player: "bob", occurred_at: now(), scores: [{ board: "times", creation: more.code, score: 7 }] })).body.scores).toMatchObject([{ result: "counted" }]);
    expect((await send(owner, "GET", `${at}/boards/times/top?creation=${more.code}`)).body).toMatchObject({ creation: more.code, creation_version: 1, of: 1, list: [{ player: "bob", score: 7 }] });
    for (const code of [made.code, more.code]) expect((await send(owner, "POST", `${at}/creations/delete`, { code })).body).toEqual({ deleted: true });
    expect((await send(owner, "POST", `${at}/creations/delete`, { code: made.code })).body).toEqual({ deleted: false });
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? ORDER BY rowid").bind(game.app.id).all<{ what: string }>();
    const lines = results.map(({ what }) => what).filter((what) => what.includes("creation"));
    expect(lines).toEqual(expect.arrayContaining([`creation.keep ${made.code}`, `creation.take_down ${made.code} stolen`, `creation.delete ${made.code}`, `creation.delete ${more.code}`]));
    expect(lines.filter((what) => what.startsWith("player.creations "))).toHaveLength(2);
    expect(lines.join()).not.toMatch(/Sly|Second|Ask me|ann/);
  });
});

describe("a coding agent", () => {
  it("turns creations on after its person agreed, and sees counts and no word of a player", async () => {
    const [person, agent] = [new Person("kay@levels.test"), new Agent()];
    await agent.ask(person);
    const { app } = (await agent.use("create_app", { name: "Nest" })).body;
    const boards = [{ key: "times", title: "Times", mode: "best", creations: true }];
    expect((await agent.use("save_setup", { app, creations: CREATIONS, boards, check: true })).body).toMatchObject({ saved: false, needs: [{ feature: "creations" }] });
    expect((await agent.use("get_status", { app })).body).not.toHaveProperty("creations");
    expect((await agent.use("save_setup", { app, creations: CREATIONS, boards })).body).toMatchObject({ error: "ask_the_person", needs: [{ feature: "creations" }] });
    expect((await agent.use("save_setup", { app, creations: CREATIONS, boards, person_agreed: ["creations"] })).body).toMatchObject({ saved: true });
    expect((await agent.use("get_setup", { app })).body).toMatchObject({ creations: { from: "everyone", show: "after_person" } });

    const object = appObject(env, { id: app, jurisdiction: "eu" });
    const { code } = (await object.publishCreation({ id: "ann" }, { title: TITLE, content: "walls", tags: [] }, "one", room(1e9), Date.now())) as { code: string };
    const status = await agent.use("get_status", { app });
    expect(status.body.creations).toEqual({ shown: 0, waiting: 1, held: 0, reported: 0, room_percent: 0 });
    const board = await agent.use("read_board", { app, board: "times" });
    expect(board.body).toMatchObject({ error: "creation_needed", message: expect.stringContaining("no tool shows you one") });
    for (const { text } of [status, board, await agent.use("get_setup", { app }), await agent.use("list_events", { app }), await agent.use("get_stats", { app })]) expect(text).not.toMatch(new RegExp(`${code}|${TITLE}|\\bann\\b|walls`));
    const { tools } = await agent.client!.listTools();
    expect(tools.filter(({ name }) => /creation/.test(name))).toEqual([]);

    // A member's agent turns nothing on, and changes nothing.
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    await env.DB.prepare("UPDATE member SET role = 'member' WHERE workspace = ?").bind(workspace).run();
    expect((await agent.use("save_setup", { app, creations: { ...CREATIONS, from: "server" }, person_agreed: ["creations"] })).body.error).toBe("not_allowed");
    expect((await agent.use("save_boards", { app, boards: [{ key: "more", title: "More", mode: "best", creations: true }] })).body.error).toBe("not_allowed");
  });
});

/** A whole example: a puzzle game whose players build levels. One file, as a developer keeps it in their repo. */
const EXAMPLE = {
  complete: true,
  names: true,
  creations: { from: "everyone", show: "after_person", contact: "https://caves.example/report", tags: [{ key: "hard", title: "Hard" }, { key: "short", title: "Short" }], reports: 2, room_mb: 50 },
  boards: [
    { key: "level-times", title: "Level times", mode: "best", order: "low", public: true, creations: true },
    { key: "level-scores", title: "Level scores", mode: "best", public: true, creations: true, unchecked: true, most: 1000, run_code: true, least_seconds: 1 },
    { key: "builders", title: "Builders", mode: "total", public: true },
  ],
};

describe("an example game, from its setup file to the end", () => {
  it("works one call after the other", async () => {
    const logged = vi.spyOn(console, "log");
    const errors = vi.spyOn(console, "error");
    const game = await newGame("caves", { ...EXAMPLE, check: false });
    expect((await server(game, "POST", "/setup", { ...EXAMPLE, check: true })).body.turned_off ?? []).toEqual([]);
    await setUp(game, EXAMPLE); // The same file again changes nothing.
    await known(game, "player_mia", "player_leo", "player_zoe");

    // Mia builds a level on a server that knows her. Nobody sees it before a person looked.
    const level = (await publish(game, "player_mia", { title: "Frozen cave", content: '{"map":"..#"}', tags: ["hard"] })).body;
    expect(level).toMatchObject({ version: 1, state: "waiting", check: "waiting", tags: ["hard"] });
    expect((await play(game, "", "GET", `/creations/${level.code}`)).body.error).toBe("unknown_creation");
    const [waits] = (await server(game, "GET", "/creations")).body.creations;
    await keep(game, waits);
    expect((await play(game, "", "GET", "/creations?tag=hard&limit=9")).body.creations).toMatchObject([{ code: level.code, title: "Frozen cave", plays: 0 }]);

    // Leo finds it by its code, typed as people type, and plays it. The time goes on its own list.
    const typed = level.code.toLowerCase();
    expect((await play(game, "", "GET", `/creations/${typed}`)).body.content).toBe('{"map":"..#"}');
    expect((await server(game, "POST", `/players/player_leo/creations/${typed}/play`)).body).toEqual({ plays: 1, counted: true });
    expect((await server(game, "POST", `/players/player_leo/creations/${typed}/play`)).body).toEqual({ plays: 1, counted: false });
    const time = (player: string, score: number, more: object = {}) => server(game, "POST", "/events", { player, occurred_at: now(), scores: [{ board: "level-times", creation: level.code, creation_version: 1, score, ...more }] });
    expect((await time("player_leo", 41200)).body.scores).toMatchObject([{ result: "counted" }]);
    expect((await time("player_mia", 39000)).body.scores).toMatchObject([{ result: "counted" }]);
    const top = (more = "") => play(game, "", "GET", `/boards/level-times/top?creation=${level.code}${more}`);
    expect((await top()).body).toMatchObject({ creation: level.code, creation_version: 1, of: 2, list: [{ place: 1, score: 39000 }, { place: 2, score: 41200 }] });
    expect((await play(game, "", "GET", "/boards/level-times/top")).body.error).toBe("creation_needed");
    expect((await server(game, "GET", `/players/player_leo/places?creation=${level.code}`)).body.places).toMatchObject([{ board: "level-times", place: 2 }]);
    expect((await server(game, "POST", "/cards", { player: "player_mia", board: "level-times", creation: level.code })).body.url).toContain("/card/");

    // A guest of the game likes it, and a round of the game goes on the board that takes faked scores.
    const guest = await guestOf(game);
    expect((await play(game, guest.secret, "POST", `/creations/${level.code}/like`, { liked: true })).body).toEqual({ likes: 1, liked: true });
    const { run } = (await play(game, guest.secret, "POST", "/runs", { board: "level-scores" })).body;
    await new Promise((done) => setTimeout(done, 1100));
    expect((await play(game, guest.secret, "POST", "/events", { scores: [{ board: "level-scores", creation: level.code, score: 500, run }] })).body.scores).toMatchObject([{ result: "counted" }]);

    // Mia changes the map. It waits again, and gets an empty list.
    const changed = (await server(game, "PUT", `/players/player_mia/creations/${level.code}`, { content: '{"map":".#."}', version: 1 })).body;
    expect(changed).toMatchObject({ version: 2, state: "waiting" });
    expect((await time("player_leo", 40000)).body.scores).toMatchObject([{ reason: "unknown_creation" }]);
    await keep(game, changed);
    expect((await time("player_leo", 40000)).body.scores).toMatchObject([{ reason: "creation_changed" }]);
    expect((await top("&limit=5")).body).toMatchObject({ creation_version: 2, of: 0 });

    // The guest publishes one of their own. A report of a guest reaches a person. Two of known players would take it out of sight, but a person has seen this version.
    const bad = (await play(game, guest.secret, "POST", "/creations", { title: "Bad cave", content: "x" })).body;
    await keep(game, bad);
    const other = await guestOf(game);
    expect((await play(game, other.secret, "POST", `/creations/${bad.code}/report`, { reason: "hate" })).body).toMatchObject({ reported: true, contact: EXAMPLE.creations.contact });
    expect((await server(game, "GET", "/creations?state=reported")).body.creations).toMatchObject([{ code: bad.code, state: "shown", reports: 0, reasons: { hate: 1 } }]);
    for (const player of ["player_leo", "player_zoe"]) expect((await server(game, "POST", `/players/${player}/creations/${bad.code}/report`, { reason: "hate" })).status).toBe(200);
    expect((await play(game, guest.secret, "GET", "/player/creations")).body.creations).toMatchObject([{ code: bad.code, state: "shown" }]);
    const [reported] = (await server(game, "GET", "/creations?state=reported")).body.creations;
    expect((await server(game, "POST", `/creations/${bad.code}/decision`, { decision: "take_down", reason: "hate", note: "Please be kind", version: reported.version, changed_at: reported.changed_at })).body).toMatchObject({ state: "down" });
    expect((await play(game, guest.secret, "GET", "/player/creations")).body.creations).toMatchObject([{ state: "down", taken_down: { reason: "hate", note: "Please be kind", contact: EXAMPLE.creations.contact } }]);
    expect((await play(game, other.secret, "GET", "/player/creations?of=marks")).body.marks).toMatchObject([{ code: bad.code, report: { decision: "taken_down" } }]);

    // The guest signs in: what they built and liked moves along. Then everybody can have their data and go.
    expect((await server(game, "POST", "/players/player_zoe/merge", { guest: guest.player })).status).toBe(200);
    const copy = (await server(game, "GET", "/players/player_zoe")).body;
    expect(copy.creations).toMatchObject([{ code: bad.code, content: "x" }]);
    expect(copy.creation_marks).toEqual(expect.arrayContaining([expect.objectContaining({ code: level.code })]));
    expect((await server(game, "DELETE", `/players/player_mia?occurred_at=${encodeURIComponent(now())}`)).body).toMatchObject({ deleted: true });
    expect((await server(game, "GET", `/creations/${level.code}`)).body.error).toBe("unknown_creation");
    expect((await server(game, "GET", "/players/player_leo")).body.entries).toEqual([]);

    // Not one line of a log names a player, a code or a word of theirs.
    const lines = JSON.stringify([...logged.mock.calls, ...errors.mock.calls]);
    expect(lines).not.toMatch(new RegExp(`player_(mia|leo|zoe)|Frozen|Bad cave|be kind|${level.code}|${bad.code}`));
  });
});
