import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { type Actor, addKey, createApp } from "../worker/apps";
import { auth, placeHash } from "../worker/auth";
import { codeOfHour, codesOfDay, codesTo, codesToInvited, tagsOf } from "../worker/code";
import { deletePerson, inviteMails } from "../worker/deletion";
import { ownerMark } from "../worker/mail-state";
import { codesToNew } from "../worker/new-email";
import { erasePlayer } from "../worker/players";
import { Agent, MCP, Person, SITE, call, countingLimit } from "./agent";
import { room } from "./room";

afterEach(() => vi.restoreAllMocks());

const fromPage = { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" };
const api = async (who: Person, method: string, path: string, body?: unknown) => {
  const res = await who.open(`/api/account${path}`, { method, headers: fromPage, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};
const signedIn = async (email: string) => {
  const person = new Person(email);
  await person.signIn();
  const { user, workspace } = (await env.DB.prepare("SELECT u.id AS user, m.workspace FROM user u JOIN member m ON m.user = u.id WHERE u.email = ? AND m.role = 'owner' ORDER BY m.created").bind(email).first<{ user: string; workspace: string }>())!;
  return { person, actor: { user, workspace, role: "owner" } as Actor };
};
/** An invite to a workspace. The hash is made up, so nobody can accept it. */
const invite = (from: Actor, email: string) => run("INSERT INTO invite VALUES (?, ?, ?, 'viewer', ?, 1, 9e15)", `hash-of-${from.workspace}-${email}`, from.workspace, email, from.user);
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();

/** An app with a key, one player, a day of usage and one deleted player. */
async function newApp(actor: Actor, name: string) {
  const app = (await createApp(env.DB, actor, name))!;
  const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(key).digest("hex");
  await addKey(env.DB, actor, app, { name: "server", prefix: key.slice(0, 12), hash });
  const object = appObject(env, app);
  await object.saveBoards([{ key: "best", title: "Best", mode: "best", order: "high", period: "all", starts: null, ends: null, season_start: null, season_days: null, one_period: false, opens_before: 0, closes_after: 0, ties: "shared", tiebreak_order: "low", segment: false, buckets: false }], false, room(1e9));
  await object.record({ player: "kept-player", at: Date.now(), key: "1", scores: [{ board: "best", score: 1 }] }, room(1000));
  await erasePlayer(env, app, "gone-player", Date.now());
  await run("INSERT INTO public_key VALUES (?, ?, 'website', '[]', ?, 1, NULL)", `sr_pk_${app.id}`, app.id, actor.user);
  await run("INSERT INTO usage_day VALUES (?, '2026-12-01', 1, 1, 1, 1, '{}', 1, 1, 0, 0, 0)", app.id);
  await run("INSERT INTO listing (app, slug, title, url, created, changed) VALUES (?1, ?1, 'A made-up game', 'https://game.example.test/', 1, 1)", app.id);
  await run(`INSERT INTO profile (app, words, created, changed) VALUES (?, '{"type":"game","name":"A made-up game"}', 1, 1)`, app.id);
  return { app, hash, prefix: key.slice(0, 12) };
}

/** Every table of D1, and every row in it as one text. Not `guard`, what is full in totals: it is made again with each change of what is used. */
async function dump() {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name <> 'd1_migrations' ORDER BY name").all<{ name: string }>();
  return Object.fromEntries(await Promise.all(results.map(async ({ name }) => [name, (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results.map(({ guard: _, ...row }) => JSON.stringify(row))] as const)));
}

describe("a person's own account", () => {
  let ann: Person;
  let actor: Actor;
  let made: Awaited<ReturnType<typeof newApp>>;
  beforeAll(async () => {
    ({ person: ann, actor } = await signedIn("ann@scoreroost.test"));
    await new Agent("Ann's agent").ask(ann);
    made = await newApp(actor, "Puzzle");
  });
  const age = (minutes: number) => run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date(Date.now() - minutes * 60_000).toISOString(), actor.user);

  it("shows the account, and says whether the sign-in is fresh enough to delete it", async () => {
    const { body } = await api(ann, "GET", "");
    expect(body).toEqual({
      email: "ann@scoreroost.test",
      created: expect.any(Number),
      studios: [{ id: actor.workspace, name: "My studio", role: "owner", then: { stays: false, apps: 1, people: 1 } }],
      agents: 1,
      sessions: expect.arrayContaining([{ created: expect.any(Number), ends: expect.any(Number), here: true }]),
      sign_ins: [expect.any(Number)],
      may_change_email: true,
      fresh: true,
    });
    expect(body.sessions.filter(({ here }: { here: boolean }) => here)).toHaveLength(1);
    await age(11);
    expect((await api(ann, "GET", "")).body.fresh).toBe(false);
    await age(9);
    expect((await api(ann, "GET", "")).body.fresh).toBe(true);
  });

  it("counts the copies that a person takes, and reads no other person's lines for one", async () => {
    const { person } = await signedIn("copies@scoreroost.test");
    const limit = countingLimit("LIMIT_OPEN", 1);
    expect((await api(person, "GET", "/copy")).status).toBe(200);
    expect(await api(person, "GET", "/copy")).toMatchObject({ status: 429, body: { error: "slow_down" } });
    limit.mockRestore();
    const asks = vi.spyOn(env.DB, "prepare");
    expect((await api(person, "GET", "/copy")).status).toBe(200);
    const queries = asks.mock.calls.map(([query]) => query).filter((query) => query.includes("FROM trail"));
    asks.mockRestore();
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${query}`).bind("somebody").all<{ detail: string }>();
      expect(results.map(({ detail }) => detail).join()).toMatch(/trail_who|trail_about/);
    }
  });

  it("gives a copy of all that we keep about the person, and no token or hash", async () => {
    await run("INSERT INTO ops_audit (what, target, detail, time) VALUES ('person.sign_out', ?, NULL, 1), ('app.status', ?, 'status live to suspended', 2)", actor.user, made.app.id);
    // Eli's workspace, where Ann only looks: his app is not her data.
    const eli = await signedIn("eli@scoreroost.test");
    const his = await newApp(eli.actor, "His game");
    await run("INSERT INTO member VALUES (?, ?, 'viewer', ?)", eli.actor.workspace, actor.user, Date.now());
    await run("INSERT INTO trail (workspace, who, what, time) VALUES (?, ?, 'member.viewer ' || ?, 5)", eli.actor.workspace, eli.actor.user, actor.user);
    await run("INSERT INTO ops_audit (what, target, detail, time) VALUES ('app.status', ?, NULL, 3)", his.app.id);
    // What the desk allows each of the two, and the last warning.
    for (const { workspace } of [actor, eli.actor]) await run("UPDATE workspace SET limits_json = '{\"apps\":7}', warned = 9 WHERE id = ?", workspace);
    await invite(eli.actor, ann.email);
    await invite(eli.actor, "third@scoreroost.test");
    await invite(actor, "friend@scoreroost.test");
    await run("INSERT INTO copy_key VALUES ('hash-of-copy', ?, 'sr_ck_AAAAAA', ?, 1, NULL, NULL), ('hash-of-his', ?, 'sr_ck_BBBBBB', ?, 1, NULL, NULL)", actor.workspace, actor.user, eli.actor.workspace, eli.actor.user);
    const { body, headers } = await api(ann, "GET", "/copy");
    expect(headers.get("Content-Disposition")).toBe('attachment; filename="scoreroost-account.json"');
    expect(headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({
      account: { id: actor.user, email: "ann@scoreroost.test", email_checked: true, created: expect.any(String), changed: expect.any(String) },
      workspaces: expect.arrayContaining([expect.objectContaining({ id: actor.workspace, name: "My studio", role: "owner", warned: 9, limits_json: '{"apps":7}' }), expect.objectContaining({ id: eli.actor.workspace, role: "viewer", warned: null, limits_json: null })]),
      public_keys: [{ app: made.app.id, name: "website", made_by_you: 1 }],
      directory_listings: [{ app: made.app.id, title: "A made-up game", state: "draft" }],
      app_profiles: [{ app: made.app.id, words: '{"type":"game","name":"A made-up game"}' }],
      invites_for_you: [{ workspace: "My studio", role: "viewer", expires: 9e15 }],
      invites_by_you: [{ workspace: actor.workspace, role: "viewer" }],
      changes_about_you: [{ workspace: eli.actor.workspace, what: `member.viewer ${actor.user}` }],
      apps: [{ id: made.app.id, name: "Puzzle" }],
      keys: [{ name: "server", prefix: made.prefix, kind: "full", registered_by_you: 1 }],
      copy_keys: [{ workspace: actor.workspace, prefix: "sr_ck_AAAAAA", created: 1, last_used: null, revoked: null, made_by_you: 1 }],
      agents: [{ name: "Ann's agent", write: true }],
      our_changes_to_your_account: [{ what: "person.sign_out", target: actor.user }, { what: "app.status", target: made.app.id }],
    });
    for (const other of ["friend@", "third@", "eli@", "hash-of-", his.app.id, "His game", eli.actor.user]) expect(JSON.stringify(body), other).not.toContain(other);
    expect((await api(eli.person, "DELETE", "", { email: eli.person.email })).body).toEqual({ deleted: true });
    expect(body.your_changes.map(({ what }: { what: string }) => what)).toEqual(expect.arrayContaining(["workspace.create", "agent.allow", "app.create", "key.add full"]));
    expect(body.sessions.length).toBeGreaterThan(0);
    const { results } = await env.DB.prepare("SELECT token FROM session UNION SELECT token FROM oauthAccessToken UNION SELECT token FROM oauthRefreshToken").all<{ token: string }>();
    for (const secret of [...results.map(({ token }) => token), made.hash, "kept-player", "gone-player"]) expect(JSON.stringify(body)).not.toContain(secret);
  });

  it("puts the other address for alerts in the copy of the owner, and of nobody else", async () => {
    const { person } = await signedIn("owner@scoreroost.test");
    await run("INSERT INTO ops_setting (name, value) VALUES ('alert_to', ?)", JSON.stringify({ to: "alerts@scoreroost.test", owner: ownerMark(env) }));
    expect((await api(person, "GET", "/copy")).body.address_for_alerts).toBe("alerts@scoreroost.test");
    expect((await api(ann, "GET", "/copy")).body).not.toHaveProperty("address_for_alerts");
    await run("DELETE FROM ops_setting WHERE name = 'alert_to'");
  });

  it("ends every other session", async () => {
    const elsewhere = new Person("ann@scoreroost.test");
    await elsewhere.signIn();
    expect((await api(ann, "POST", "/sign-out-others")).body.ended).toBeGreaterThan(0);
    expect((await elsewhere.open("/api/me")).status).toBe(401);
    expect((await ann.open("/api/me")).status).toBe(200);
    expect((await api(ann, "GET", "")).body.sessions).toHaveLength(1);
    expect((await api(ann, "POST", "/sign-out-others")).body).toEqual({ ended: 0 });
  });

  it("refuses to delete without the typed address and a fresh sign-in", async () => {
    for (const bad of [{}, { email: ann.email, user: "other" }]) expect((await api(ann, "DELETE", "", bad)).body.error).toBe("bad_request");
    expect((await api(ann, "DELETE", "", { email: "bob@scoreroost.test" })).body.error).toBe("confirm_mismatch");
    await age(11);
    const old = await api(ann, "DELETE", "", { email: ann.email });
    expect([old.status, old.body.error]).toEqual([403, "sign_in_again"]);
    expect((await ann.open("/api/account", { method: "DELETE", body: JSON.stringify({ email: ann.email }), headers: { "Sec-Fetch-Mode": "cors" } })).status).toBe(403); // No Origin.
    expect((await api(ann, "GET", "")).status).toBe(200);
  });
});

describe("deleting an account", () => {
  it("leaves nothing of the person in any table, and takes nothing from another", async () => {
    const bob = await signedIn("bob@scoreroost.test");
    const cat = await signedIn("cat@scoreroost.test");
    const bobsAgent = new Agent("Bob's agent");
    await bobsAgent.ask(bob.person);
    const bobsApp = await newApp(bob.actor, "Bob's game");
    await invite(bob.actor, "friend@scoreroost.test");
    // The tables that hold nothing about a person.
    await run("INSERT INTO ops_setting VALUES ('alerts', 'on')");
    await run("INSERT INTO ops_error (cause, place, name, message, app, first, last, times, solved) VALUES ('cause', 'place', 'Error', 'message', NULL, 1, 1, 1, NULL)");
    await run("INSERT INTO ops_error_hour VALUES ('2026-12-01T10', 1)");
    await run("INSERT INTO ops_alert (cause, sent) VALUES ('cause', 1)");
    await run("INSERT INTO job_run (job, started) VALUES ('clean', 1)");
    await run("INSERT INTO barred VALUES ('hash', 9e15)");
    await run("INSERT INTO oauthClientAssertion VALUES ('assertion', '2030-01-01')");
    await run("INSERT OR IGNORE INTO oauthResource (id, identifier, name) VALUES ('resource', ?, 'MCP')", MCP);
    const link = (id: string, client: string) => run("INSERT OR IGNORE INTO oauthClientResource (id, clientId, resourceId) VALUES (?, ?, ?)", id, client, MCP);
    await link("bobs", bobsAgent.store.client.client_id);
    // Nobody signs in with another company now. The table came with Better Auth, and it is emptied all the same.
    const elsewhere = (id: string, user: string) => run("INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?, '1', 'none', ?, '2026-01-01', '2026-01-01')", id, user);
    await elsewhere("bobs", bob.actor.user);
    await run("DELETE FROM verification WHERE id IN ('sign-up', 'codes asked for', 'agents registered')"); // The three counts that all people share.
    await run("INSERT INTO handover VALUES (?, ?, ?, 1, 9e15)", cat.actor.workspace, cat.actor.user, cat.actor.user);
    await run("INSERT INTO frozen_person VALUES (?, 1)", cat.actor.user);
    await run("DELETE FROM verification WHERE identifier LIKE 'apps:%' OR identifier LIKE 'studios:%'");
    const before = await dump();

    // Ann has her own studio, is an admin in Bob's and a member of Cat's.
    const ann = await signedIn("eli@scoreroost.test"); // An address of her own, so that no test above has touched it.
    const email = ann.person.email;
    const agent = new Agent("Her agent");
    await agent.ask(ann.person);
    await link("hers", agent.store.client.client_id);
    // She also lets in the agent that Bob let in, under the same registration.
    const both = new Agent("Bob's agent");
    both.store.client = bobsAgent.store.client;
    await both.ask(ann.person);
    await elsewhere("hers", ann.actor.user);
    const mine = await newApp(ann.actor, "Her game");
    const second = await newApp(ann.actor, "Her other game");
    await run("INSERT INTO member VALUES (?, ?, 'admin', ?)", bob.actor.workspace, ann.actor.user, Date.now());
    await run("INSERT INTO member VALUES (?, ?, 'member', ?)", cat.actor.workspace, ann.actor.user, Date.now());
    // Bob and Cat are in hers. Invites go to her, from her there, and from her here.
    await run("INSERT INTO member VALUES (?, ?, 'admin', ?), (?, ?, 'viewer', ?)", ann.actor.workspace, bob.actor.user, Date.now(), ann.actor.workspace, cat.actor.user, Date.now());
    await invite(bob.actor, email);
    await invite({ ...bob.actor, user: ann.actor.user }, "one@scoreroost.test");
    await invite(ann.actor, "two@scoreroost.test");
    const inBobs = { ...ann.actor, workspace: bob.actor.workspace, role: "admin" } as Actor;
    const shared = `sr_sk_${randomBytes(32).toString("base64url")}`;
    await addKey(env.DB, inBobs, bobsApp.app, { name: "hers", prefix: shared.slice(0, 12), hash: createHash("sha256").update(shared).digest("hex") });
    await run("INSERT INTO public_key VALUES ('sr_pk_hers', ?, 'hers', '[]', ?, 1, NULL)", bobsApp.app.id, ann.actor.user);
    const code = (id: string, identifier: string, value: string) => run("INSERT INTO verification VALUES (?, ?, ?, '2030-01-01', '2026-01-01', '2026-01-01')", id, identifier, value);
    await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
    await code("count", `notice:${ann.actor.user}`, "");
    await code("mails", inviteMails(email), "");
    await code("codes", codesTo(email), "");
    await code("codes-day", codesOfDay(email), "");
    await code("codes-hour", codeOfHour(email), "");
    await code("tags", tagsOf(email), "");
    await code("codes-invited", codesToInvited(email), "");
    await code("codes-new", codesToNew(email), "");
    await code("grant", "a-code-for-an-agent", JSON.stringify({ type: "authorization_code", userId: ann.actor.user }));
    await run("INSERT INTO ops_audit (what, target, time) VALUES ('person.freeze', ?, 1)", ann.actor.user);

    await run("INSERT INTO handover VALUES (?, ?, ?, 1, 9e15)", bob.actor.workspace, ann.actor.user, bob.actor.user);
    await run("INSERT INTO trail (workspace, who, what, time) VALUES (?1, ?1, 'session.end_others', 1)", ann.actor.user);
    await run("INSERT INTO frozen_person VALUES (?, 1)", ann.actor.user);
    // A copy key of her studio, and one of Bob's from the time when she owned that.
    await run("INSERT INTO copy_key VALUES ('hers', ?, 'sr_ck_AAAAAA', ?, 1, NULL, NULL), ('bobs', ?, 'sr_ck_BBBBBB', ?, 1, NULL, 2)", ann.actor.workspace, ann.actor.user, bob.actor.workspace, ann.actor.user);
    // An agent key in her studio, and one in Bob's.
    await run("INSERT INTO agent_key VALUES ('in-hers', ?1, ?3, 'sr_ak_AAAAAA', 'job', 1, 1, NULL, 9e15), ('in-bobs', ?2, ?3, 'sr_ak_BBBBBB', 'job', 0, 1, NULL, 9e15)", ann.actor.workspace, bob.actor.workspace, ann.actor.user);
    await run("INSERT INTO ending_mail VALUES (?, '2027-03-31', NULL, 1)", ann.actor.user);
    await run("INSERT INTO play_games_client VALUES (?, 'made-up-client', 'sealed', 1)", ann.actor.workspace);
    await run("INSERT INTO steam_app (workspace, steam_app, sealed, created) VALUES (?, 480, 'sealed', 1)", ann.actor.workspace);
    await run("INSERT INTO outside_key (id, workspace, kind, ids_json, sealed, created) VALUES ('hers', ?, 'apns', '{}', 'sealed', 1)", ann.actor.workspace);
    // A logo of her studio. Its file and its row go with the studio: test/pictures.test.ts.
    await run("INSERT INTO picture VALUES ('hers', ?, NULL, 'logo', 'image/png', 1, ?, 1, NULL)", ann.actor.workspace, ann.actor.user);

    // The mail with her code counts in `spend_day`, in a total without a name.
    // Every table holds something, and all but the ones without people hold something of hers. A new table fails here until it is seeded and deleted.
    const seeded = await dump();
    for (const [table, rows] of Object.entries(seeded)) expect(rows.length, table).toBeGreaterThan(0);
    const untouched = Object.keys(seeded).filter((table) => seeded[table]!.every((row) => before[table]!.includes(row)));
    expect(untouched).toEqual(["barred", "job_run", "oauthClientAssertion", "oauthResource", "ops_alert", "ops_error", "ops_error_hour"]);

    expect((await api(ann.person, "DELETE", "", { email: email.toUpperCase() })).body).toEqual({ deleted: true });

    const after = await dump();
    const kept: [string, Record<string, unknown>][] = [];
    for (const [table, rows] of Object.entries(after)) {
      // How much the copy used and what is full, in totals without a name. They count on, with her deleted apps in them.
      if (table === "spend_day" || table === "ops_setting") continue;
      // Nothing of somebody else is gone.
      for (const row of before[table]!) expect(rows, table).toContain(row);
      for (const row of rows) if (!before[table]!.includes(row)) kept.push([table, JSON.parse(row)]);
    }
    // What is left of her names her by the bare id: her lines in other people's workspaces, and what the owner did. Her keys there go on and name nobody.
    // We had stopped her, so a keyed hash keeps her address out.
    // One of the day's places for new people was taken, and one for new agents. Her new apps and studios of today count on, under a keyed hash, so that a new account gives no fresh day. All of it ends at midnight.
    expect(kept.filter(([table]) => table === "verification").map(([, row]) => [row.identifier, row.value]).sort()).toEqual([["agents registered", "1"], [`apps:${placeHash(email)}`, "2"], ["sign-up", "1"], [`studios:${placeHash(email)}`, "1"]]);
    expect(kept.map(([table]) => table).sort()).toEqual(["api_key", "barred", "copy_key", "ops_audit", "ops_audit", "public_key", "trail", "verification", "verification", "verification", "verification"]);
    expect(kept.filter(([table]) => table === "ops_audit").map(([, { what, target, detail }]) => [what, target, detail]).sort()).toEqual([["person.freeze", ann.actor.user, null], ["person.left", ann.actor.user, "account to deleted"]]);
    expect(kept.find(([table]) => table === "api_key")![1]).toMatchObject({ app: bobsApp.app.id, created_by: null });
    expect(kept.find(([table]) => table === "public_key")![1]).toMatchObject({ created_by: null });
    expect(kept.find(([table]) => table === "copy_key")![1]).toMatchObject({ workspace: bob.actor.workspace, created_by: "" });
    expect(kept.find(([table]) => table === "trail")![1]).toMatchObject({ workspace: bob.actor.workspace, who: ann.actor.user, what: "key.add full" });
    const text = JSON.stringify(after);
    for (const gone of [email, ann.actor.workspace, mine.app.id, second.app.id, agent.store.client.client_id, "Her agent", "Her game", "one@", "two@"]) expect(text).not.toContain(gone);
    // Not even an empty table is left, or Cloudflare would keep the object for ever.
    for (const { app } of [mine, second]) expect(await runInDurableObject(appObject(env, app), (_, state) => state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'player'").toArray())).toEqual([]);
    expect(await appObject(env, bobsApp.app).player("kept-player")).not.toBe(null);

    expect((await ann.person.open("/api/me")).status).toBe(401);
    await deletePerson(env, ann.actor.user); // A second time changes nothing.
    expect(await dump()).toEqual(after);
    expect((await call(both.store.tokens.access_token)).status).toBe(401);
    expect((await call(bobsAgent.store.tokens.access_token)).status).toBe(200);
  });

  it("can be asked again after it stopped half way", async () => {
    const dan = await signedIn("dan@scoreroost.test");
    await newApp(dan.actor, "Dan's game");
    vi.spyOn(AppObject.prototype, "wipe").mockRejectedValueOnce(new Error("The object did not answer"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await api(dan.person, "DELETE", "", { email: dan.person.email })).status).toBe(500);
    // Every way in closed first.
    expect((await dan.person.open("/api/me")).status).toBe(401);
    await dan.person.signIn();
    expect((await api(dan.person, "DELETE", "", { email: dan.person.email })).body).toEqual({ deleted: true });
    expect(JSON.stringify(await dump())).not.toMatch(/dan@scoreroost|Dan's game/);
    expect((await env.DB.prepare("SELECT detail FROM ops_audit WHERE what = 'person.left' AND target = ?").bind(dan.actor.user).all()).results).toEqual([{ detail: "account to deleted" }]);
  });
});
