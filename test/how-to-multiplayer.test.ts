import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { HANDS_DAYS, HANDS_FILE, HANDS_FIND, HANDS_PHASER, HANDS_SETUP, HANDS_STRANGERS } from "../site/how-to";
import type { Actor } from "../worker/apps";
import { ROOMS } from "../worker/numbers";
import { addPublicKey } from "../worker/public-keys";
import { setup } from "../worker/schemas";
import { SITE, liveApp, madeStudio, worker } from "./agent";
import { turns } from "./wait";

/* The game of /docs/multiplayer-web-game, taken from the page as a reader copies it, in two pretended browsers against the real Worker and the real room. */

const GAME = "http://localhost:8000";
const page = build()["docs/multiplayer-web-game.md"]!;
const code = (what: string) => page.split(`${what}:\n\n`)[1]!.replace(/^```\w*\n/, "").split("\n```")[0]!;
const setups = [...page.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, text]) => JSON.parse(text!));
const FILE = code("Your game, index.html");
const [HTML, SCRIPT] = FILE.split('<script type="module">') as [string, string];

const open: WebSocket[] = [];
beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => {
  open.forEach((one) => one.close());
  vi.useRealTimers();
});

const until = async (what: string, is: () => unknown) => {
  for (let i = 0; i < 500; i++) {
    if (is()) return;
    await turns(20);
  }
  throw new Error(`It never came: ${what}`);
};

/** An app with a setup of the page, and a public key for the reader's own computer. */
async function newApp(name: string, sent: object) {
  const actor: Actor = { user: `owner of ${name}`, workspace: name, role: "owner" };
  await madeStudio(name);
  const { app, secret } = await liveApp(actor);
  const saved = await worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(sent) });
  expect(await saved.json()).toMatchObject({ saved: true });
  return ((await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string }).key;
}

/** One window with the file. `disk` is what its browser stores, `more` a part that the reader adds, and `given` what that part needs. */
async function browser(key: string, { disk = {}, more = "", html = HTML, given = {}, change = (script) => script }: { disk?: Record<string, string>; more?: string; html?: string; given?: object; change?: (script: string) => string } = {}) {
  const sockets: Socket[] = [];
  const heard: string[] = [];
  const sent: string[] = [];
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
        this.real.addEventListener("message", ({ data }) => (heard.push(String(data)), this.onmessage?.({ data: String(data) })));
        this.real.addEventListener("close", ({ code }) => ((this.readyState = 3), this.onclose?.({ code })));
        this.real.accept();
        this.onopen?.();
      });
    }
    send = (data: string) => (sent.push(data), this.real!.send(data));
    close = () => ((this.readyState = 3), this.real?.close());
  }
  const fetch = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
  const localStorage = { getItem: (name: string) => disk[name] ?? null, setItem: (name: string, value: string) => void (disk[name] = value) };
  // Only what the page has: a name that the script has and the page has not fails here, as in a browser.
  const at = Object.fromEntries([...html.matchAll(/id="(\w+)"/g)].map(([, id]) => [id!, { hidden: false, disabled: false, textContent: "", value: "", onclick: (): unknown => undefined }]));
  // The seconds before a round pass at once, by the clock that the room reads too. A lost connection comes back at once.
  const soon = (run: () => void, ms: number) =>
    setTimeout(() => {
      if (ms > 100 && ms <= ROOMS.ahead * 1000 + 20) vi.setSystemTime(Date.now() + ms);
      run();
    }, 5);
  const names = { fetch, localStorage, WebSocket: Socket, setTimeout: soon, document: { getElementById: (id: string) => at[id] }, ...given };
  await new Function(...Object.keys(names), `return (async () => {\n${change(SCRIPT.replace("</script>", ""))}\n${more}\n})();`)(...Object.values(names));
  const press = async (id: string) => {
    if (at[id]!.hidden || at[id]!.disabled) throw new Error(`Nobody can press ${id}.`);
    await at[id]!.onclick();
  };
  const says = (text: string) => until(`${text} (it says: ${at.say!.textContent} ${at.round!.textContent})`, () => at.say!.textContent.includes(text));
  const pick = async (hand: string, round: number) => {
    await until(`round ${round}`, () => at.round!.textContent.startsWith(`Round ${round} of`) && !at.hands!.hidden && !at[hand]!.disabled);
    await press(hand);
  };
  return { at, disk, sockets, heard, sent, press, says, pick } as any;
}
type Window = Awaited<ReturnType<typeof browser>>;

/** Two windows in one room, by the code, and both ready. */
async function start(one: Window, two: Window) {
  await one.press("host");
  await one.says("The code for your friend is");
  two.at.code.value = /is (\w+)\./.exec(one.at.say.textContent)![1]!;
  await two.press("enter");
  await one.says("is here. Press I'm ready");
  await until("the room", () => !two.at.start.hidden);
  await one.press("start");
  await two.press("start");
}

describe("the game of the guide", () => {
  it("stands on the page as it runs here, with setups that save", () => {
    expect(FILE).toBe(HANDS_FILE.trimEnd());
    expect(setups).toEqual([HANDS_SETUP, HANDS_STRANGERS, HANDS_DAYS]);
    for (const one of setups) expect(setup.safeParse(one).error).toBeUndefined();
    expect(code("Your game, its button")).toBe(HANDS_FIND);
    expect(code("Your game, with Phaser")).toBe(HANDS_PHASER);
    // Each piece that the page explains is in the file, letter by letter.
    for (const what of ["the player", "the room code", "the socket", "a move", "the end of a round", "the result", "the way back"]) expect(FILE, what).toContain(code(`Your game, ${what}`));
  });

  it("plays five rounds with a lost connection and a reload, hides each hand, then a rematch, and forgets the player", async () => {
    const key = await newApp("how-to-hands", setups[0]);
    const [one, two] = [await browser(key), await browser(key)];
    expect([one.at.lobby.hidden, one.at.start.hidden, one.at.hands.hidden, one.at.again.hidden, one.at.leave.hidden, one.disk]).toEqual([false, true, true, true, true, {}]);
    two.at.code.value = "AAAAAAAA";
    await two.press("enter");
    expect(two.at.say.textContent).toBe("That code doesn't work.");
    await start(one, two);

    await one.pick("rock", 1);
    await two.says("has picked.");
    expect(two.heard.join()).not.toContain('"hand"'); // Not even a changed game can read it.
    await two.pick("scissors", 1);
    await one.says("You: rock.");
    await two.says("You: scissors.");

    // The first one loses the connection and picks before it is back. The move waits, and counts once.
    await until("round 2", () => one.at.round.textContent.includes("Pick one."));
    one.sockets[0].close();
    await one.pick("paper", 2);
    await until("the way back", () => one.sockets.length === 2);
    await two.pick("rock", 2);
    await one.says("You: paper.");
    expect(one.at.round.textContent).toContain("You 2, ");

    // The second one reloads the page after a pick, and finds the pick and the score again.
    await two.pick("paper", 3);
    await one.says("has picked.");
    two.sockets[0].onclose = undefined;
    two.sockets[0].close();
    const back = await browser(key, { disk: two.disk });
    await until("the same round", () => back.at.round.textContent.startsWith("Round 3 of 5. You 0, ") && back.at.round.textContent.includes("Waiting for"));
    await one.pick("paper", 3);
    await one.says("Nobody gets the point.");
    await back.pick("paper", 4);
    await one.pick("rock", 4);
    await back.pick("rock", 5);
    await one.pick("paper", 5);
    await one.says("You win.");
    await back.says("You lose.");
    expect([one.at.round.textContent, back.at.round.textContent].map((line) => /You \d/.exec(line)![0])).toEqual(["You 3", "You 1"]);
    expect(JSON.parse(one.heard.findLast((line: string) => line.includes('"ended"'))!)).toMatchObject({ why: "result", counts: true, result: [{ seat: 0, place: 1, score: 3 }, { seat: 1, place: 2, score: 1 }] });

    await one.press("again");
    await back.says("wants to play again");
    await back.press("again");
    await until("a new room", () => !one.at.start.hidden && !back.at.start.hidden);
    for (const player of [one, back]) expect(player.at.say.textContent).not.toContain("The code");
    await one.press("start");
    await back.press("start");
    await one.pick("rock", 1);
    expect(one.at.round.textContent).toContain("You 0, ");
    await back.press("leave");
    await one.says("The other player left. You win.");
    await back.press("forget");
    expect([back.at.say.textContent, back.disk["rock-paper-scissors"]]).toEqual(["This device no longer knows you.", "{}"]);
  });

  it("ends in a tie, takes a hand that the rules don't have as none, and counts for nobody when one game lies", async () => {
    const key = await newApp("how-to-hands-changed", setups[0]);
    const [one, two] = [await browser(key), await browser(key)];
    await start(one, two);
    for (const round of [1, 2, 3, 4, 5]) for (const player of [one, two]) await player.pick("rock", round);
    for (const player of [one, two]) await player.says("It's a tie.");

    const honest = await browser(key);
    // It sends a well that nobody can beat, and always says that it won.
    const changed = await browser(key, { change: (script) => script.replace("sendMove({ hand })", 'sendMove({ hand: "well" })').replace("place: points[seat] >= points[1 - seat] ? 1 : 2", "place: seat === me ? 1 : 2") });
    await start(honest, changed);
    for (const round of [1, 2, 3, 4, 5]) for (const player of [honest, changed]) await player.pick("rock", round);
    for (const player of [honest, changed]) await player.says("The two games didn't agree");
    expect(honest.at.round.textContent).toContain("You 5, ");
  });
});

describe("what the guide adds", () => {
  it("finds a stranger, and says so when nobody is there", async () => {
    const key = await newApp("how-to-hands-strangers", setups[1]);
    const more = { more: `${code("Your game, the line for strangers")}\n${code("Your game, its button")}`, html: HTML + HANDS_FIND.split("*/")[0] };
    const [one, two] = [await browser(key, more), await browser(key, more)];
    await one.press("find");
    await one.says("Looking for an opponent.");
    await two.press("find");
    for (const player of [one, two]) await player.pick("rock", 1);
    for (const player of [one, two]) await player.says("Nobody gets the point.");
    // What the line says when the time is over, as worker/match-line.ts sends it.
    let hears = (_: object) => {};
    const alone = await browser(key, { ...more, more: `const findMatch = given;\n${HANDS_FIND}`, given: { given: async (on: typeof hears) => void (hears = on) } });
    await alone.press("find");
    hears({ waiting: {} });
    expect(alone.at.find.disabled).toBe(true);
    hears({ nobody: true });
    expect([alone.at.say.textContent, alone.at.find.disabled]).toEqual(["Nobody is here right now. Try again later.", false]);
    hears({ type: "no", reason: "matchmaking_full" });
    expect(alone.at.say.textContent).toBe("That didn't work. Try again in a minute.");
  });

  it("plays a round a day, with the page closed in between", async () => {
    const key = await newApp("how-to-hands-days", setups[2]);
    const [one, two] = [await browser(key), await browser(key)];
    await start(one, two);
    await one.pick("rock", 1);
    await two.says("has picked.");
    one.sockets[0].onclose = undefined;
    one.sockets[0].close();
    vi.setSystemTime(Date.now() + 20 * 3_600_000);
    await two.pick("scissors", 1);
    const back = await browser(key, { disk: one.disk });
    await until("the second day", () => back.at.round.textContent.startsWith("Round 2 of 5. You 1, "));
    await back.pick("paper", 2);
    await two.says("has picked.");
  });

  it("draws with Phaser what the game knows, and sends a press", async () => {
    const key = await newApp("how-to-hands-phaser", setups[0]);
    const texts: any[] = [];
    let scene: any;
    class Scene {
      add = {
        text: (_x: number, _y: number, text: string) => {
          const one: any = { text, alpha: 1, setInteractive: () => one, on: (what: string, press: () => void) => ((one[what] = press), one), setText: (next: string) => ((one.text = next), one), setAlpha: (alpha: number) => ((one.alpha = alpha), one) };
          texts.push(one);
          return one;
        },
      };
    }
    const Game = class {
      constructor({ scene: Table }: { scene: new () => any }) {
        scene = new Table();
        scene.create();
      }
    };
    const one = await browser(key, { more: HANDS_PHASER, given: { Phaser: { Scene, Game } } });
    const two = await browser(key);
    scene.update();
    expect(texts.map(({ text, alpha }) => [text, alpha])).toEqual([["", 1], ["rock", 0.4], ["paper", 0.4], ["scissors", 0.4]]);
    texts[1].pointerdown(); // No match yet, so nothing happens.
    await start(one, two);
    await until("round 1", () => (scene.update(), texts[1].alpha === 1));
    expect(texts[0].text).toContain("Round 1 of 5. You 0, ");
    texts[1].pointerdown();
    await two.pick("scissors", 1);
    await one.says("You get the point.");
  });
});
