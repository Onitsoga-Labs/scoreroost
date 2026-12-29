import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { build } from "../scripts/site";
import { FREE_PLAYS, LEVEL_ROWS } from "../site/creations";
import { appObject } from "../worker/app-object";
import { type Actor, createApp } from "../worker/apps";
import { PART_SHARES } from "../worker/app-object/made";
import { roomOf } from "../worker/guard";
import { addPublicKey } from "../worker/public-keys";
import { madeStudio, secretFor, worker } from "./agent";

/* The page about shared levels. Its code runs here as it stands, with the real Worker behind it. */

const GAME = "https://game.example";
const files = build();
const blocks = (path: string, caption: string) => files[`docs/${path}.md`]!.split(`${caption}:\n\n`).slice(1).map((text) => text.replace(/^```\w+\n/, "").split("\n```")[0]!);
const [levels, scores] = blocks("creations", "Your server, in JavaScript") as [string, string];
const [game] = blocks("creations", "Your game") as [string];
const [check, faked] = blocks("creations", "Your game, below that") as [string, string];
const setups = blocks("creations", "In the body of POST /v1/setup");

async function newGame(name: string) {
  const actor: Actor = { user: `owner of docs-${name}`, workspace: `docs-${name}`, role: "owner" };
  await madeStudio(actor.workspace);
  const app = (await createApp(env.DB, actor, name))!;
  const secret = await secretFor(actor, app);
  const { key } = (await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string };
  const setup = async (body: object) => expect(await (await worker("https://scores.example.com/v1/setup", { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) })).json()).toMatchObject({ saved: true });
  for (const body of setups) await setup(JSON.parse(body));

  const process = { env: { SCOREROOST_KEY: secret } };
  const server = (user: string) => new Function("fetch", "process", "user", `${levels}\n${scores}\nreturn { publish, played, report, saveTime };`)(worker, process, { id: user });
  /** The game: the code of the page about games without a server, and the three blocks of this page under it. */
  const open = (disk: { it?: object } = {}) => {
    const fetch = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
    const names = ["join", "levels", "openLevel", "publishLevel", "changeLevel", "hideLevel", "deleteLevel", "playLevel", "likeLevel", "reportLevel", "myLevels", "myMarks", "readLevel", "startLevel", "startRun", "finishLevel", "bestOn"];
    // `load` and `save` are the two places of that page that a developer fills in.
    const base = `async function load() { return disk.it; }\nasync function save(value) { disk.it = value; }\n${blocks("no-server", "Your game")[1]}`;
    return new Function("fetch", "disk", `return (async () => {\n${base}\n${game}\n${check}\n${faked}\nreturn { ${names} };\n})();`)(fetch, disk) as Promise<any>;
  };
  const decide = async (code: string, sent: object) => {
    const call = (path: string, body?: object) => worker(`https://scores.example.com/v1/creations/${code}${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) }).then((r) => r.json() as any);
    const { version, changed_at } = await call("");
    return call("/decision", { version, changed_at, ...sent });
  };
  const written = () => runInDurableObject(appObject(env, app), ({ store }) => store.today(store.now()).rows_written);
  return { server, open, decide, setup, written };
}

const LEVEL = JSON.stringify({ rows: ["#####", "#S.E#", "#####"] });

describe("the page about shared levels", () => {
  it("runs with a server: publish, let it show, play it and rank it", async () => {
    const { server, decide } = await newGame("levels with a server");
    const [ann, bob] = [server("u_ann"), server("u_bob")];
    const made = await ann.publish("draft-1", "Ice cave", LEVEL);
    expect(made).toMatchObject({ version: 1, state: "waiting" });
    expect(await ann.publish("draft-1", "Ice cave", LEVEL)).toEqual({ duplicate: true });
    expect(await decide(made.code, { decision: "keep" })).toMatchObject({ state: "shown" });
    expect(await ann.saveTime("u_bob", "round-1", { code: made.code, version: 1 }, 41200)).toMatchObject({ board: "level-times", result: "counted" });
    expect([(await bob.played(made.code)).counted, (await bob.played(made.code)).counted]).toEqual([true, false]);
    expect(await ann.saveTime("u_bob", "round-2", { code: made.code, version: 9 }, 41000)).toMatchObject({ result: "refused", reason: "creation_changed" });
    expect(await bob.report(made.code, "broken")).not.toHaveProperty("error");
  });

  it("runs without a server: players share, check, play, like, report and rank a level", async () => {
    const { open, decide, setup } = await newGame("levels without a server");
    const page = await open();
    expect(await page.join()).toBe(true);
    // The page says `signed_in`, so a guest can't publish until the developer changes it.
    expect(await page.publishLevel("Ice cave", LEVEL, crypto.randomUUID())).toMatchObject({ error: "sign_in_first" });
    await setup({ creations: { ...JSON.parse(setups[0]!).creations, from: "everyone" } });
    const key = crypto.randomUUID();
    const { code } = await page.publishLevel("Ice cave", LEVEL, key);
    expect(await page.publishLevel("Ice cave", LEVEL, key)).toEqual({ duplicate: true });
    expect((await page.myLevels()).creations).toMatchObject([{ code, state: "waiting" }]);
    const other = await open();
    expect(await other.startLevel(code)).toBeNull(); // Nobody else opens it yet.
    await decide(code, { decision: "keep" });

    // Without a player it opens, and nothing is counted.
    const round = await other.startLevel(code.toLowerCase());
    expect(round).toEqual({ code, version: 1, title: "Ice cave", rows: ["#####", "#S.E#", "#####"] });
    await other.join();
    await other.startLevel(code);
    expect((await other.likeLevel(code, true)).error).toBeUndefined();
    expect((await other.reportLevel(code, "broken")).error).toBeUndefined();
    expect((await other.openLevel(code)).plays).toBe(1);
    expect((await other.myMarks()).marks).toHaveLength(1);
    expect((await other.levels("played")).creations).toHaveLength(1);

    const run = await other.startRun();
    expect(run).toEqual(expect.any(String));
    const said = await other.finishLevel(round, run, 700, crypto.randomUUID());
    expect(said.scores).toMatchObject([{ board: "level-scores", reason: "too_fast" }]); // The round took no time.

    // The maker changes it, and hides and deletes it.
    expect(await page.changeLevel(code, 1, "{}")).toMatchObject({ version: 2 });
    await decide(code, { decision: "keep" });
    expect(await other.startLevel(code)).toBeNull(); // Its content isn't a level.
    expect((await page.hideLevel(code, true)).error).toBeUndefined();
    expect((await other.openLevel(code)).error).toBe("unknown_creation");
    expect(await page.deleteLevel(code)).toEqual({ deleted: true });
    expect((await other.bestOn(code)).error).toBe("unknown_creation");
  });

  it("lets no strange content through its check", async () => {
    const { readLevel } = await (await newGame("levels that are strange")).open();
    expect(readLevel(LEVEL)).toHaveLength(3);
    for (const content of ["", "null", "[]", "{", '{"rows":[]}', '{"rows":"###"}', '{"rows":["<b>"]}', '{"rows":[1]}', JSON.stringify({ rows: Array(41).fill("#") }), JSON.stringify({ rows: ["#".repeat(41)] })]) expect([content, readLevel(content)]).toEqual([content, null]);
  });

  it("says how many rows each call writes", async () => {
    const { server, open, decide, setup, written } = await newGame("levels that are measured");
    await setup({ creations: { ...JSON.parse(setups[0]!).creations, from: "everyone" } });
    const ann = server("u_ann");
    const page = await open();
    await page.join();
    await ann.publish("first", "Ice cave", LEVEL); // So that the player is there already.
    const rows = async (run: () => Promise<unknown>) => {
      const before = await written();
      await run();
      return (await written()) - before;
    };
    let code = "";
    const publish = await rows(async () => (code = (await ann.publish("second", "Fire cave", LEVEL)).code));
    await decide(code, { decision: "keep" });
    const play = await rows(() => page.playLevel(code));
    const like = await rows(() => page.likeLevel(code, true));
    await ann.saveTime("u_cid", "round-0", { code: "AAAAAAAA", version: 1 }, 5); // A new player costs rows too, and those are not of the level.
    const score = await rows(() => ann.saveTime("u_ann", "round-1", { code, version: 1 }, 41200));
    expect(LEVEL_ROWS).toEqual({ publish, play, like, score });
    expect(Math.round((roomOf(null).strangers * PART_SHARES.creations.guest) / 100 / play / 100) * 100).toBe(FREE_PLAYS); // A copy that says nothing has the limits of the free plan.
  });
});
