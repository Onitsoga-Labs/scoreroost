import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type Actor, createApp } from "../worker/apps";
import type { OutsideKeyInfo } from "../worker/contract";
import { studioLines } from "../worker/copies";
import { deleteApp } from "../worker/deletion";
import { keyBytes } from "../worker/google-token";
import { MOST_OUTSIDE_KEYS, addOutsideKey, markOutsideKey, outsideKeys, useOutsideKeys } from "../worker/outside-keys";
import { openOutside, sealOutside } from "../worker/public-keys";
import { Person, api, madeStudio, saidBy, studioOf } from "./agent";

/* The keys of a studio at Apple and Google. All of them are made here, and nobody outside is asked. */

const pem = (bytes: ArrayBuffer) => `-----BEGIN ${"PRIVATE"} KEY-----\n${Buffer.from(bytes).toString("base64").replace(/.{64}/g, "$&\n")}\n-----END ${"PRIVATE"} KEY-----\n`;
let p8: string, rsa: string;
let logged: string[] = [];
beforeAll(async () => {
  const [ec, other] = (await Promise.all([
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]),
    crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]),
  ])) as [CryptoKeyPair, CryptoKeyPair];
  [p8, rsa] = (await Promise.all([ec, other].map(async ({ privateKey }) => pem((await crypto.subtle.exportKey("pkcs8", privateKey)) as ArrayBuffer)))) as [string, string];
});
beforeEach(() => {
  logged = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("Nobody is asked.");
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => vi.restoreAllMocks());

const EMAIL = "push@made-up-game.iam.gserviceaccount.com";
const file = (more: object = {}) => JSON.stringify({ type: "service_account", project_id: "made-up-game", private_key_id: "0a1b", private_key: rsa, client_email: EMAIL, client_id: "1", token_uri: "https://elsewhere.example.test/", ...more }, null, 2);
const apns = (more: object = {}) => ({ kind: "apns" as const, key_id: "ABC123DEFG", team: "TEAM123456", bundles: ["com.example.game", "com.example.game.mac"], key: p8, ...more });
const fcm = (more: object = {}) => ({ kind: "fcm" as const, file: file(), ...more });
const play = (app: string, more: object = {}) => ({ kind: "google_purchases" as const, app, package: "com.example.game", file: file(), ...more });
/** The middle of each private key, which nothing may show. */
const parts = () => [p8, rsa].map((key) => key.split("\n")[2]!);

type Used = [{ secret: string; ids: { public_key?: string } }];
const call = api("/api/studios");
const said = saidBy("/api/studios");
let people = 0;
async function person(role?: string, workspace?: string) {
  const who = new Person(`outside-${++people}@scoreroost.test`, !role);
  await who.signIn();
  const id = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
  if (role) await env.DB.prepare("INSERT INTO member VALUES (?, ?, ?, 0)").bind(workspace, id, role).run();
  return { who, id, actor: role ? ({ user: id, workspace: workspace!, role } as Actor) : await studioOf(env.DB, id) };
}
const trails = async (workspace: string) => (await env.DB.prepare("SELECT what, app FROM trail WHERE workspace = ? AND what GLOB 'outside_key.*' ORDER BY id").bind(workspace).all<{ what: string; app: string | null }>()).results.map(({ what, app }) => [what, app]);

it("takes a key of each kind, lists what is no secret, and takes it away", async () => {
  const { who, actor } = await person();
  const game = (await createApp(env.DB, actor, "Game"))!;
  const at = `/${actor.workspace}/outside-keys`;
  const answers: unknown[] = [];
  for (const sent of [apns(), fcm(), { kind: "web_push", app: game.id }, play(game.id)]) {
    const { status, body } = await call(who, "POST", at, sent);
    expect([status, body]).toEqual([200, { id: expect.stringMatching(/^[\w-]{16}$/) }]);
    answers.push(body);
  }
  const list = (await call(who, "GET", at)).body;
  answers.push(list);
  const row = { id: expect.any(String), wrong: null, created: expect.any(Number) };
  expect(list.keys).toHaveLength(4);
  expect(list.keys).toEqual(
    expect.arrayContaining([
      { ...row, kind: "apns", app: null, ids: { key_id: "ABC123DEFG", team: "TEAM123456", bundles: ["com.example.game", "com.example.game.mac"] } },
      { ...row, kind: "fcm", app: null, ids: { project: "made-up-game", email: EMAIL } },
      { ...row, kind: "web_push", app: game.id, ids: { public_key: expect.stringMatching(/^B[\w-]{86}$/) } },
      { ...row, kind: "google_purchases", app: game.id, ids: { package: "com.example.game", email: EMAIL } },
    ]),
  );
  // What push and purchases read, and the pair of the web key belongs together.
  const [[apple], [web], [bought]] = (await Promise.all((["apns", "web_push", "google_purchases"] as const).map((kind) => useOutsideKeys(env.DB, game.id, kind)))) as unknown as [Used, Used, Used];
  expect([apple!.secret, bought!.secret]).toEqual([p8, rsa]);
  const EC = { name: "ECDSA", namedCurve: "P-256" };
  const how = { name: "ECDSA", hash: "SHA-256" };
  const signature = await crypto.subtle.sign(how, await crypto.subtle.importKey("pkcs8", keyBytes(web!.secret), EC, false, ["sign"]), Buffer.from("a"));
  expect(await crypto.subtle.verify(how, await crypto.subtle.importKey("raw", Buffer.from(web!.ids.public_key!, "base64url"), EC, false, ["verify"]), signature, Buffer.from("a"))).toBe(true);

  const gone = list.keys.find(({ kind }: OutsideKeyInfo) => kind === "apns").id;
  answers.push((await call(who, "DELETE", at, { id: gone })).body);
  expect((answers.at(-1) as { keys: unknown[] }).keys).toHaveLength(3);
  expect(await said(who, "DELETE", at, { id: gone })).toEqual([200]); // Again is fine, and writes no line.
  expect(await trails(actor.workspace)).toEqual([
    ["outside_key.add apns ABC123DEFG", null],
    ["outside_key.add fcm made-up-game", null],
    ["outside_key.add web_push", game.id],
    ["outside_key.add google_purchases com.example.game", game.id],
    ["outside_key.remove apns ABC123DEFG", null],
  ]);
  // The key itself is in no answer, no row, no line of the log and not in the file of the studio.
  const { results } = await env.DB.prepare("SELECT * FROM outside_key").all();
  let copy = "";
  for await (const lines of studioLines(env, { id: actor.workspace, name: "x" })) copy += lines.join("\n");
  for (const secret of [...parts(), web!.secret.slice(20, 60)]) for (const text of [JSON.stringify(answers), JSON.stringify(results), logged.join("\n"), copy]) expect(text).not.toContain(secret);
  expect(copy).not.toContain("made-up-game");
});

it("refuses what is no key of that kind, without repeating it", async () => {
  const { who, actor } = await person();
  const game = (await createApp(env.DB, actor, "Game"))!;
  const at = `/${actor.workspace}/outside-keys`;
  const cut = (key: string) => key.split("\n").slice(0, 3).join("\n");
  const wrong: object[] = [apns({ key: rsa }), apns({ key: cut(p8) }), apns({ key: "nothing" }), fcm({ file: "{" }), fcm({ file: "null" }), fcm({ file: file({ private_key: p8 }) }), fcm({ file: file({ private_key: cut(rsa) }) }), fcm({ file: file({ type: "authorized_user" }) }), fcm({ file: file({ client_email: "ann@example.test" }) }), fcm({ file: file({ project_id: "a/../b" }) }), play(game.id, { file: p8 })];
  const bad: object[] = [apns({ key_id: "abc" }), apns({ team: "" }), apns({ bundles: [] }), apns({ bundles: ["a b"] }), apns({ bundles: ["com.a.b", "com.a.b"] }), apns({ bundles: Array.from({ length: 21 }, (_, i) => `com.example.g${i}`) }), apns({ app: game.id }), fcm({ app: game.id }), { kind: "web_push" }, { kind: "steam", app: game.id }, play(game.id, { package: "game" }), {}];
  const answers = [];
  for (const [sent, code] of [...wrong.map((one) => [one, "bad_outside_key"] as const), ...bad.map((one) => [one, "bad_request"] as const)]) {
    const { status, body } = await call(who, "POST", at, sent);
    expect([body.error, status], JSON.stringify(sent).slice(0, 80)).toEqual([code, code === "bad_request" ? 400 : 422]);
    answers.push(body);
  }
  for (const secret of parts()) for (const text of [JSON.stringify(answers), logged.join("\n")]) expect(text).not.toContain(secret);
  expect((await call(who, "GET", at)).body.keys).toEqual([]);
  expect(await trails(actor.workspace)).toEqual([]);
});

it("is for an owner or an admin of this studio, and an app of it", async () => {
  const { who, actor } = await person();
  const at = `/${actor.workspace}/outside-keys`;
  const [admin, member, viewer, stranger] = await Promise.all([person("admin", actor.workspace), person("member", actor.workspace), person("viewer", actor.workspace), person()]);
  const theirs = (await createApp(env.DB, stranger.actor, "Theirs"))!;
  expect(await said(admin.who, "POST", at, apns())).toEqual([200]);
  const [{ id }] = (await call(admin.who, "GET", at)).body.keys;
  for (const [one, answer] of [[member, [403, "not_allowed"]], [viewer, [403, "not_allowed"]], [stranger, [404, "no_workspace"]]] as const)
    for (const [method, body] of [["GET"], ["POST", apns()], ["DELETE", { id }]] as [string, object?][]) expect(await said(one.who, method, at, body), method).toEqual(answer);
  // The id of a key in another studio takes nothing away, and an app of another studio gets none.
  expect(await said(stranger.who, "DELETE", `/${stranger.actor.workspace}/outside-keys`, { id })).toEqual([200]);
  expect((await call(who, "GET", at)).body.keys).toHaveLength(1);
  expect(await said(who, "POST", at, { kind: "web_push", app: theirs.id })).toEqual([404, "no_app"]);
  // A studio that ends takes nothing new, and what only takes away goes on.
  await env.DB.prepare("UPDATE workspace SET state = 'closing' WHERE id = ?").bind(actor.workspace).run();
  expect(await said(who, "POST", at, apns())).toEqual([403, "studio_closing"]);
  expect(await said(who, "DELETE", at, { id })).toEqual([200]);
});

it("has room for 10 keys in a studio, and one of each kind in an app", async () => {
  const { who, actor } = await person();
  const at = `/${actor.workspace}/outside-keys`;
  const [one, two] = [(await createApp(env.DB, actor, "One"))!, (await createApp(env.DB, actor, "Two"))!];
  for (const app of [one, two]) for (const sent of [{ kind: "web_push", app: app.id }, play(app.id)]) expect(await said(who, "POST", at, sent)).toEqual([200]);
  expect(await said(who, "POST", at, { kind: "web_push", app: one.id })).toEqual([409, "too_many_outside_keys"]);
  // At once, so that the last place is not taken twice.
  const answers = await Promise.all(Array.from({ length: MOST_OUTSIDE_KEYS + 2 }, () => addOutsideKey(env.DB, actor, apns())));
  expect(answers.filter((answer) => "id" in answer)).toHaveLength(MOST_OUTSIDE_KEYS);
  expect(answers.filter((answer) => "refused" in answer)).toEqual(Array(2).fill({ refused: "too_many_outside_keys" }));
  expect([(await outsideKeys(env.DB, actor.workspace)).length, (await outsideKeys(env.DB, actor.workspace, one.id)).length]).toEqual([MOST_OUTSIDE_KEYS + 4, MOST_OUTSIDE_KEYS + 2]);
  expect((await useOutsideKeys(env.DB, one.id, "web_push")).length).toBe(1);
  // An app takes its own keys with it, and leaves those of the studio and of the other app.
  await deleteApp(env, one);
  expect((await outsideKeys(env.DB, actor.workspace)).filter(({ app }) => app !== null).map(({ app }) => app)).toEqual([two.id, two.id]);
  expect(await outsideKeys(env.DB, actor.workspace)).toHaveLength(MOST_OUTSIDE_KEYS + 2);
});

it("lets the first of two writes of the state win", async () => {
  await madeStudio("outside-state");
  const actor: Actor = { user: "owner of outside-state", workspace: "outside-state", role: "owner" };
  const game = (await createApp(env.DB, actor, "Game"))!;
  const { id } = (await addOutsideKey(env.DB, actor, apns())) as { id: string };
  const now = async () => (await useOutsideKeys(env.DB, game.id, "apns"))[0]!;
  expect(await now()).toEqual({ id, workspace: "outside-state", ids: expect.any(Object), secret: p8, state: null, wrong: null });
  expect(await markOutsideKey(env.DB, id, { state: { token: "a" }, was: null })).toBe(true);
  expect(await markOutsideKey(env.DB, id, { state: { token: "b" }, was: null })).toBe(false);
  const { state } = await now();
  expect(state).toBe('{"token":"a"}');
  // A refusal leaves the state, and a new state leaves the refusal.
  expect(await markOutsideKey(env.DB, id, { wrong: "refused" })).toBe(true);
  expect(await markOutsideKey(env.DB, id, { state: { token: "c" }, was: state })).toBe(true);
  expect([(await now()).state, (await outsideKeys(env.DB, "outside-state"))[0]!.wrong]).toEqual(['{"token":"c"}', "refused"]);
  expect(await markOutsideKey(env.DB, id, { wrong: null })).toBe(true);
  expect((await outsideKeys(env.DB, "outside-state"))[0]!.wrong).toBe(null);
  expect(await markOutsideKey(env.DB, "gone", { wrong: null })).toBe(false);
});

it("opens a sealed key for its own row only", async () => {
  const sealed = sealOutside("studio", "id", "fcm", "made-up");
  expect(sealed).not.toContain("made-up");
  expect(sealOutside("studio", "id", "fcm", "made-up")).not.toBe(sealed);
  expect(openOutside("studio", "id", "fcm", sealed)).toBe("made-up");
  expect([openOutside("other", "id", "fcm", sealed), openOutside("studio", "other", "fcm", sealed), openOutside("studio", "id", "google_purchases", sealed), openOutside("studio", "id", "fcm", `${sealed}x`), openOutside("studio", "id", "fcm", "nothing")]).toEqual([null, null, null, null, null]);
  // A row that somebody moved to another studio is of no use there.
  await madeStudio("outside-moved");
  const actor: Actor = { user: "owner of outside-moved", workspace: "outside-moved", role: "owner" };
  const game = (await createApp(env.DB, actor, "Game"))!;
  await env.DB.prepare("INSERT INTO outside_key (id, workspace, kind, ids_json, sealed, created) VALUES ('id', 'outside-moved', 'fcm', '{}', ?, 0)").bind(sealed).run();
  expect(await useOutsideKeys(env.DB, game.id, "fcm")).toEqual([]);
});
