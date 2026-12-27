import { env } from "cloudflare:workers";
import { afterAll, describe, expect, it } from "vitest";
import { build } from "../scripts/site";
import { FREE_MATCHES, ROOMS_PAGE, ROOMS_SETUP } from "../site/rooms";
import { NEW_SHARES } from "../worker/app-object/made";
import type { Actor } from "../worker/apps";
import { roomOf } from "../worker/guard";
import { ROOMS } from "../worker/numbers";
import { addPublicKey } from "../worker/public-keys";
import { setup } from "../worker/schemas";
import { SITE, liveApp, madeStudio, worker } from "./agent";

/* The whole game of /docs/rooms as it stands on the page, in two pretended browsers, with the real Worker and the real room behind it. */

const GAME = "https://game.example";
const page = build()["docs/rooms.md"]!;
const code = (what: string) => page.split(`${what}:\n\n`)[1]!.replace(/^```\w+\n/, "").split("\n```")[0]!;
const setups = [...page.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, text]) => JSON.parse(text!)).filter((one) => one.rooms);
const PARTS = [1, 2, 3].map((n) => code(`Your game, game.js, part ${n}`));
const STRANGERS = code("Your game, game.js, part 4");

const until = async (what: string, is: () => unknown) => {
  for (let i = 0; i < 500; i++) {
    if (is()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error(`It never came: ${what}`);
};
const open: WebSocket[] = [];
afterAll(() => open.forEach((one) => one.close()));

/** An app with a setup of the page, and a public key for the website of the game. */
async function newApp(name: string, sent: object) {
  const actor: Actor = { user: `owner of ${name}`, workspace: name, role: "owner" };
  await madeStudio(name);
  const { app, secret } = await liveApp(actor);
  const saved = await worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(sent) });
  expect(await saved.json()).toMatchObject({ saved: true });
  return ((await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string }).key;
}

/** One open page. `disk` is what its browser stores. `more`: code under the game, and `gives` what of it the test calls. */
async function browser(key: string, disk: Record<string, string> = {}, more = "", gives = "", change = (game: string) => game) {
  const sockets: Socket[] = [];
  class Socket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: (event: { code: number }) => void;
    readyState = 0;
    real: WebSocket | null = null;
    constructor(address: string, protocols: string[]) {
      sockets.push(this);
      void worker(address.replace(/^ws/, "http").replace("PUBLIC_KEY", key), { headers: { Origin: GAME, Upgrade: "websocket", "Sec-WebSocket-Protocol": protocols.join(", ") } }).then((res) => {
        this.real = res.webSocket;
        if (!this.real) return this.onclose?.({ code: 1006 });
        open.push(this.real);
        this.readyState = 1;
        this.real.addEventListener("message", ({ data }) => this.onmessage?.({ data: String(data) }));
        this.real.addEventListener("close", ({ code }) => ((this.readyState = 3), this.onclose?.({ code })));
        this.real.accept();
        this.onopen?.();
      });
    }
    send = (data: string) => this.real!.send(data);
    close = () => ((this.readyState = 3), this.real?.close());
  }
  const fetch = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
  const localStorage = { getItem: (name: string) => disk[name] ?? null, setItem: (name: string, value: string) => void (disk[name] = value) };
  // Only what the page has: a name that the script has and the page has not fails here, as in a browser.
  const at = Object.fromEntries([...ROOMS_PAGE.matchAll(/id="(\w+)"/g)].map(([, id]) => [id!, { hidden: false, disabled: false, textContent: "", value: "", onclick: (): unknown => undefined }]));
  const soon = (run: () => void, ms: number) => setTimeout(run, ms > 5000 ? 5 : ms); // A lost connection comes back at once here.
  const given = { fetch, localStorage, WebSocket: Socket, setTimeout: soon, document: { getElementById: (id: string) => at[id] } };
  const made = await (new Function(...Object.keys(given), `return (async () => {\n${change([...PARTS, more].join("\n"))}\nreturn { ${gives} };\n})();`)(...Object.values(given)) as Promise<any>);
  const press = async (id: string) => {
    if (at[id]!.hidden || at[id]!.disabled) throw new Error(`Nobody can press ${id}.`);
    await at[id]!.onclick();
  };
  const says = (text: string) => until(text, () => at.say!.textContent.includes(text));
  /** Waits for the own turn, and takes. */
  const take = async (n: number) => {
    await until(`a turn to take ${n}`, () => !at.moves!.hidden && !at[`take${n}`]!.disabled);
    await press(`take${n}`);
  };
  return { ...made, at, disk, sockets, press, says, take };
}

describe("the whole game of the page", () => {
  it("stands on the page as it runs here", () => {
    expect(code("Your page")).toBe(ROOMS_PAGE.trimEnd());
    expect(setups[0]).toEqual(ROOMS_SETUP);
    expect(setups).toHaveLength(2);
    for (const one of setups) expect(setup.safeParse(one).error).toBeUndefined();
  });

  it("plays a match with a friend over a reload and a lost connection, then a rematch, and forgets the player", async () => {
    const key = await newApp("rooms-docs", setups[0]);
    const [one, two] = [await browser(key), await browser(key)];
    expect([one.at.lobby.hidden, one.at.start.hidden, one.at.moves.hidden, one.at.again.hidden, one.at.leave.hidden, one.disk]).toEqual([false, true, true, true, true, {}]);
    await one.press("host");
    await one.says("The code for your friend is");
    two.at.code.value = "AAAAAAAA";
    await two.press("enter");
    expect(two.at.say.textContent).toBe("That code doesn't work.");
    two.at.code.value = /is (\w+)\./.exec(one.at.say.textContent)![1]!;
    await two.press("enter");
    await one.says("is here. Press I'm ready");
    await until("the room", () => !two.at.start.hidden);
    await one.press("start");
    await two.press("start");

    // 21 sticks. The first one leaves a number that 4 divides after each turn, and wins.
    await one.take(1);
    await two.take(2);
    await one.take(2);
    await until("16 sticks", () => two.at.sticks.textContent.startsWith("16 sticks"));
    // The second one reloads the page, and the first one loses the connection.
    two.sockets[0].onclose = undefined;
    two.sockets[0].close();
    const back = await browser(key, two.disk);
    await until("the same match", () => back.at.sticks.textContent === "16 sticks left. It's your turn.");
    one.sockets[0].close();
    await back.take(3);
    await one.take(1);
    for (const n of [1, 2, 3]) {
      await back.take(n);
      await one.take(4 - n);
    }
    await one.says("You win.");
    await back.says("You lose.");

    await one.press("again");
    await back.says("wants to play again");
    await back.press("again");
    await until("a new room", () => !one.at.start.hidden && !back.at.start.hidden);
    await back.press("leave");
    await one.says("left.");
    await back.press("forget");
    expect([back.at.say.textContent, back.disk["last-stick"]]).toEqual(["This device no longer knows you.", "{}"]);
  }, 60_000);

  it("counts for nobody when one game was changed", async () => {
    const key = await newApp("rooms-docs-changed", setups[0]);
    const honest = await browser(key);
    const changed = await browser(key, {}, "", "", (game) => game.replace("sendResult([{ seat,", "sendResult([{ seat: me,").replace("{ seat: 1 - seat,", "{ seat: 1 - me,")); // It always says that it won.
    await honest.press("host");
    await honest.says("The code");
    changed.at.code.value = /is (\w+)\./.exec(honest.at.say.textContent)![1]!;
    await changed.press("enter");
    await until("the room", () => !changed.at.start.hidden);
    await honest.press("start");
    await changed.press("start");
    for (const player of [honest, changed, honest, changed, honest, changed, honest]) await player.take(3);
    for (const player of [honest, changed]) await player.says("The two games didn't agree");
  }, 60_000);

  it("finds a stranger with the part under it", async () => {
    const key = await newApp("rooms-docs-strangers", setups[1]);
    const [one, two] = [await browser(key, {}, STRANGERS, "findMatch, hear, join"), await browser(key, {}, STRANGERS, "findMatch, hear, join")];
    for (const player of [one, two]) {
      await player.join();
      await player.findMatch(player.hear);
    }
    await until("a match", () => [one, two].some(({ at }) => !at.moves.hidden && !at.take1.disabled));
    expect([one.at.lobby.hidden, two.at.lobby.hidden]).toEqual([true, true]);
  }, 60_000);
});

it("says how many matches of guests fit in a day of the free plan", () => {
  // A copy that says nothing has the limits of the free plan.
  expect(Math.round((roomOf(null).strangers * NEW_SHARES.rooms.guest) / 100 / ROOMS.booked / 10) * 10).toBe(FREE_MATCHES);
  expect(page).toContain(`about ${FREE_MATCHES} matches a day between guests`);
});
