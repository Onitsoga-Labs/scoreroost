import { createExecutionContext, runDurableObjectAlarm, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app as router } from "../worker/app";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { exportPart, restorePart } from "../worker/app-object/export";
import { newCode } from "../worker/app-object/move";
import { Store } from "../worker/app-object/store";
import { type App, createTestApp, opensUp } from "../worker/apps";
import { signInAfter } from "../worker/app-object/sign-in-setup";
import { inboxOf } from "../worker/inbox";
import { puzzleOf } from "../worker/code";
import { playerMails, takeMail } from "../worker/guard";
import { guide } from "../worker/guide";
import { mailWith, playerAccounts, playerMailOf } from "../worker/player-mail";
import { addPublicKey, signedInId } from "../worker/public-keys";
import { solve } from "../worker/puzzle";
import { restoreRules } from "../worker/restore-rules";
import { signInSettings } from "../worker/schemas";
import { MOST_RETURNS, mayReturn } from "../worker/sign-in-words";
import { Agent, Person, SITE, liveApp, madeStudio, secretFor } from "./agent";
import { limitRows, room } from "./room";

/* Codes by email for players, and the settings of them. The mail service is pretended, and no other address is asked. */

type Mail = { from: { email: string; name: string }; to: string; subject: string; text: string };
type Game = { app: App; key: string; secret: string; workspace: string };
type Said = { status: number; body: any; headers: Record<string, string>; text: string };
const DAY = 86_400_000;
let mails: Mail[] = [];
let logged: string[] = [];
let answers: string[] = [];
let going: ReturnType<typeof createExecutionContext>[] = [];
let sends = true;
beforeEach(async () => {
  [mails, logged, answers, going, sends] = [[], [], [], [], true];
  const send = async (mail: Mail) => {
    if (!sends) throw new Error("not today");
    mails.push(mail);
    return { messageId: "1" };
  };
  Object.assign(env, { EMAIL: { send }, MAIL_FROM: "sign-in@scoreroost.test" });
  await env.DB.prepare("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('player_mail_from', 'codes@play.scoreroost.test')").run();
  await env.DB.batch(["verification", "spend_day"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No address is asked."));
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(async () => {
  await settle();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
/** What runs after the answers. */
const settle = async () => {
  for (const ctx of going.splice(0)) await waitOnExecutionContext(ctx);
};

let n = 0;
const actorOf = (workspace: string) => ({ user: `owner of ${workspace}`, workspace, role: "owner" as const });
const send = async (url: string, method: string, body?: unknown, bearer?: string, ip = `10.${40 + (n >> 16)}.${(n >> 8) & 255}.${n++ & 255}`): Promise<Said> => {
  const ctx = createExecutionContext();
  going.push(ctx);
  const res = await router.fetch(new Request(`${SITE}${url}`, { method, headers: { "Content-Type": "application/json", "Idempotency-Key": `m${n}`, "CF-Connecting-IP": ip, ...(bearer && { Authorization: `Bearer ${bearer}` }) }, body: body === undefined ? undefined : JSON.stringify(body) }), env, ctx);
  const text = await res.text();
  const headers = Object.fromEntries(res.headers);
  answers.push(text + JSON.stringify(headers));
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers, text };
};
const pub = ({ key }: Pick<Game, "key">, method: string, path: string, body?: unknown, bearer?: string) => send(`/v1/public/${key}${path}`, method, body, bearer);
const server = ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown) => send(`/v1${path}`, method, body, secret);
const why = ({ status, body }: Said) => [status, body.error];
const inside = <T>({ app }: { app: App }, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));
const allow = (workspace: string, on = 1) => env.DB.prepare("UPDATE workspace SET player_mail = ? WHERE id = ?").bind(on, workspace).run();

const PRIVACY = "https://game.example/privacy";
async function newStudio(yes = true) {
  const workspace = `player-mail-${++n}`;
  await madeStudio(workspace);
  if (yes) await allow(workspace);
  return workspace;
}
async function newGame({ workspace, on = true, name = "Nest" }: { workspace?: string; on?: boolean; name?: string } = {}): Promise<Game> {
  const at = workspace ?? (await newStudio());
  const game = { ...(await liveApp(actorOf(at), { name })), workspace: at };
  expect((await server(game, "POST", "/setup", { boards: [{ key: "best", title: "Best", mode: "best" }], privacy_url: PRIVACY, ...(on && { sign_in: { email: true } }) })).status).toBe(200);
  return game;
}
const testOf = async ({ app, workspace }: Game): Promise<Game> => {
  const test = (await createTestApp(env, actorOf(workspace), app)) as App;
  const { key } = (await addPublicKey(env.DB, actorOf(workspace), test, { name: "game", origins: [] })) as { key: string };
  return { app: test, key, secret: await secretFor(actorOf(workspace), test), workspace };
};

/** One ask for a code, as a game sends it. */
async function ask(game: Game, email: string, purpose?: "delete") {
  const start = await pub(game, "POST", "/sign-in/start", { provider: "email", ...(purpose && { for: purpose }) });
  const { nonce, puzzle, bits } = start.body;
  if (!puzzle) return start;
  const plain = email.trim().toLowerCase();
  const said = await pub(game, "POST", "/sign-in/code", { email, nonce, puzzle, guesses: await solve(puzzle, plain, bits), ...(purpose && { for: purpose }) });
  await settle();
  return said;
}
const inMail = (mail = mails.at(-1)!) => /^([A-Z0-9]{5}-[A-Z0-9]{5})$/m.exec(mail.text)![1]!;
async function codeFor(game: Game, email: string, purpose?: "delete") {
  // Only the mails to this player: an alert to the owner of the copy can come in between.
  const theirs = () => mails.filter(({ to }) => to === email.trim().toLowerCase());
  const before = theirs().length;
  expect((await ask(game, email, purpose)).body).toEqual({ sent: true });
  expect(theirs().length).toBe(before + 1);
  return inMail(theirs().at(-1));
}
const nonceOf = async (game: Game, provider = "email", purpose?: "delete") => (await pub(game, "POST", "/sign-in/start", { provider, ...(purpose && { for: purpose }) })).body.nonce as string;
const proof = async (game: Game, email: string, code: string, purpose?: "delete") => ({ provider: "email", nonce: await nonceOf(game, "email", purpose), token: { email, code } });
const signIn = async (game: Game, email: string, code: string) => pub(game, "POST", "/sign-in", await proof(game, email, code));
const enter = async (game: Game, email: string) => (await signIn(game, email, await codeFor(game, email))).body as { player: string; secret: string; sign_ins?: { id: string }[] };
/** The part of the mails that is kept for players is for those who were here a day ago. */
const older = (game: Game) => inside(game, (store) => void store.all("UPDATE player SET created = created - ?", DAY));
const fill = async (game: Game, half: "open" | "kept") => {
  const places = (await playerMails(env.DB, game.app.id))[half];
  await env.DB.batch(places.map(({ name, most, until }) => env.DB.prepare("INSERT OR REPLACE INTO verification VALUES (?1, ?1, ?2, ?3, '2026-01-01', '2026-01-01')").bind(name, String(most), new Date(until).toISOString())));
};
const forget = () => env.DB.prepare("DELETE FROM verification WHERE id LIKE 'player codes %'").run();
/** A test app takes a made-up name of every provider. */
const made = async (game: Game, who: string) => {
  const [provider, name] = who.split(":") as [string, string];
  return { provider, nonce: await nonceOf(game, provider), token: `test:${name}` };
};
const everything = async (game: { app: App }) => {
  const tables = (await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf%' AND name NOT LIKE 'sqlite%'").all<{ name: string }>()).results;
  const d1 = await Promise.all(tables.map(async ({ name }) => (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results));
  const own = await inside(game, (store) => store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf%'").map(({ name }) => store.all(`SELECT * FROM "${name}"`)));
  return JSON.stringify([d1, own]);
};

describe("the settings", () => {
  const PAGE = { ways: ["email", "google"], google: "1234567890-abcdefghijklmnop.apps.googleusercontent.com", returns: ["https://game.example/signed-in"] };

  it("are off until sent, stay when left out, and go field by field", async () => {
    const game = await newGame({ on: false });
    const now = async () => (await server(game, "GET", "/setup")).body.sign_in ?? {};
    expect(await now()).toEqual({});
    expect((await server(game, "POST", "/setup", { sign_in: { email: true, contact: "help@game.example", mail: { hello: "Welcome back" } } })).body.saved).toBe(true);
    const all = { email: true, contact: "help@game.example", mail: { hello: "Welcome back" } };
    expect(await now()).toEqual(all);
    for (const body of [{ boards: [] }, { complete: true, boards: [{ key: "best", title: "Best", mode: "best" }] }, { sign_in: {} }]) {
      expect((await server(game, "POST", "/setup", body)).status).toBe(200);
      expect(await now()).toEqual(all);
    }
    expect((await server(game, "POST", "/setup", { sign_in: { page: { ways: ["email"], look: { accent: "123456" } } } })).status).toBe(200);
    expect(await now()).toEqual({ ...all, page: { ways: ["email"], look: { accent: "123456" } } });
    // Inside the page too, what is left out stays.
    expect((await server(game, "POST", "/setup", { sign_in: { page: { returns: PAGE.returns } } })).status).toBe(200);
    expect((await now()).page).toEqual({ ways: ["email"], look: { accent: "123456" }, returns: PAGE.returns });
    expect((await server(game, "POST", "/setup", { sign_in: { page: null, mail: null, contact: null } })).status).toBe(200);
    expect(await now()).toEqual({ email: true });
  });

  it("keep the ids of a page that goes off, for the page that deletes, until they are taken away", () => {
    const after = (now: object, sent: object) => signInAfter(now, signInSettings.parse(sent));
    const on = after({}, { contact: "help@game.example", page: PAGE });
    const off = after(on, { page: null });
    expect(off).toEqual({ contact: "help@game.example", delete_with: { google: PAGE.google } });
    expect(after(off, { page: null })).toEqual(off);
    expect(after(off, { email: true })).toEqual({ ...off, email: true });
    expect(after({}, off)).toEqual(off); // As a setup file and a new test app take it.
    expect(after(off, { page: PAGE })).toEqual(on);
    expect(after(off, { delete_with: null })).toEqual({ contact: "help@game.example" });
  });

  it("need the privacy notice, a whole page and ids of the studio", async () => {
    const game = await newGame({ on: false });
    const save = async (body: object) => server(game, "POST", "/setup", body);
    expect((await save({ privacy_url: null })).status).toBe(200);
    expect(why(await save({ sign_in: { email: true } }))).toEqual([409, "privacy_link_missing"]);
    expect(why(await save({ sign_in: { contact: "help@game.example", page: { ways: ["email"] } } }))).toEqual([409, "privacy_link_missing"]);
    expect((await save({ privacy_url: PRIVACY, sign_in: { email: true } })).status).toBe(200);
    expect(why(await save({ privacy_url: null }))).toEqual([409, "privacy_link_missing"]);
    expect((await save({ sign_in: { page: { ways: ["google"] } } })).body).toMatchObject({ error: "sign_in_page_incomplete", fields: ["contact", "page.google"] });
    expect(why(await save({ sign_in: { contact: "help@game.example", page: PAGE } }))).toEqual([409, "sign_in_page_id"]);
    expect((await save({ privacy_url: null, sign_in: { email: false } })).status).toBe(200);
  });

  it("are for an owner or an admin, and never for a game made for children", async () => {
    const game = await newGame({ on: false });
    const now = (await server(game, "GET", "/setup")).body;
    expect(opensUp({ sign_in: { email: true } }, now)).toBe(true);
    expect(opensUp({ sign_in: { email: false } }, now)).toBe(false);
    await env.DB.prepare("INSERT INTO profile (app, words, created, changed) VALUES (?, '{\"for_children\":true}', 0, 0)").bind(game.app.id).run();
    expect((await server(game, "POST", "/setup", { sign_in: { email: true } })).body).toMatchObject({ error: "not_for_children", features: ["email_codes"] });
    expect(why(await pub(game, "POST", "/sign-in/start", { provider: "email" }))).toEqual([409, "not_for_children"]);
    // Who wants to leave still can.
    expect((await ask(game, "ann@people.example", "delete")).body).toEqual({ sent: true });
  });

  it("take only return addresses that are written one way", () => {
    for (const right of ["https://game.example/signed-in", "https://game.example/", "https://game.example:8443/a?b=c", "http://127.0.0.1/signed-in", "com.example.game:/signed-in"]) expect(mayReturn(right), right).toBe(true);
    const wrong = {
      "a user name": "https://ann@game.example/", "an empty user name": "https://@game.example/", "a fragment": "https://game.example/#a", "an empty fragment": "https://game.example/#",
      "its own code": "https://game.example/?code=1", "its own state": "https://game.example/?a=1&state=2", "a code in capitals": "https://game.example/?CODE=1", "a hidden code": "https://game.example/?%63ode=1",
      javascript: "javascript:alert(1)", intent: "intent://game#Intent;end", data: "data:text/html,a", "no dot in the scheme": "mygame:/signed-in", "http on a real host": "http://game.example/",
      "http on this machine by name": "http://localhost/a", "a port on this machine": "http://127.0.0.1:8080/a", "a dot at the end": "https://game.example./", "capitals": "https://Game.example/", "capitals in the scheme": "Com.example.game:/a",
      "an international name": "https://spiel.example/ä", "an international host": "https://bücher.example/", "the same, written in ASCII": "https://xn--bcher-kva.example/", "no path": "com.example.game:", "a host after an app's scheme without a path": "com.example.game://a",
      "a space": "https://game.example/a b", "a line break": "https://game.example/\na", "a backslash": "https://game.example\\@evil.example/", "two dots": "https://game.example/a/../b", "no slash at the end": "https://game.example", "another number for this machine": "http://127.1/a", "not whole": "//game.example/", "file": "file:///etc/passwd", "blob": "blob:https://game.example/1",
    };
    for (const [what, address] of Object.entries(wrong)) expect(mayReturn(address), what).toBe(false);
    const saves = (returns: string[]) => signInSettings.safeParse({ page: { returns } }).success;
    expect(saves(["https://game.example/a"])).toBe(true);
    expect([saves(["https://game.example/#a"]), saves(["https://game.example/a", "https://game.example/a"]), saves(Array.from({ length: MOST_RETURNS + 1 }, (_, i) => `https://game.example/${i}`))]).toEqual([false, false, false]);
  });

  it("take only plain words for the mail", () => {
    const saves = (hello: string) => signInSettings.safeParse({ mail: { hello } }).success;
    expect(saves("Welcome back, pilot.")).toBe(true);
    for (const wrong of ["Call +43 660 123 45 67 now", "See evil.example", "Write to ann@people.example", "One\nBcc: ann", "Turn \u202Eround", "https://evil.example"]) expect(saves(wrong), wrong).toBe(false);
  });
});

describe("a code", () => {
  it("signs a player in, once, and only for its app, its address and its purpose", async () => {
    const workspace = await newStudio();
    const [game, other, foreign] = [await newGame({ workspace }), await newGame({ workspace, name: "Second" }), await newGame()];
    expect(other.app.id).not.toBe(game.app.id);
    const code = await codeFor(game, " Ann@People.example ");
    const no = [422, "wrong_code"];
    expect(mails[0]).toMatchObject({ to: "ann@people.example", from: { email: "codes@play.scoreroost.test", name: "Nest" } });
    expect(why(await signIn(game, "bob@people.example", code))).toEqual(no);
    expect(why(await signIn(other, "ann@people.example", code))).toEqual(no);
    expect(why(await signIn(foreign, "ann@people.example", code))).toEqual(no);
    expect(why(await signIn(game, "ann@people.example", "AAAAA-AAAAA"))).toEqual(no);
    expect(why(await pub(game, "POST", "/sign-in/delete", await proof(game, "ann@people.example", code)))).toEqual(no);
    const first = await signIn(game, "ann@people.example", code.toLowerCase().replace("-", " "));
    expect(first.body).toMatchObject({ player: signedInId(workspace, "live", "email", "ann@people.example"), secret: expect.any(String) });
    expect(why(await signIn(game, "ann@people.example", code))).toEqual(no);
    // The newest and the one before it both wait, and an hour later neither does.
    const [two, three] = [await codeFor(game, "ann@people.example"), await codeFor(game, "ann@people.example")];
    expect((await signIn(game, "ann@people.example", two)).status).toBe(200);
    vi.useFakeTimers({ now: Date.now() + 3_601_000, toFake: ["Date"] });
    expect(why(await signIn(game, "ann@people.example", three))).toEqual(no);
  });

  it("to delete does not sign in", async () => {
    const game = await newGame();
    await enter(game, "ann@people.example");
    const code = await codeFor(game, "ann@people.example", "delete");
    expect(mails.at(-1)!.subject).toBe('Delete your account in "Nest"');
    expect(why(await signIn(game, "ann@people.example", code))).toEqual([422, "wrong_code"]);
    expect((await pub(game, "POST", "/sign-in/delete", await proof(game, "ann@people.example", code))).body).toEqual({ deleted: true });
  });

  it("needs a puzzle that was solved for this address and this app, once", async () => {
    const [game, other] = [await newGame(), await newGame()];
    const start = (await pub(game, "POST", "/sign-in/start", { provider: "email" })).body;
    const body = { email: "ann@people.example", nonce: start.nonce, puzzle: start.puzzle, guesses: await solve(start.puzzle, "ann@people.example", start.bits) };
    expect(why(await pub(game, "POST", "/sign-in/code", { ...body, email: "bob@people.example" }))).toEqual([403, "wrong_puzzle"]);
    const theirs = puzzleOf(1); // For developers, and easy.
    expect(why(await pub(game, "POST", "/sign-in/code", { ...body, ...theirs, bits: undefined, guesses: await solve(theirs.puzzle, body.email, 1) }))).toEqual([403, "wrong_puzzle"]);
    expect(why(await pub(other, "POST", "/sign-in/code", { ...body, nonce: await nonceOf(other) }))).toEqual([403, "wrong_puzzle"]);
    expect(why(await pub(game, "POST", "/sign-in/code", { ...body, nonce: await nonceOf(game, "steam").catch(() => "x") }))[0]).toBeGreaterThanOrEqual(400);
    expect((await pub(game, "POST", "/sign-in/code", body)).body).toEqual({ sent: true });
    expect(why(await pub(game, "POST", "/sign-in/code", body))).toEqual([403, "wrong_puzzle"]);
    await settle();
    expect(mails).toHaveLength(1);
  });

  it("is off with the switch, and the server never takes an address", async () => {
    const game = await newGame({ on: false });
    expect(why(await ask(game, "ann@people.example"))).toEqual([409, "sign_in_not_set_up"]);
    expect(why(await signIn(game, "ann@people.example", "AAAAA-AAAAA"))).toEqual([409, "sign_in_not_set_up"]);
    const on = await newGame();
    const code = await codeFor(on, "ann@people.example");
    expect((await server(on, "POST", "/sign-in", await proof(on, "ann@people.example", code))).status).toBe(400);
    expect((await server(on, "POST", "/players/bob/sign-ins", await proof(on, "ann@people.example", code))).status).toBe(400);
    expect((await signIn(on, "ann@people.example", code)).status).toBe(200);
  });

  it("does not wait when the mail did not go out, and gives its counts back", async () => {
    const game = await newGame();
    sends = false;
    for (let i = 0; i < 4; i++) expect((await ask(game, "ann@people.example")).body).toEqual({ sent: true });
    expect(await inside(game, (store) => store.all("SELECT 1 FROM sign_in_nonce"))).toEqual([]);
    sends = true;
    await codeFor(game, "ann@people.example");
    expect(logged.join()).not.toContain("people.example");
  });
});

it("forgets a code that nobody used, also in an app without a player", async () => {
  const game = await newGame();
  await codeFor(game, "ann@people.example");
  const object = appObject(env, game.app);
  const codes = () => inside(game, (store) => store.all("SELECT 1 FROM sign_in_nonce").length);
  await runDurableObjectAlarm(object); // The clean-up of this day is done, and the code is still good.
  expect([await codes(), await runInDurableObject(object, (_, { storage }) => storage.getAlarm())]).toEqual([1, expect.any(Number)]);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + DAY });
  await runDurableObjectAlarm(object);
  expect(await codes()).toBe(0);
});

describe("an address with a player and one without", () => {
  const same = ({ status, headers, text }: Said) => ({ status, headers: { ...headers, ...(headers["retry-after"] && { "retry-after": "later" }) }, text: text.replace(/"retry_after":\d+/, "") });

  it("get the same answers, also when there is no room for new players", async () => {
    const game = await newGame();
    await enter(game, "ann@people.example");
    const answersOf = async (email: string) => {
      const said = [same(await ask(game, email)), same(await signIn(game, email, "AAAAA-AAAAA")), same(await ask(game, email, "delete")), same(await pub(game, "POST", "/sign-in/delete", await proof(game, email, "AAAAA-AAAAA")))];
      return said;
    };
    const both = async () => {
      const [known, unknown] = [await answersOf("ann@people.example"), await answersOf("nobody@people.example")];
      expect(unknown).toEqual(known);
      return known.map(({ status }) => status);
    };
    expect(await both()).toEqual([200, 422, 200, 422]);
    // The part of the day for strangers is used up, so nobody new gets in. A wrong code is wrong before that is asked.
    await inside(game, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_calls = 1000000000")));
    expect(await both()).toEqual([200, 422, 200, 422]);
    await env.DB.prepare("DELETE FROM verification").run(); // The hour of the mails begins anew.
    const [known, unknown] = [await codeFor(game, "ann@people.example"), await codeFor(game, "nobody@people.example")];
    expect([(await signIn(game, "nobody@people.example", unknown)).status, known.length]).toEqual([429, 11]); // Only whoever reads the inbox hears this.
    // And when the app takes nothing at all.
    await limitRows(game.app.id, 0);
    expect(await both()).toEqual([429, 429, 200, 422]);
  });

  it("differ in the mail only: nobody is told to delete what they do not have", async () => {
    const game = await newGame();
    await enter(game, "ann@people.example");
    mails = [];
    await ask(game, "nobody@people.example", "delete");
    expect(mails).toEqual([]);
    expect(await inside(game, (store) => store.all("SELECT 1 FROM player").length)).toBe(1);
  });
});

describe("junk", () => {
  it("writes nothing, and stops neither a right code nor another sign-in", async () => {
    const game = await newGame();
    const right = await codeFor(game, "bob@people.example");
    const nonce = await nonceOf(game);
    // The request counts write by themselves, one time in many.
    vi.spyOn(Store as any, "lucky").mockReturnValue(false);
    const rows = () => inside(game, (store) => store.all("SELECT (SELECT count(*) FROM sign_in_nonce) AS codes, (SELECT count(*) FROM player) AS players, total_changes() AS changes")[0]);
    const before = await rows();
    const counts = async () => (await env.DB.prepare("SELECT id, value FROM verification ORDER BY id").all()).results;
    const counted = await counts();
    for (let i = 0; i < 100; i++) expect(new Set((await Promise.all(Array.from({ length: 20 }, () => pub(game, "POST", "/sign-in", { provider: "email", nonce, token: { email: "bob@people.example", code: "AAAAA-AAAAA" } })))).map(({ status }) => status))).toEqual(new Set([422]));
    expect(await rows()).toEqual(before);
    expect(await counts()).toEqual(counted);
    expect((await signIn(game, "bob@people.example", right)).status).toBe(200);
    // Nor another way to sign in.
    const test = await testOf(game);
    for (let i = 0; i < 100; i++) await Promise.all(Array.from({ length: 20 }, () => pub(test, "POST", "/sign-in", { provider: "email", nonce, token: { email: "bob@people.example", code: "AAAAA-AAAAA" } })));
    expect((await pub(test, "POST", "/sign-in", await made(test, "google:cid"))).status).toBe(200);
  });
});

describe("mails", () => {
  it("go to one inbox 3 times an hour, and a stranger with a tag uses up nothing of the person", async () => {
    const game = await newGame();
    await enter(game, "bob@gmail.com");
    for (const other of ["bob+1@gmail.com", "b.ob@gmail.com", "bo.b+2@gmail.com", "bob+3@gmail.com", "b.o.b@gmail.com"]) await ask(game, other);
    expect(mails.filter(({ to }) => to !== "bob@gmail.com")).toHaveLength(3);
    const before = mails.length;
    for (let i = 0; i < 4; i++) await ask(game, "bob@gmail.com");
    expect(mails.length).toBe(before + 2); // One went at the start.
    expect((await signIn(game, "bob@gmail.com", inMail())).status).toBe(200);
  });

  it("have two halves: when the open one is full, a known player still gets one, and both hear the same", async () => {
    const game = await newGame();
    await enter(game, "ann@people.example");
    await older(game);
    await fill(game, "open");
    mails = [];
    const [known, unknown] = [await ask(game, "ann@people.example"), await ask(game, "nobody@people.example")];
    expect(why(known)).toEqual([429, "mail_full"]);
    expect(Number(known.headers["retry-after"])).toBeGreaterThan(0);
    const timeless = ({ status, headers, text }: Said) => JSON.stringify([status, { ...headers, "retry-after": "" }, text.replace(/\d+}$/, "")]); // A second can pass between the two.
    expect(timeless(unknown)).toBe(timeless(known));
    expect(mails.map(({ to }) => to)).toEqual(["ann@people.example"]);
    await env.DB.prepare("DELETE FROM verification WHERE id LIKE 'player codes %'").run();
    await fill(game, "kept");
    await ask(game, "ann@people.example");
    expect(mails).toHaveLength(1);
    // The part of players is used up, and a developer still signs in.
    expect(await takeMail(env.DB, "last")).toBe(true);
    expect(await takeMail(env.DB, "usual")).toBe(true);
  });

  it("are kept for players who were here a day ago, one an hour for each", async () => {
    const game = await newGame();
    for (const who of ["ann", "bob"]) await enter(game, `${who}@people.example`);
    await older(game);
    await enter(game, "new@evil.example"); // An account that a stranger made a moment ago.
    await fill(game, "open");
    mails = [];
    for (const who of ["new@evil.example", "ann@people.example", "ann@people.example", "ann@people.example", "bob@people.example"]) await ask(game, who);
    expect(mails.map(({ to }) => to)).toEqual(["ann@people.example", "bob@people.example"]);
    expect((await signIn(game, "ann@people.example", inMail(mails[0]))).status).toBe(200);
    const used = (await playerMails(env.DB, game.app.id)).kept.map(({ used }) => used);
    expect(new Set(used)).toEqual(new Set([2])); // Whoever got none used up nothing.
  });

  it("to delete and to sign in have a count each, so the one kind never keeps a player from the other", async () => {
    for (const [first, then] of [["delete", undefined], [undefined, "delete"]] as const) {
      const game = await newGame();
      await enter(game, "bob@people.example");
      await forget();
      mails = [];
      for (let i = 0; i < 4; i++) await ask(game, "bob@people.example", first);
      expect(mails).toHaveLength(3);
      const code = await codeFor(game, "bob@people.example", then);
      expect((await pub(game, "POST", then ? "/sign-in/delete" : "/sign-in", await proof(game, "bob@people.example", code, then))).status).toBe(200);
    }
  });

  it("do not go out while the app takes no sign-in, and a deletion still gets its code", async () => {
    const game = await newGame();
    await enter(game, "ann@people.example");
    mails = [];
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('intake', 'off')").run();
    expect((await ask(game, "ann@people.example")).body.error).toBe("closed_for_now");
    await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'intake'").run();
    await limitRows(game.app.id, 0);
    expect(why(await ask(game, "ann@people.example"))).toEqual([429, "over_budget"]);
    expect(mails).toEqual([]);
    expect((await ask(game, "ann@people.example", "delete")).body).toEqual({ sent: true });
    expect(mails).toHaveLength(1);
  });

  it("are not sent by a studio without the yes of the owner", async () => {
    const workspace = await newStudio(false);
    const game = await newGame({ workspace, on: false });
    expect(why(await server(game, "POST", "/setup", { sign_in: { email: true } }))).toEqual([409, "no_mail"]);
    await allow(workspace);
    expect((await server(game, "POST", "/setup", { sign_in: { email: true } })).status).toBe(200);
    expect((await playerAccounts(env, game.app, { email: true })).ways.email).toBe("ready");
    // What the developer's page shows: the addresses, and what the sign-in page still needs.
    const said = await playerAccounts(env, game.app, { email: true, page: { ways: ["email"] } });
    expect([said.ways.page, said.addresses]).toEqual(["ready", { page: `${env.AUTH_ORIGIN}/play/${game.key}`, delete: `${env.AUTH_ORIGIN}/play/${game.key}/delete`, back: `${env.AUTH_ORIGIN}/play/back` }]);
    expect((await playerAccounts(env, game.app, { page: { ways: ["email"] } })).ways.page).toBe("Not whole: codes by email are off.");
    await env.DB.prepare("UPDATE public_key SET revoked = 1 WHERE app = ?").bind(game.app.id).run();
    expect(await playerAccounts(env, game.app, { page: { ways: [] } })).toMatchObject({ ways: { page: "Not whole: the app has no public key." }, addresses: { page: null, delete: null } });
    await env.DB.prepare("UPDATE public_key SET revoked = NULL WHERE app = ?").bind(game.app.id).run();
    await allow(workspace, 0);
    expect([why(await ask(game, "ann@people.example")), why(await ask(game, "ann@people.example", "delete")), mails]).toEqual([[409, "no_mail"], [409, "no_mail"], []]);
    // The studios of the copy's owner need none.
    await env.DB.prepare('UPDATE "user" SET email = ? WHERE id = ?').bind(env.OPS_ROOT_EMAIL, `owner of ${workspace}`).run().catch(() => undefined);
    const owns = await env.DB.prepare('SELECT 1 FROM "user" WHERE id = ? AND email = ?').bind(`owner of ${workspace}`, env.OPS_ROOT_EMAIL).first();
    if (owns) expect(await playerMailOf(env, workspace)).toBe("ready");
    Object.assign(env, { MAIL_FROM: "" });
    expect(await playerMailOf(env, workspace)).not.toBe("no_sender");
    await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'player_mail_from'").run();
    expect(await playerMailOf(env, workspace)).toBe("no_sender");
    Object.assign(env, { MAIL_FROM: "sign-in@scoreroost.test" });
    expect(await playerMailOf(env, workspace)).not.toBe("no_sender");
    if (owns) await env.DB.prepare('UPDATE "user" SET email = ? WHERE id = ?').bind(`gone-${workspace}@made.test`, `owner of ${workspace}`).run();
  });

  it("do not go to a temporary address", async () => {
    expect(why(await ask(await newGame(), "ann@mailinator.com"))).toEqual([409, "throwaway_address"]);
  });

  it("have fixed parts, and an app's name cannot put an address or a header in", () => {
    const from = [{ AUTH_ORIGIN: SITE }, "codes@play.scoreroost.test"] as const;
    for (const name of ["evil.example/login", "Nest\r\nBcc: ann@people.example", "\u202Eelpmaxe.live", 'A" <x@evil.example>', "https://evil.example", "x".repeat(300)]) {
      const { subject, text, from: sender } = mailWith(...from, name, "sr_pk_x", "ABCDEFGHJK", false, {});
      expect(subject, name).not.toMatch(/[\r\n\u202A-\u202E\u2066-\u2069@]|evil\.example/);
      expect(sender.name, name).not.toMatch(/[\r\n\u202A-\u202E\u2066-\u2069@<>"]|evil\.example/);
      expect(text, name).not.toMatch(/evil\.example|people\.example|[\u202A-\u202E]/);
      expect(sender.name.length).toBeLessThanOrEqual(60);
    }
    const own = mailWith(...from, "Nest", "sr_pk_x", "ABCDEFGHJK", false, { subject: "Come in", hello: "Welcome back.", end: "Good luck." });
    expect(own.subject).toBe("Come in");
    for (const part of ["ABCDE-FGHJK", "Never tell this code to anyone.", `Sent by ${SITE} for this game, "Nest".`, "Welcome back.", "Good luck."]) expect(own.text).toContain(part);
    expect(own.text).toContain('Type it only in "Nest".\n');
    // Where the player types it in the browser, the mail names that place.
    // Alone on its line: a dot after it would become a part of the link.
    for (const [forDelete, path] of [[false, "/play/sr_pk_x"], [true, "/play/sr_pk_x/delete"]] as const) expect(mailWith(...from, "Nest", "sr_pk_x", "ABCDEFGHJK", forDelete, {}, true).text).toContain(`Type it only in "Nest" or on its page:\n${SITE}${path}\n`);
    expect(mailWith(...from, "Nest", "sr_pk_x", "ABCDEFGHJK", true, { subject: "Come in", hello: "Welcome back." }).text).toMatch(/^This code deletes your account in "Nest"\./);
    expect([own.subject, mailWith(...from, "Nest", "sr_pk_x", "ABCDEFGHJK", false, {}).subject].join()).not.toContain("ABCDE");
    expect(mailWith(...from, "\u202E", "sr_pk_x", "ABCDEFGHJK", false, {}).from.name).toBe("A game");
  });
});

describe("a deletion with a fresh proof", () => {
  it("works with the switch off, says nothing of who was there, and makes nobody", async () => {
    const game = await newGame();
    const ann = await enter(game, "ann@people.example");
    expect((await server(game, "POST", "/setup", { sign_in: { email: false } })).status).toBe(200);
    const code = await codeFor(game, "ann@people.example", "delete");
    const said = await pub(game, "POST", "/sign-in/delete", await proof(game, "ann@people.example", code, "delete"));
    expect([said.status, said.body]).toEqual([200, { deleted: true }]);
    expect(await inside(game, (store) => store.all("SELECT 1 FROM player"))).toEqual([]);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM deleted_player WHERE app = ?").bind(game.app.id).first<{ n: number }>())!.n).toBe(1);
    expect((await pub(game, "GET", "/player/hidden", undefined, ann.secret)).status).toBe(401);
    expect(why(await pub(game, "POST", "/sign-in/delete", await proof(game, "ann@people.example", code, "delete")))).toEqual([422, "wrong_code"]);
  });

  it("is for every provider, takes a proof once, and answers the same when there was nobody", async () => {
    const game = await testOf(await newGame());
    for (const provider of ["google", "apple", "game_center", "play_games", "steam", "email"]) {
      expect((await pub(game, "POST", "/sign-in", await made(game, `${provider}:ann`))).status, provider).toBe(200);
      const body = await made(game, `${provider}:ann`);
      const [there, gone] = [await pub(game, "POST", "/sign-in/delete", body), await pub(game, "POST", "/sign-in/delete", await made(game, `${provider}:ann`))];
      expect([there.status, there.text, there.headers], provider).toEqual([gone.status, gone.text, gone.headers]);
      expect(there.body).toEqual({ deleted: true });
      expect(why(await pub(game, "POST", "/sign-in/delete", body)), provider).toEqual([401, "wrong_nonce"]);
    }
    expect(await inside(game, (store) => store.all("SELECT 1 FROM player"))).toEqual([]);
  });

  it("tells the developer's server the joined sign-ins, passes a closed app and a player who is only kept", async () => {
    const game = await testOf(await newGame());
    const { player } = (await pub(game, "POST", "/sign-in", await made(game, "google:ann"))).body;
    const { code } = (await pub(game, "POST", "/sign-in/link-code", await made(game, "google:ann"))).body;
    expect((await pub(game, "POST", "/sign-in/link", { ...(await made(game, "email:ann")), code })).status).toBe(200);
    await inside(game, (store) => store.all("UPDATE player SET restricted = 1").length);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    const said = await pub(game, "POST", "/sign-in/delete", { ...(await made(game, "email:ann")) });
    expect([said.status, said.body]).toEqual([200, { deleted: true }]);
    expect(await inside(game, (store) => [store.all("SELECT 1 FROM player").length, store.all("SELECT 1 FROM joined_sign_in").length])).toEqual([0, 0]);
    expect(said.text).not.toContain(player);
  });
});

describe("a joined email sign-in", () => {
  const joined = async (first: string, second: string) => {
    const game = await testOf(await newGame());
    await pub(game, "POST", "/sign-in", await made(game, first));
    const { code } = (await pub(game, "POST", "/sign-in/link-code", await made(game, first))).body;
    const { body } = await pub(game, "POST", "/sign-in/link", { ...(await made(game, second)), code });
    return { game, ids: (body.sign_ins as { id: string }[]).map(({ id }) => id) };
  };
  const age = (game: Game, id: string, days: number) => inside(game, (store) => void store.all("UPDATE joined_sign_in SET added = added - ? WHERE id = ?", days * DAY, id));

  it("takes away only what was joined in the last 30 days, and says what stayed", async () => {
    for (const [days, status] of [[1, 200], [31, 409]] as const) {
      const { game, ids } = await joined("email:ann", "google:ann");
      await age(game, ids[0]!, 100);
      await age(game, ids[1]!, days);
      const said = await pub(game, "POST", "/sign-in/unlink", { ...(await made(game, "email:ann")), remove: ids[1] });
      expect([said.status, said.body.error]).toEqual([status, status === 200 ? undefined : "sign_in_too_old"]);
    }
    const { game, ids } = await joined("email:ann", "google:ann");
    const { code } = (await pub(game, "POST", "/sign-in/link-code", await made(game, "email:ann"))).body;
    await pub(game, "POST", "/sign-in/link", { ...(await made(game, "apple:ann")), code });
    await age(game, ids[0]!, 100);
    await age(game, ids[1]!, 31);
    const said = await pub(game, "POST", "/sign-in/unlink", { ...(await made(game, "email:ann")), remove: "newer" });
    expect(said.body.stayed).toEqual([ids[1]]);
    expect((await inside(game, (store) => store.all<{ provider: string }>("SELECT provider FROM joined_sign_in ORDER BY added"))).map(({ provider }) => provider)).toEqual(["email", "google"]);
    // Another way in may still take away any newer one.
    const old = await joined("google:bob", "email:bob");
    await age(old.game, old.ids[0]!, 100);
    await age(old.game, old.ids[1]!, 31);
    expect((await pub(old.game, "POST", "/sign-in/unlink", { ...(await made(old.game, "google:bob")), remove: old.ids[1] })).status).toBe(200);
  });

  it("writes its use once a month, and ends after 24 months without one, and takes nothing else along", async () => {
    const { game, ids } = await joined("google:ann", "email:ann");
    const used = () => inside(game, (store) => store.all<{ used: number | null }>("SELECT used FROM joined_sign_in WHERE id = ?", ids[1]!)[0]?.used);
    const come = async () => (await pub(game, "POST", "/sign-in", await made(game, "email:ann"))).body.secret as string;
    await come();
    expect(await used()).toBeNull();
    await age(game, ids[0]!, 1000);
    await age(game, ids[1]!, 31);
    const secret = await come();
    const first = await used();
    expect(first).toBeGreaterThan(0);
    await come();
    expect(await used()).toBe(first);
    // A passkey and a recovery code of a player who comes with Google. Nobody has to be thrown out.
    await inside(game, (store) => {
      const [{ number, handle }] = store.all<{ number: number; handle: string }>("SELECT number, handle FROM player") as [{ number: number; handle: string }];
      store.all("INSERT INTO passkey (id, player, handle, domain, key, created) VALUES ('one', ?, ?, 'game.example', 'x', ?)", number, handle, store.now());
      newCode(store, number, "recovery", store.now());
    });
    const left = async (days: number, day: number) => {
      await inside(game, (store) => {
        store.all("UPDATE joined_sign_in SET used = ? WHERE id = ?", store.now() - days * DAY, ids[1]!);
        while (clean(store, store.now() + day * DAY)); // It looks once a day.
      });
      return inside(game, (store) => store.all("SELECT 1 FROM joined_sign_in").length);
    };
    expect(await left(700, 0)).toBe(2);
    expect(await left(740, 1)).toBe(1);
    expect(await inside(game, (store) => store.all<{ provider: string }>("SELECT provider FROM joined_sign_in").map(({ provider }) => provider))).not.toContain("email");
    expect((await pub(game, "GET", "/player/hidden", undefined, secret)).status).toBe(200);
    expect(await inside(game, (store) => ["player", "passkey", "move_code"].map((table) => store.all(`SELECT 1 FROM ${table}`).length))).toEqual([1, 1, 1]);
    expect((await pub(game, "POST", "/sign-in", await made(game, "google:ann"))).body.player).toBe(ids[0]);
  });

  it("goes into a merge with its last use", async () => {
    const { game, ids } = await joined("google:ann", "email:ann");
    await inside(game, (store) => void store.all("UPDATE joined_sign_in SET used = 1700000000000 WHERE id = ?", ids[1]!));
    const { player } = (await pub(game, "POST", "/sign-in", await made(game, "apple:ann"))).body;
    const said = await server(game, "POST", `/players/${player}/merge`, { guest: ids[0], any: true });
    expect([said.status, said.text]).toEqual([200, expect.any(String)]);
    expect(await inside(game, (store) => store.all("SELECT external_id AS player, used FROM joined_sign_in JOIN player ON number = player WHERE joined_sign_in.provider = 'email'"))).toEqual([{ player, used: 1700000000000 }]);
  });

  it("goes into an export and a restore with its last use", async () => {
    const { game, ids } = await joined("google:ann", "email:ann");
    await inside(game, (store) => void store.all("UPDATE joined_sign_in SET used = 1700000000000 WHERE id = ?", ids[1]!));
    const all = () =>
      inside(game, (store) => {
        const lines: string[] = [];
        for (let next: string | null = null; ; ) {
          const piece: { lines: string[]; next: string | null } = exportPart(store, next);
          lines.push(...piece.lines);
          if ((next = piece.next) === null) return lines;
        }
      });
    const copy = await all();
    expect(copy.join("\n")).toContain('"used_at":"2023-11-14T22:13:20.000Z"');
    await inside(game, (store) => {
      store.change(store.now(), () => ["player", "joined_sign_in"].forEach((table) => store.all(`DELETE FROM ${table}`)));
      restorePart(store, copy.filter((line) => line.startsWith('{"player":')), store.now());
    });
    expect((await inside(game, (store) => store.all<{ used: number }>("SELECT used FROM joined_sign_in WHERE provider = 'email'")))[0]!.used).toBe(1700000000000);
    // The settings: what is off now stays off, at both tries, and an empty app gets none.
    const on = copy.map((line) => (line.startsWith('{"sign_in":') ? '{"sign_in":{"email":true}}' : line));
    const now = copy.filter((line) => !line.startsWith('{"sign_in":'));
    const reload = (from: string[], seen: string[]) => {
      const rules = restoreRules();
      seen.forEach((line) => rules.see(line));
      return [...rules.standing, ...from.flatMap((line) => rules.load(line)), ...rules.left()];
    };
    const first = reload(on, now);
    for (const lines of [first, reload(on, first), reload(on, [])]) expect(lines.filter((line) => line.startsWith('{"sign_in":'))).toEqual([]);
    expect(reload(now, on).filter((line) => line.startsWith('{"sign_in":'))).toEqual(['{"sign_in":{"email":true}}']);
  });
});

describe("an address", () => {
  it("is in no row, log, answer or export: only in the mail", async () => {
    const game = await newGame();
    const [address, plain] = ["ann.lee+nest@gmail.com", inboxOf("ann.lee+nest@gmail.com")];
    const { player } = await enter(game, address);
    await ask(game, address);
    await signIn(game, address, "AAAAA-AAAAA");
    await pub(game, "POST", "/sign-in/code", { email: address, nonce: "x", puzzle: "x", guesses: [1] });
    await pub(game, "POST", "/sign-in", { provider: "email", nonce: "x", token: { email: `${address}!`, code: "x" } });
    sends = false;
    await ask(game, address);
    sends = true;
    const before = await everything(game);
    await server(game, "GET", `/players/${player}`);
    await server(game, "GET", `/players/${player}/export`);
    await forget();
    const code = await codeFor(game, address, "delete");
    await pub(game, "POST", "/sign-in/delete", await proof(game, address, code, "delete"));
    const all = [before, await everything(game), ...logged, ...answers].join("\n").toLowerCase();
    expect(mails.length).toBeGreaterThan(1);
    expect(plain).not.toBe(address);
    for (const word of [address, plain, "ann.lee", plain.split("@")[0]!]) expect(all.includes(word), word).toBe(false);
    // The owner of the copy hears of the mail that failed. That one has no code, and no address of a player either.
    const [codes, others] = [mails.filter(({ to }) => to === address), mails.filter(({ to }) => to !== address)];
    expect(codes.length).toBeGreaterThan(1);
    for (const mail of codes) expect(all).not.toContain(inMail(mail).toLowerCase());
    expect(JSON.stringify(others).toLowerCase()).not.toContain("ann.lee");
  });

  it("is a made-up name in a test app, which sends no mail", async () => {
    const [live, game] = await (async () => { const one = await newGame(); return [one, await testOf(one)] as const; })();
    expect(why(await ask(game, "ann@people.example"))).toEqual([409, "test_app_address"]);
    expect((await ask(game, "test:ann")).body).toEqual({ sent: true });
    expect(why(await ask(live, "test:ann"))).toEqual([401, "wrong_sign_in"]);
    expect(mails).toEqual([]);
    expect((await pub(game, "POST", "/sign-in", await made(game, "email:ann"))).status).toBe(200);
    expect(why(await pub(live, "POST", "/sign-in", await made(live, "email:ann")))[0]).toBe(401);
    expect(why(await signIn(game, "ann@people.example", "AAAAA-AAAAA"))).toEqual([409, "test_app_address"]);
  });
});

describe("an agent and the docs", () => {
  it("turns it on only after the person agreed, and hears what is missing", async () => {
    const [ann, agent] = [new Person(`ann-${++n}@scoreroost.test`), new Agent()];
    await agent.ask(ann);
    const { app } = (await agent.use("create_app", { name: "Nest" })).body;
    const { workspace } = (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(app).first<{ workspace: string }>())!;
    const sent = { app, privacy_url: PRIVACY, sign_in: { email: true } };
    const ways = async () => (await agent.use("get_status", { app })).body.player_sign_in;
    expect((await ways()).email).toBe("off");
    expect((await agent.use("save_setup", sent)).body.error).toBe("ask_the_person");
    expect((await agent.use("save_setup", { ...sent, person_agreed: ["email_codes"] })).body.error).toBe("no_mail");
    await allow(workspace);
    expect((await agent.use("save_setup", { ...sent, person_agreed: ["email_codes"] })).body.saved).toBe(true);
    expect((await ways()).email).toBe("ready");
    expect((await agent.use("save_setup", { app, sign_in: { contact: "help@game.example", page: { ways: ["email"] } } })).body.error).toBe("ask_the_person");
    await allow(workspace, 0);
    expect((await ways()).email).toContain("has not allowed");
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE '%!%'").bind(app).all<{ what: string }>();
    expect(results.map(({ what }) => what.split("!")[1])).toEqual(["email_codes"]);
  });

  it("has code in the guide that signs a player in and deletes the account", async () => {
    const game = await newGame();
    const js = [...guide("sign_in", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
    const more = js.find((code) => code.includes("mailCode"))!;
    const device = new Function("fetch", `${js[0]!.replace("PUBLIC_KEY", game.key)}\n${more}\nreturn { mailCode, enterByMail, deleteByMail };`)(async (url: string, init: RequestInit) => {
      const said = await send(new URL(url).pathname, init.method!, JSON.parse(init.body as string));
      return { json: async () => said.body };
    });
    expect(await device.mailCode(" Ann@People.example")).toEqual({ sent: true });
    await settle();
    expect(await device.enterByMail("ANN@people.example ", inMail())).toMatchObject({ player: expect.stringMatching(/^pl_/) });
    expect(await device.mailCode("ann@people.example", "delete")).toEqual({ sent: true });
    await settle();
    expect(await device.deleteByMail("ann@people.example", inMail())).toEqual({ deleted: true });
    expect(await inside(game, (store) => store.all("SELECT 1 FROM player"))).toEqual([]);
  });

  it("goes along into a new test app, and stays when that is reset", async () => {
    const game = await testOf(await newGame());
    const now = async () => (await server(game, "GET", "/setup")).body.sign_in;
    expect(await now()).toEqual({ email: true });
    await pub(game, "POST", "/sign-in", await made(game, "email:ann"));
    await runInDurableObject(appObject(env, game.app), (object) => object.resetClock(room(1e9)));
    expect(await inside(game, (store) => store.all("SELECT 1 FROM player"))).toEqual([]);
    expect(await now()).toEqual({ email: true });
  });
});
