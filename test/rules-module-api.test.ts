import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { MODULE } from "../worker/numbers";
import { Person, SITE, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";
import { LADDERS } from "./rooms";

/* The calls about the module that judges matches, through the whole Worker: worker/calls/rules-module.ts, and what a game gets from it. The pages have the same calls: test/pages.test.ts says who may use them. */

const RAID = { key: "raid", title: "Raid", seats: { least: 2, most: 2 }, moves: "turns", turn_seconds: 86_400, away_seconds: null, referee: "rules", stand_ins: { from: "everyone" } };
/** It takes what is left behind, but for units that are too strong. */
const CODE = `export default ({ type, data }) => {
  if (type !== "room.stand_in") return { void: "swordfish" };
  if (data.units[0] === 0) throw new Error("swordfish");
  return data.units[0] > 5 ? { no: "too_strong" } : { ok: true, card: { level: 3 } };
};`;
let game: Awaited<ReturnType<typeof liveApp>>;
let made = 0;
beforeEach(async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => { throw new Error(`No call to ${input}.`); });
  await madeStudio(`module-${++made}`);
  game = await liveApp(actor(), { name: "Raiders" });
  expect((await call("/setup", "POST", game.secret, JSON.stringify({ ...LADDERS, rooms: [RAID] }))).body).toMatchObject({ saved: true });
});
afterEach(() => vi.restoreAllMocks());
const actor = () => ({ user: `owner of module-${made}`, workspace: `module-${made}`, role: "owner" as const });
const call = async (path: string, method: string, secret: string, body?: BodyInit) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}` }, body });
  const text = await res.text();
  return { status: res.status, body: JSON.parse(text) as any, text };
};
const module = (method: string, body?: BodyInit, secret = game.secret, query = "") => call(`/rules-module${query}`, method, secret, body);
const lines = async () => (await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what GLOB 'rules_module*' ORDER BY id").bind(game.app.id).all<{ what: string }>()).results.map(({ what }) => what);
const guest = async () => (await call(`/public/${game.key}/players`, "POST", "", "{}")).body as { player: string; secret: string };
const leave = ({ secret }: { secret: string }, unit: number) => call(`/public/${game.key}/stand-ins/raid`, "PUT", secret, JSON.stringify({ yes: true, data: { units: [unit] }, card: {} }));

it("saves a version once, says which one it is, and never gives the code back", async () => {
  expect((await module("GET")).body).toEqual({ possible: true, module: null });
  const saved = await module("PUT", CODE);
  const { hash } = saved.body.module;
  expect(saved.body).toEqual({ result: "saved", module: { hash: expect.stringMatching(/^[0-9a-f]{64}$/), bytes: CODE.length, uploaded_at: expect.any(String), can: { judge: true, room: false, rules: null }, fault: null } });
  const same = await module("PUT", CODE);
  expect(same.body).toEqual({ ...saved.body, result: "same" });
  const now = await module("GET");
  expect(now.body).toEqual({ possible: true, module: saved.body.module });
  const setup = await call("/setup", "GET", game.secret);
  const gone = await module("DELETE");
  expect([gone.body, (await module("DELETE")).body, (await module("GET")).body.module]).toEqual([{ removed: true }, { removed: false }, null]);
  for (const { text } of [saved, same, now, setup, gone]) expect(text).not.toContain("swordfish");
  expect(await lines()).toEqual([`rules_module.save ${hash.slice(0, 8)}`, "rules_module.remove"]);
});

it.each([
  ["no JavaScript", "this is no code"],
  ["no function", "export default { judge: 1 };"],
  ["no default export", "export const judge = () => 1;"],
  ["an import of another file", 'import "./other.js"; export default () => 1;'],
  ["an error while it loads", 'throw new Error("swordfish"); export default () => 1;'],
  ["a text that is not UTF-8", new Uint8Array([0x2f, 0x2f, 0xff, 0xfe])],
])("refuses a file with %s, says nothing of what is in it, and keeps the one that is there", async (_, file) => {
  const { hash } = (await module("PUT", CODE)).body.module;
  const no = await module("PUT", file);
  expect([no.status, no.body.error]).toEqual([422, "bad_module"]);
  expect(no.text).not.toContain("swordfish");
  expect((await module("GET")).body.module.hash).toBe(hash);
});

it("takes it from a full key only, and only for the app of that key", async () => {
  for (const kind of ["send", "read"] as const) {
    const key = await secretFor(actor(), game.app, kind);
    for (const [method, body] of [["PUT", CODE], ["DELETE", undefined]] as const) expect((await module(method, body, key)).body.error).toBe(kind === "send" ? "key_only_sends" : "key_only_reads");
  }
  const other = await liveApp(actor(), { name: "Other" });
  await module("PUT", CODE, other.secret);
  expect((await module("GET")).body.module).toBe(null);
  await module("DELETE");
  expect((await module("GET", undefined, other.secret)).body.module).toMatchObject({ bytes: CODE.length });
  expect((await call("/rules-module", "GET", game.key)).status).toBe(401);
});

it("looks at what a player leaves behind, tells the game no more than a server would, and the developer what went wrong", async () => {
  const ann = await guest();
  expect((await leave(ann, 1)).body.error).toBe("rules_missing");
  await module("PUT", CODE);
  expect((await leave(ann, 1)).status).toBe(200);
  expect((await call(`/public/${game.key}/stand-ins/raid`, "GET", (await guest()).secret)).body.stand_ins).toMatchObject([{ card: { level: 3 } }]);
  expect((await leave(ann, 9)).body).toMatchObject({ error: "stand_in_refused", because: "too_strong" });
  const no = await leave(ann, 0);
  expect([no.status, no.body.error]).toEqual([503, "rules_silent"]);
  expect(no.text).not.toMatch(/swordfish|module/);
  await vi.waitFor(async () => expect((await module("GET")).body.module.fault).toEqual({ at: expect.any(String), because: "threw" }));
  expect((await module("GET")).text).not.toContain("swordfish");
});

it("says to a game only that nobody judges, when the copy can't run the module any more", async () => {
  await module("PUT", CODE);
  const ann = await guest();
  await runInDurableObject(appObject(env, game.app), ({ store }) => void (store.loader = false));
  const no = await leave(ann, 1);
  expect(no.body.error).toBe("rules_missing");
  expect(no.text).not.toContain("module_off");
});

it("asks the same file again what it can do while it runs no room, because this copy can have learned more since it came", async () => {
  const both = `${CODE}\nexport function room() { return { state: null }; }`;
  const { module: saved } = (await module("PUT", both)).body;
  await runInDurableObject(appObject(env, game.app), ({ store }) => void store.all("UPDATE module SET can_json = ?", JSON.stringify({ judge: true, room: false, rules: null })));
  expect((await module("GET")).body.module.can.room).toBe(false);
  expect((await module("PUT", both)).body).toEqual({ result: "same", module: saved });
  expect((await module("GET")).body.module).toEqual(saved);
  expect(await lines()).toHaveLength(1);
});

it("tries only so many new versions a day", async () => {
  const code = (n: number) => `export default () => ${n};`;
  expect((await module("PUT", code(0))).status).toBe(200);
  await env.DB.prepare("UPDATE verification SET value = ? WHERE id = ?").bind(String(MODULE.a_day), `rules module ${game.app.id}`).run();
  const res = await worker(`${SITE}/v1/rules-module`, { method: "PUT", headers: { Authorization: `Bearer ${game.secret}` }, body: code(1) });
  expect([res.status, Number(res.headers.get("Retry-After")) > 0]).toEqual([429, true]);
  expect((await module("PUT", code(0))).body.result).toBe("same"); // The one that is there costs nothing.
});

describe("the choice for rooms with an older version", () => {
  /** It can judge and run a room. */
  const ROOM = `${CODE}\nexport function room() { return { state: null }; }`;
  /** How often the app was told that they follow. The app's part is pretended here: it has tests of its own. */
  let told = 0;
  const was = Object.getOwnPropertyDescriptor(AppObject.prototype, "followModule");
  beforeEach(() => void ((told = 0), Object.defineProperty(AppObject.prototype, "followModule", { configurable: true, writable: true, value: async () => void told++ })));
  afterEach(() => void (was ? Object.defineProperty(AppObject.prototype, "followModule", was) : Reflect.deleteProperty(AppObject.prototype, "followModule")));

  it("leaves them alone, unless the upload says that they follow, and then says it again at each try", async () => {
    expect([(await module("PUT", ROOM)).body.result, told]).toEqual(["saved", 0]);
    expect([(await module("PUT", ROOM, game.secret, "?older=keep")).body.result, told]).toEqual(["same", 0]);
    // The answer of the first try can be lost between the two steps.
    expect([(await module("PUT", ROOM, game.secret, "?older=follow")).body.result, told]).toEqual(["same", 1]);
    expect([(await module("PUT", `${ROOM}//2`, game.secret, "?older=follow")).body.result, told]).toEqual(["saved", 2]);
  });

  it("needs a module that can run a room, and keeps the one that is there", async () => {
    const { hash } = (await module("PUT", ROOM)).body.module;
    const no = await module("PUT", CODE, game.secret, "?older=follow");
    expect([no.status, no.body.error, told, (await module("GET")).body.module.hash]).toEqual([409, "module_no_room", 0, hash]);
    await module("PUT", CODE);
    expect([(await module("PUT", CODE, game.secret, "?older=follow")).body.error, told]).toEqual(["module_no_room", 0]);
  });

  it("takes no other word, and saves nothing then", async () => {
    for (const query of ["?older=swordfish", "?older=", "?newer=follow"]) {
      const no = await module("PUT", ROOM, game.secret, query);
      expect([no.status, no.body.error]).toEqual([400, "bad_request"]);
      expect(no.text).not.toContain("swordfish");
    }
    expect([(await module("GET")).body.module, told]).toEqual([null, 0]);
  });

  it("is on the page of the app too", async () => {
    const ann = new Person(`ann-module-${made}@scoreroost.test`);
    await ann.signIn();
    const { id } = (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(ann.email).first<{ id: string }>())!;
    const { app } = await liveApp(await studioOf(env.DB, id));
    const put = (query: string) => ann.open(`/api/apps/${app.id}/rules-module${query}`, { method: "PUT", headers: { Origin: SITE }, body: ROOM });
    expect([(await put("?older=follow")).status, told]).toEqual([200, 1]);
    expect([(await put("?older=x")).status, told]).toEqual([400, 1]);
  });
});
