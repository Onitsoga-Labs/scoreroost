import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type Actor, type App, PREFIX, addKey, appIn, appsOf, createApp, hashOfKey, keysOf, revokeKey, rotateKey } from "../worker/apps";
import { REASONS } from "../worker/reasons";
import { madeStudio } from "./agent";
import { appObject } from "../worker/app-object";
import { limitRows } from "./room";

const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
const newKey = () => `sr_sk_${randomBytes(32).toString("base64url")}`;
const call = async (key: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, {
    method,
    headers: { ...(key && { Authorization: `Bearer ${key}` }), ...(body !== undefined && { "Content-Type": "application/json" }), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};

async function newApp(workspace: string, name = "Game") {
  await madeStudio(workspace);
  const app = (await createApp(env.DB, actor(workspace), name))!;
  const key = newKey();
  expect(await addKey(env.DB, actor(workspace), app, { name: "server", prefix: key.slice(0, PREFIX), hash: hashOfKey(key) })).toEqual({ name: "server", prefix: expect.stringMatching(/^sr_sk_/), kind: "full", fresh: true });
  return { app, key };
}
const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);

let mine: { app: App; key: string };
let theirs: { app: App; key: string };
beforeAll(async () => {
  mine = await newApp("mine");
  theirs = await newApp("theirs");
  const boards = [
    { key: "daily", title: "Daily", mode: "first", period: "day", closes_after: 3600, opens_before: 840, segment: true },
    { key: "count", title: "Count", mode: "best", buckets: true },
  ];
  expect((await call(mine.key, "POST", "/boards", { boards })).body.saved).toBe(true);
});

describe("keys", () => {
  it("opens only the app that the key belongs to, whatever the request says", async () => {
    expect((await call(theirs.key, "GET", "/boards")).body).toEqual({ boards: [] });
    expect((await call(theirs.key, "GET", "/boards/daily/view")).body.error).toBe("unknown_board");
    const hot = { key: "hot", title: "Hot", mode: "best", period: "last_24_hours" };
    expect((await call(mine.key, "POST", "/boards", { boards: [hot] })).body.saved).toBe(true);
    expect((await call(mine.key, "GET", "/boards/hot/top")).body).toMatchObject({ of: 0, since: expect.any(String) });
    for (const path of ["top", "view", "periods"]) expect(await call(theirs.key, "GET", `/boards/hot/${path}`)).toMatchObject({ status: 404, body: { error: "unknown_board" } });
    // An app id in the body is an unknown field.
    const event = { app: mine.app.id, player: "p", occurred_at: now(), scores: [{ board: "daily", score: 1 }] };
    expect((await call(theirs.key, "POST", "/events", event, { "Idempotency-Key": "k" })).status).toBe(400);
    await call(mine.key, "POST", "/events", { player: "secret-player", occurred_at: now(), scores: [{ board: "count", score: 1 }] }, { "Idempotency-Key": "k" });
    expect((await call(theirs.key, "GET", "/players/secret-player")).body.error).toBe("no_player");
    expect((await call(theirs.key, "DELETE", `/players/secret-player?occurred_at=${now()}`)).body).toEqual({ deleted: false, receipt: expect.any(String) });
    expect((await call(mine.key, "GET", "/players/secret-player")).status).toBe(200);
  });

  it("takes no other app from the address or from a header", async () => {
    const [mine, theirs] = [await newApp("address-a"), await newApp("address-b")];
    const [asked, header] = [`?app=${mine.app.id}`, { "X-App-Id": mine.app.id }];
    await call(mine.key, "POST", "/boards", { boards: [{ key: "daily", title: "Mine", mode: "first", period: "day" }] });
    await call(mine.key, "POST", "/events", { player: "hidden-player", occurred_at: now(), scores: [{ board: "daily", score: 77 }] }, { "Idempotency-Key": "mine" });
    // Both apps have a board of this name, so an answer from the wrong one would show.
    expect((await call(theirs.key, "POST", "/boards", { boards: [{ key: "daily", title: "Theirs", mode: "first", period: "day" }] })).body.saved).toBe(true);
    const event = { player: "their-player", occurred_at: now(), scores: [{ board: "daily", score: 5 }] };
    const said = [
      await call(theirs.key, "GET", `/boards/daily/view${asked}`),
      await call(theirs.key, "GET", "/boards/daily/view", undefined, header),
      await call(theirs.key, "GET", `/players/hidden-player${asked}`),
      await call(theirs.key, "GET", "/players/hidden-player", undefined, header),
      await call(theirs.key, "POST", `/events${asked}`, event, { "Idempotency-Key": "query" }),
      await call(theirs.key, "POST", "/events", event, { "Idempotency-Key": "header", ...header }),
    ];
    expect(said.map(({ status, body }) => [status, body.error])).toEqual([[400, "bad_request"], [200, undefined], [404, "no_player"], [404, "no_player"], [200, undefined], [200, undefined]]);
    expect(JSON.stringify(said)).not.toMatch(/"score":77|hidden/);
    expect(JSON.stringify((await call(mine.key, "GET", "/boards/daily/view")).body)).toContain('"score":77'); // So the look above can find it.
    // What was sent is in the app of the key only.
    expect([(await call(theirs.key, "GET", "/players/their-player")).status, (await call(mine.key, "GET", "/players/their-player")).status]).toEqual([200, 404]);
  });

  it("refuses a key that is missing, wrong, revoked or of a suspended app, at the next request", async () => {
    const { app, key } = await newApp("keys");
    const works = async (sent: string | null, headers = {}) => (await call(sent, "GET", "/boards", undefined, headers)).status;
    expect(await works(key)).toBe(200);
    for (const wrong of [null, newKey(), key.slice(0, -1), `${key}x`, key.replace("sr_sk_", "sr_pk_"), hashOfKey(key)]) expect(await works(wrong)).toBe(401);
    expect(await works(null, { Authorization: `Basic ${key}` })).toBe(401);
    expect((await call(null, "GET", `/boards?key=${key}`)).status).toBe(401);

    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    expect((await call(key, "GET", "/boards")).body).toMatchObject({ error: "suspended" });
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(app.id).run();
    expect(await works(key)).toBe(200);
    expect(await revokeKey(env.DB, actor("keys"), app, { name: "another name", prefix: key.slice(0, PREFIX) })).toBe(false);
    expect(await revokeKey(env.DB, actor("keys"), app, { name: "server", prefix: key.slice(0, PREFIX) })).toBe(true);
    expect(await works(key)).toBe(401);
    // A key that stopped once never works again, for nobody.
    const again = { name: "again", prefix: key.slice(0, PREFIX), hash: hashOfKey(key) };
    expect(await addKey(env.DB, actor("keys"), app, again)).toBe("used_before");
    expect(await addKey(env.DB, actor("mine"), mine.app, { ...again, hash: hashOfKey(theirs.key) })).toBe("used_before");
  });

  it("refuses http before it reads the key, except on this machine", async () => {
    const ask = async (origin: string) => {
      const res = await exports.default.fetch(`${origin}/v1/boards`, { headers: { Authorization: `Bearer ${mine.key}` } });
      return [res.status, ((await res.json()) as { error?: string }).error];
    };
    const used = () => env.DB.prepare("SELECT last_used FROM api_key WHERE hash = ?").bind(hashOfKey(mine.key)).first("last_used");
    await env.DB.prepare("UPDATE api_key SET last_used = NULL WHERE hash = ?").bind(hashOfKey(mine.key)).run();
    expect(await ask("http://scoreroost.test")).toEqual([403, "https_required"]);
    expect(await ask("http://localhost.evil.test")).toEqual([403, "https_required"]);
    expect(await used()).toBe(null);
    expect(await ask("http://localhost:45599")).toEqual([200, undefined]);
    await vi.waitFor(async () => expect(await used()).toBeGreaterThan(Date.now() - 5000));
  });

  it("stores no key, shows no hash, and keeps five live keys at most", async () => {
    const { app, key } = await newApp("many");
    for (let i = 0; i < 4; i++) {
      const more = newKey();
      expect(await addKey(env.DB, actor("many"), app, { name: `k${i}`, prefix: more.slice(0, PREFIX), hash: hashOfKey(more) })).toEqual({ name: `k${i}`, prefix: expect.stringMatching(/^sr_sk_/), kind: "full", fresh: true });
    }
    const sixth = newKey();
    expect(await addKey(env.DB, actor("many"), app, { name: "k5", prefix: sixth.slice(0, PREFIX), hash: hashOfKey(sixth) })).toBe("too_many_keys");
    expect(await addKey(env.DB, actor("many"), app, { name: "server", prefix: key.slice(0, PREFIX), hash: hashOfKey(key) })).toEqual({ name: "server", prefix: key.slice(0, PREFIX), kind: "full", fresh: false });
    const shown = JSON.stringify(await keysOf(env.DB, app));
    expect(shown).not.toContain(hashOfKey(key));
    const { results } = await env.DB.prepare("SELECT * FROM api_key").all();
    expect(JSON.stringify(results)).not.toContain(key.slice(PREFIX));
    const { results: trail } = await env.DB.prepare("SELECT app, who, what FROM trail WHERE workspace = 'many'").all();
    expect(trail).toEqual([{ app: app.id, who: "owner of many", what: "app.create" }, ...Array(5).fill({ app: app.id, who: "owner of many", what: "key.add full" })]);
  });

  describe("rotated", () => {
    const opens = async (key: string) => (await call(key, "GET", "/boards")).status === 200;
    const turn = async (workspace: string, app: App, old: string, more: Partial<Parameters<typeof rotateKey>[3]> = {}, next = newKey()) =>
      ({ next, said: await rotateKey(env.DB, actor(workspace), app, { name: "server", prefix: old.slice(0, PREFIX), new_prefix: next.slice(0, PREFIX), hash: hashOfKey(next), overlap: false, ...more }) });

    it("keep their name, get a new secret, and the old one stops at once or a day later", async () => {
      const { app, key } = await newApp("turned");
      const { next, said } = await turn("turned", app, key);
      expect(said).toEqual({ name: "server", prefix: next.slice(0, PREFIX), old_stops: null, fresh: true });
      expect([await opens(key), await opens(next)]).toEqual([false, true]);

      const later = await turn("turned", app, next, { overlap: true });
      const { old_stops } = later.said as { old_stops: number };
      expect(old_stops - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
      expect(old_stops - Date.now()).toBeLessThanOrEqual(24 * 3_600_000);
      expect([await opens(next), await opens(later.next)]).toEqual([true, true]);
      expect((await keysOf(env.DB, app)).map(({ name, revoked, works }) => [name, revoked === null ? "stays" : works ? "ends" : "ended"])).toEqual([["server", "ended"], ["server", "ends"], ["server", "stays"]]);
      // It ends by itself. No job has to run.
      await env.DB.prepare("UPDATE api_key SET revoked = ? WHERE hash = ?").bind(Date.now() - 1, hashOfKey(next)).run();
      expect([await opens(next), await opens(later.next)]).toEqual([false, true]);

      const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? ORDER BY id").bind(app.id).all();
      expect(results.map(({ what }) => what)).toEqual(["app.create", "key.add full", "key.rotate", "key.rotate"]);
    });

    it("answer the same call again with what the first one did", async () => {
      const { app, key } = await newApp("twice");
      const { next, said } = await turn("twice", app, key, { overlap: true });
      expect((await turn("twice", app, key, { overlap: true }, next)).said).toEqual({ ...(said as object), fresh: false });
      expect([await opens(key), await opens(next)]).toEqual([true, true]);
      // Another new key for one on its last day: never the answer that there is no such key.
      expect((await turn("twice", app, key)).said).toBe("rotated_before");
      expect(await opens(key)).toBe(true);
      // The person now wants it to stop at once.
      expect((await turn("twice", app, key, { overlap: false }, next)).said).toEqual({ name: "server", prefix: next.slice(0, PREFIX), old_stops: null, fresh: false });
      expect([await opens(key), await opens(next)]).toEqual([false, true]);
      // A slow copy of the first call cannot bring it back.
      expect((await turn("twice", app, key, { overlap: true }, next)).said).toMatchObject({ old_stops: null, fresh: false });
      expect(await opens(key)).toBe(false);
    });

    it("never stop the old one when the new one is refused", async () => {
      const { app, key } = await newApp("refused");
      const other = newKey();
      await addKey(env.DB, actor("refused"), app, { name: "other", prefix: other.slice(0, PREFIX), hash: hashOfKey(other) });
      expect((await turn("refused", app, key, { name: "another name" })).said).toBe("no_key");
      expect((await turn("refused", app, key, { hash: hashOfKey(theirs.key) })).said).toBe("used_before");
      expect((await turn("refused", app, key, {}, other)).said).toBe("used_before");
      expect((await turn("refused", app, key, { new_prefix: key.slice(0, PREFIX) })).said).toBe("used_before"); // Two keys with one name and one prefix: a stop would take both.
      expect((await turn("refused", app, theirs.key)).said).toBe("no_key");
      expect([await opens(key), await opens(other), await opens(theirs.key)]).toEqual([true, true, true]);
      expect(await env.DB.prepare("SELECT count(*) AS n FROM trail WHERE app = ? AND what = 'key.rotate'").bind(app.id).first("n")).toBe(0);
    });

    it("are stopped in their own app only", async () => {
      const { app, key } = await newApp("stops-own");
      const stop = (old: string) => revokeKey(env.DB, actor("stops-own"), app, { name: "server", prefix: old.slice(0, PREFIX) });
      expect([await stop(theirs.key), await opens(theirs.key)]).toEqual([false, true]);
      expect([await stop(key), await opens(key)]).toEqual([true, false]);
    });

    it("work in an app with five keys, and can stop before their last day is over", async () => {
      const { app, key } = await newApp("full");
      for (let i = 0; i < 4; i++) {
        const more = newKey();
        await addKey(env.DB, actor("full"), app, { name: `k${i}`, prefix: more.slice(0, PREFIX), hash: hashOfKey(more) });
      }
      const [first, all] = [key, [key]];
      for (let i = 0; i < 5; i++) {
        const { next, said } = await turn("full", app, all.at(-1)!, { overlap: true });
        expect(said).toMatchObject({ fresh: true });
        all.push(next);
      }
      expect((await turn("full", app, all.at(-1)!, { overlap: true })).said).toBe("too_many_old_keys");
      const last = await turn("full", app, all.at(-1)!); // A key that leaked can always go.
      expect([await opens(all.at(-1)!), await opens(last.next), await opens(first)]).toEqual([false, true, true]);

      const stop = () => revokeKey(env.DB, actor("full"), app, { name: "server", prefix: first.slice(0, PREFIX) });
      expect([await stop(), await opens(first), await stop()]).toEqual([true, false, false]);
      expect((await turn("full", app, first)).said).toBe("no_key");
      const sixth = newKey();
      expect(await addKey(env.DB, actor("full"), app, { name: "k5", prefix: sixth.slice(0, PREFIX), hash: hashOfKey(sixth) })).toBe("too_many_keys");
    });

    it("let only one of two at the same time through", async () => {
      const { app, key } = await newApp("race");
      const both = await Promise.all([turn("race", app, key), turn("race", app, key)]);
      expect(both.map(({ said }) => (typeof said === "string" ? said : "turned")).sort()).toEqual(["no_key", "turned"]);
      expect((await keysOf(env.DB, app)).filter(({ revoked }) => revoked === null)).toHaveLength(1);
    });
  });

  it("gives a workspace its own apps only, as many as it has room for, and the same app for the same name", async () => {
    const { app } = await newApp("three");
    await env.DB.prepare("UPDATE workspace SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ apps: 3 }), actor("three").workspace).run();
    expect((await createApp(env.DB, actor("three"), "Game"))!.id).toBe(app.id);
    const made = await Promise.all(Array.from({ length: 20 }, (_, i) => createApp(env.DB, actor("three"), `Game ${i + 2}`)));
    expect(made.filter((one) => one)).toHaveLength(2);
    expect((await appsOf(env.DB, actor("three"))).map(({ name }) => name).sort()).toEqual(["Game", ...made.flatMap((one) => (one ? [one.name] : []))].sort());
    expect(await appIn(env.DB, actor("three"), mine.app.id)).toBe(null);
    expect(await appIn(env.DB, actor("three"), app.id)).toMatchObject({ id: app.id, jurisdiction: "eu" });
  });
});

describe("events", () => {
  const spec = () => ({
    player: "a91f",
    segment: "PT",
    occurred_at: now(),
    scores: [{ board: "daily", period: today(), score: 27, tiebreak: 212 }, { board: "count", score: 41 }],
  });

  it("answers the example of the spec, and the same key again changes nothing", async () => {
    const event = spec();
    const sent = await call(mine.key, "POST", "/events", event, { "Idempotency-Key": "7f3c1e:daily" });
    expect(sent.status).toBe(200);
    expect(sent.headers.get("Cache-Control")).toBe("no-store");
    expect(sent.body).toEqual({ duplicate: false, scores: [{ board: "daily", period: today(), result: "counted" }, { board: "count", period: "", result: "counted" }] });
    expect((await call(mine.key, "POST", "/events", event, { "Idempotency-Key": "7f3c1e:daily" })).body).toEqual({ duplicate: true });

    const seen = await call(mine.key, "GET", `/boards/daily/view?period=${today()}&player=a91f&segment=PT`);
    expect(seen.body).toMatchObject({ board: "daily", period: [today()], of: 1, place: 1, better: 0, list: [{ place: 1, player: "a91f", score: 27, tiebreak: 212, period: today() }] });
    // Without a period it is today's.
    expect((await call(mine.key, "GET", "/boards/daily/view?player=a91f")).body).toMatchObject({ period: [today()], place: 1 });
    expect((await call(mine.key, "GET", "/boards/count/buckets")).body.buckets).toContainEqual({ score: 41, count: 1 });
    expect((await call(mine.key, "GET", "/boards/daily/buckets")).body.error).toBe("no_buckets");
  });

  it("refuses what does not fit, names the field, and never repeats the value", async () => {
    const bad: [string, object, string][] = [
      ["a stray field", { email: "ann@example.com" }, ""],
      ["an email address as the player", { player: "ann@example.com" }, "player"],
      ["an IP address as the player", { player: "203.0.113.9" }, "player"],
      ["an IPv6 address as the player", { player: "2001:db8::1" }, "player"],
      ["an IP address with a port as the player", { player: "203.0.113.9:51234" }, "player"],
      ["a phone number as the player", { player: "+351912345678" }, "player"],
      ["a name with a space", { player: "Ann Example" }, "player"],
      ["an email address in the look", { look: { who: "ann@example.com" } }, "look.who"],
      ["a name in the look", { look: { username: "ann" } }, "look.username"],
      ["a text in show", { scores: [{ board: "count", score: 1, show: { note: "Ann was here" } }] }, "scores.0.show.note"],
      ["a segment that is a sentence", { segment: "ann from porto" }, "segment"],
      ["a fraction", { scores: [{ board: "count", score: 1.5 }] }, "scores.0.score"],
      ["no scores", { scores: [] }, "scores"],
      ["eleven boards", { scores: Array(11).fill({ board: "count", score: 1 }) }, "scores"],
      ["a moment that is not one", { occurred_at: "yesterday" }, "occurred_at"],
      ["a day that does not exist", { scores: [{ board: "daily", score: 1, period: "2026-02-30" }] }, "scores.0.period"],
    ];
    for (const [name, change, field] of bad) {
      const { status, body } = await call(mine.key, "POST", "/events", { ...spec(), ...change }, { "Idempotency-Key": "bad" });
      expect(status, name).toBe(400);
      expect(body.error, name).toBe("bad_request");
      expect(body.issues[0].field, name).toBe(field);
      expect(JSON.stringify(body), name).not.toMatch(/ann@|Ann|203\.0|2001:db8|351912/);
    }
    for (const key of [undefined, "", "ann@example.com", "x".repeat(129)]) {
      const { status, body } = await call(mine.key, "POST", "/events", spec(), key === undefined ? {} : { "Idempotency-Key": key });
      expect([status, body.issues?.[0].field]).toEqual([400, "Idempotency-Key"]);
    }
    expect((await call(mine.key, "POST", "/events", "{ not json", { "Idempotency-Key": "k" })).status).toBe(400);
    expect((await call(mine.key, "POST", "/events", { ...spec(), segment: "x".repeat(17_000) }, { "Idempotency-Key": "k" })).status).toBe(413);
  });

  it("says why an event was refused and what to do, with a status that a queue understands", async () => {
    const send = (more: object) => call(mine.key, "POST", "/events", { ...spec(), ...more }, { "Idempotency-Key": `r${JSON.stringify(more).length}` });
    expect(await send({ scores: [{ board: "nope", score: 1 }] })).toMatchObject({ status: 404, body: { error: "unknown_board", board: "nope", message: REASONS.unknown_board } });
    expect(await send({ occurred_at: "2020-01-01T00:00:00Z" })).toMatchObject({ status: 422, body: { error: "too_old" } });
    const { app, key } = await newApp("small");
    await call(key, "POST", "/boards", { boards: [{ key: "count", title: "C", mode: "best" }] });
    // The count of what the key did writes rows too, a moment after the answer.
    const used = await vi.waitFor(() => runInDurableObject(appObject(env, app), ({ store }) => (expect(store.all("SELECT 1 FROM key_day")).toHaveLength(1), store.today(Date.now()).rows_written)));
    await limitRows(app.id, used + 5); // The first event fits, and writes more than that.
    const event = { player: "p", occurred_at: now(), scores: [{ board: "count", score: 1 }] };
    expect((await call(key, "POST", "/events", event, { "Idempotency-Key": "1" })).status).toBe(200);
    const over = await call(key, "POST", "/events", event, { "Idempotency-Key": "2" });
    expect([over.status, over.body.error]).toEqual([429, "over_budget"]);
    expect(Number(over.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(Number(over.headers.get("Retry-After"))).toBeLessThanOrEqual(86_400);
    expect((await call(mine.key, "POST", "/events", event, { "Idempotency-Key": "other app" })).status).toBe(400); // A space in the key.
    expect((await call(mine.key, "POST", "/events", event, { "Idempotency-Key": "other-app" })).status).toBe(200);
  });
});

describe("boards", () => {
  const save = (key: string, boards: object[], check?: boolean) => call(key, "POST", "/boards", { boards, ...(check !== undefined && { check }) });

  it("explains a board before it saves it, and saves all of them or none", async () => {
    const { key } = await newApp("boards");
    const week = { key: "week", title: "Week", mode: "best", period: "week", ties: "tiebreak", closes_after: 120 };
    const checked = await save(key, [week], true);
    expect(checked.body).toEqual({
      saved: false,
      boards: [
        {
          key: "week",
          result: "created",
          reads:
            "Each player has one entry per week. Their best score counts, and higher is better. When two scores tie, the one with the lower `tiebreak` ranks higher. It resets every Monday at midnight UTC. Scores count until 2 hours after the week ends.",
        },
      ],
    });
    expect((await call(key, "GET", "/boards")).body.boards).toEqual([]);
    expect((await save(key, [week])).body).toMatchObject({ saved: true });
    expect((await save(key, [week])).body.boards[0].result).toBe("same");
    expect((await save(key, [{ ...week, mode: "latest" }])).body.boards[0].result).toBe("changed");
    await save(key, [week]);

    await call(key, "POST", "/events", { player: "p", occurred_at: now(), scores: [{ board: "week", score: 1, tiebreak: 1 }] }, { "Idempotency-Key": "k" });
    const other = { key: "other", title: "Other", mode: "first" };
    const refused = await save(key, [other, { ...week, mode: "latest", order: "low" }]);
    expect(refused).toMatchObject({ status: 409, body: { error: "board_in_use", board: "week", fields: ["mode", "order"] } });
    expect((await call(key, "GET", "/boards")).body.boards).toMatchObject([{ key: "week", mode: "best", locked: true }]);
    expect((await save(key, [{ ...week, title: "This week", list_from: 5 }])).body.boards[0].result).toBe("changed");
    // The answer has the form that the next call takes, apart from `locked`.
    const [{ locked, ...listed }] = (await call(key, "GET", "/boards")).body.boards;
    expect([locked, listed.title, listed.list_from]).toEqual([true, "This week", 5]);
    expect((await save(key, [listed])).body.boards[0].result).toBe("same");
  });

  it("refuses settings that cannot work, and more than 20 boards", async () => {
    const { key } = await newApp("limits");
    const wrong = [{ mode: "sum" }, { mode: "best", one_period: true }, { mode: "best", closes_after: 5 }, { mode: "best", score_step: 5 }, { mode: "best", key: "with space" }, { mode: "best", title: " " }];
    for (const board of wrong) expect((await save(key, [{ key: "b", title: "B", ...board }])).status, JSON.stringify(board)).toBe(400);
    const some = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ key: `b${from + i}`, title: "B", mode: "best" }));
    expect((await save(key, some(0, 15))).status).toBe(200);
    expect((await save(key, some(10, 11))).body.error).toBe("too_many_boards");
    expect((await save(key, some(10, 10))).status).toBe(200);
  });
});

it("reads the whole board page by page, and refuses questions that a board cannot answer", async () => {
  const { key } = await newApp("pages");
  await call(key, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }, { key: "row", title: "Row", mode: "latest", period: "day", one_period: true }, { key: "day", title: "Day", mode: "best", period: "day" }] });
  const entries = Array.from({ length: 25 }, (_, i) => ({ player: `p${i}`, occurred_at: now(), score: i % 7 }));
  expect((await call(key, "POST", "/import", { board: "b", entries })).body).toEqual({ counted: 25, kept: 0, deleted: 0 });
  const seen: string[] = [];
  for (let from = ""; ; ) {
    const { body } = await call(key, "GET", `/boards/b/top?limit=10${from && `&from=${from}`}`);
    seen.push(...body.list.map((line: { player: string }) => line.player));
    if (!body.next) break;
    from = body.next;
  }
  expect(seen.length).toBe(25);
  expect(new Set(seen).size).toBe(25);
  const why = async (path: string) => (await call(key, "GET", path)).body.error;
  expect(await why("/boards/b/view?segment=PT")).toBe("no_segments");
  expect(await why("/boards/b/view?period=2026-12-22")).toBe("bad_period");
  expect(await why("/boards/day/view?period=2026-12-21,2026-12-22")).toBe("one_period_only");
  expect(await why("/boards/row/view?period=2026-12-21,2026-12-22,2026-12-22")).toBe(undefined);
  for (const query of ["limit=101", "limit=0", "from=1", "from=1.2.3;DROP", "colour=red"]) expect(await why(`/boards/b/top?${query}`), query).toBe("bad_request");
  expect(await why("/nothing")).toBe("not_found");
});

it("compares chosen players among themselves, for the app of the key only", async () => {
  const { key } = await newApp("friends");
  await call(key, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }, { key: "day", title: "Day", mode: "best", period: "day" }] });
  await call(key, "POST", "/import", { board: "b", entries: [9, 8, 8, 7].map((score, i) => ({ player: `p${i}`, occurred_at: now(), score })) });
  const among = (body: object, sent = key, board = "b") => call(sent, "POST", `/boards/${board}/among`, body);
  const said = await among({ players: ["p3", "p1", "p2", "stranger"] });
  expect(said.headers.get("Cache-Control")).toBe("no-store");
  expect(said.body).toMatchObject({ board: "b", of: 3, list: [{ place: 1, player: "p1" }, { place: 1, player: "p2" }, { place: 3, player: "p3" }] });
  expect((await among({ players: ["p1"], period: today() }, key, "day")).body).toMatchObject({ period: [today()], of: 0, list: [] });
  for (const bad of [{}, { players: [] }, { players: Array(101).fill("p") }, { players: ["ann@example.com"] }, { players: ["p1"], board: "day" }]) expect((await among(bad)).status, JSON.stringify(bad)).toBe(400);
  expect((await among({ players: ["p1"] }, key, "a%20b")).status).toBe(400);
  expect((await among({ players: ["p1"] }, key, "none")).body.error).toBe("unknown_board");
  expect((await among({ players: ["p1"] }, theirs.key)).body.error).toBe("unknown_board"); // Another app has no such board.
  expect((await call(null, "POST", "/boards/b/among", { players: ["p1"] })).status).toBe(401);

  // While we take no new data, whatever only reads goes on, also as a POST.
  await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('intake', 'off')").run();
  const closed = [await among({ players: ["p1"] }), await call(key, "POST", "/player-tokens", { player: "p1" }), await call(key, "GET", "/boards"), await call(key, "POST", "/boards", {}), await call(key, "POST", "/import", {}), await call(key, "PUT", "/players/p1", {})];
  await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'intake'").run();
  expect(closed.map(({ status }) => status)).toEqual([200, 200, 200, 503, 503, 503]);
});

it("gives all places of a player in the periods that run, for the app of the key only", async () => {
  const { key } = await newApp("places");
  await call(key, "POST", "/boards", { boards: [{ key: "day", title: "Day", mode: "best", period: "day" }, { key: "b", title: "B", mode: "best" }, { key: "empty", title: "Empty", mode: "best" }] });
  await call(key, "POST", "/import", { board: "day", period: "2026-01-01", entries: [{ player: "p", occurred_at: "2026-01-01T12:00:00Z", score: 1 }] });
  await call(key, "POST", "/import", { board: "b", entries: [{ player: "q", occurred_at: now(), score: 9 }, { player: "p", occurred_at: now(), score: 7 }] });
  const said = await call(key, "GET", "/players/p/places");
  expect(said.headers.get("Cache-Control")).toBe("no-store");
  expect(said.body).toEqual({ player: "p", label: expect.any(String), places: [{ board: "b", title: "B", period: null, segment: null, score: 7, tiebreak: 0, place: 2, of: 2, occurred_at: expect.any(String), shown: expect.any(Object) }] });
  await call(key, "POST", "/events", { player: "p", occurred_at: now(), scores: [{ board: "day", score: 3 }] }, { "Idempotency-Key": "k" });
  expect((await call(key, "GET", "/players/p/places")).body.places.map((one: any) => [one.board, one.period, one.place])).toEqual(expect.arrayContaining([["day", today(), 1], ["b", null, 2]]));
  expect((await call(theirs.key, "GET", "/players/p/places")).body.error).toBe("no_player");
  expect((await call(null, "GET", "/players/p/places")).status).toBe(401);
});

it("counts several events in one request, each on its own, and only as far as the day's budget goes", async () => {
  const { app, key } = await newApp("batch");
  await call(key, "POST", "/boards", { boards: [{ key: "sum", title: "Sum", mode: "total" }] });
  const line = (id: string, score: number, more: object = {}) => ({ key: id, player: "p", occurred_at: now(), scores: [{ board: "sum", score }], ...more });
  const send = (events: unknown, sent = key) => call(sent, "POST", "/events/batch", { events });
  const sum = async () => (await call(key, "GET", "/players/p")).body.entries[0].score;

  const events = [line("a", 1), line("b", 2, { scores: [{ board: "none", score: 2 }] }), line("c", 4, { nick: "Ann" }), 7, line("d", 8, { key: undefined }), line("a", 16), line("e", 32)];
  const said = await send(events);
  expect(said).toMatchObject({ status: 200 });
  expect(said.headers.get("Cache-Control")).toBe("no-store");
  expect(said.body.results).toMatchObject([
    { duplicate: false, scores: [{ board: "sum", result: "counted" }] },
    { error: "unknown_board", message: REASONS.unknown_board, board: "none" },
    { error: "bad_request" },
    { error: "bad_request" },
    { error: "bad_request", issues: [{ field: "key" }] },
    { duplicate: true },
    { duplicate: false, scores: [{ board: "sum", result: "counted" }] },
  ]);
  expect(JSON.stringify(said.body)).not.toMatch(/\bAnn\b/);
  expect(await sum()).toBe(33);
  // The key is the same one as the header of a single event.
  expect((await call(key, "POST", "/events", { player: "p", occurred_at: now(), scores: [{ board: "sum", score: 1 }] }, { "Idempotency-Key": "a" })).body).toMatchObject({ duplicate: true });

  for (const bad of [[], Array(51).fill(line("x", 1))]) expect((await send(bad)).body.error).toBe("bad_request");
  expect((await send([line("z", 1)], theirs.key)).body.results).toMatchObject([{ error: "unknown_board" }]);
  expect((await send([line("z", 1)], "sr_pk_nothing")).status).toBe(401);

  // Room for one more event today.
  const wrote = await runInDurableObject(appObject(env, app), (_, { storage }) => storage.sql.exec<{ rows_written: number }>("SELECT sum(rows_written) AS rows_written FROM usage_day").one().rows_written);
  await limitRows(app.id, Math.ceil(((wrote + 1) * 100) / 90));
  const last = (await send([line("f", 1), line("g", 1), line("h", 1)])).body.results;
  await limitRows(app.id, 1e9);
  expect(last).toMatchObject([{ duplicate: false }, { error: "over_budget", message: REASONS.over_budget }, { error: "over_budget" }]);
  expect(await sum()).toBe(34);
});

it("takes a player's name with an event, a batch line and on its own, and shows it with the lines", async () => {
  const { key } = await newApp("names");
  await call(key, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "best" }] });
  const event = (id: string, player: string, name: string | null) => call(key, "POST", "/events", { player, name, occurred_at: now(), scores: [{ board: "b", score: 9 }] }, { "Idempotency-Key": id });
  const put = (body: object, player = "p") => call(key, "PUT", `/players/${player}`, { occurred_at: now(), ...body });
  const places = async () => (await call(key, "GET", "/players/p/places")).body;

  // Off: the score counts, and the name alone is refused. On its own it refuses the call.
  expect((await event("1", "p", "Ann")).body).toMatchObject({ scores: [{ result: "counted" }], name: { result: "refused", reason: "names_off" } });
  expect(await put({ name: "Ann" })).toMatchObject({ status: 422, body: { error: "names_off", message: REASONS.names_off } });
  expect(await places()).not.toHaveProperty("name");

  expect((await call(key, "POST", "/setup", { names: true })).body.names).toMatchObject({ result: "changed" });
  expect((await event("2", "p", "Ann")).body.name).toEqual({ result: "set" });
  expect(await places()).toMatchObject({ player: "p", name: "Ann", tag: expect.any(Number) });
  expect((await call(key, "GET", "/boards/b/top")).body.list[0]).toMatchObject({ player: "p", name: "Ann", tag: expect.any(Number) });
  const bad = await put({ name: "Ann Lee", look: { avatar: 2 } });
  expect(bad).toMatchObject({ status: 422, body: { error: "bad_name", message: REASONS.bad_name, why: "characters" } });
  expect(JSON.stringify(bad.body)).not.toMatch(/\bLee\b/);
  expect((await call(key, "GET", "/players/p")).body).not.toHaveProperty("look.avatar"); // All or nothing.
  expect((await put({ name: "Bo" })).body).toEqual({ ok: true, name: { result: "set" } });
  expect((await put({})).status).toBe(400);

  const lines = (await call(key, "POST", "/events/batch", { events: [{ key: "3", player: "q", name: "Cy", occurred_at: now(), scores: [{ board: "b", score: 1 }] }, { key: "4", player: "p", name: null, occurred_at: now(), scores: [{ board: "b", score: 1 }] }] })).body.results;
  expect(lines).toMatchObject([{ name: { result: "set" } }, { name: { result: "removed" } }]);
  expect(await places()).not.toHaveProperty("tag");
});

it("says the place with a score, only when asked and only for one event", async () => {
  const { key } = await newApp("places-after");
  await call(key, "POST", "/boards", {
    boards: [
      { key: "b", title: "B", mode: "best" },
      { key: "from", title: "From", mode: "best", list_from: 50 },
      { key: "days", title: "Days", mode: "latest", period: "day", one_period: true },
      { key: "old", title: "Old", mode: "best", archived: true },
    ],
  });
  let n = 0;
  const send = async (player: string, scores: object[], more: object = {}, at = Date.now()) =>
    (await call(key, "POST", "/events", { player, occurred_at: new Date(at).toISOString(), scores, ...more }, { "Idempotency-Key": `k${++n}` })).body;
  expect((await send("p", [{ board: "b", score: 9 }])).scores).toEqual([{ board: "b", period: "", result: "counted" }]);
  expect((await send("p", [{ board: "b", score: 9 }], { places: false })).scores[0]).not.toHaveProperty("place");
  expect((await send("q", [{ board: "b", score: 20 }, { board: "from", score: 5 }, { board: "old", score: 5 }], { places: true })).scores).toEqual([
    { board: "b", period: "", result: "counted", place: 1, of: 2 },
    { board: "from", period: "", result: "counted", place: null, of: 0 },
    { board: "old", period: "", result: "refused", reason: "archived" },
  ]);
  // The better score stays, and its place is the answer.
  expect((await send("p", [{ board: "b", score: 1 }], { places: true })).scores).toEqual([{ board: "b", period: "", result: "kept", place: 2, of: 2 }]);
  // One entry in all: the newer one stands in the period of today, also when a result of yesterday comes late.
  await send("p", [{ board: "days", score: 4, version: 2 }]);
  expect((await send("p", [{ board: "days", score: 3, version: 1 }], { places: true }, Date.now() - 86_400_000)).scores[0]).toMatchObject({ result: "kept", place: 1, of: 1 });
  // Who is hidden from everyone sees the place that they would have.
  await call(key, "PUT", "/players/q/hidden", { from: "everyone" });
  expect((await send("q", [{ board: "b", score: 30 }], { places: true })).scores[0]).toMatchObject({ place: 1, of: 2 });
  expect((await send("p", [{ board: "b", score: 9 }], { places: true })).scores[0]).toMatchObject({ place: 1, of: 1 });

  const event = { player: "p", occurred_at: now(), scores: [{ board: "b", score: 10 }], places: true };
  expect((await call(key, "POST", "/events", event, { "Idempotency-Key": "same" })).body.scores[0]).toMatchObject({ place: 1 });
  expect((await call(key, "POST", "/events", event, { "Idempotency-Key": "same" })).body).toEqual({ duplicate: true });
  expect((await call(key, "POST", "/events/batch", { events: [{ ...event, key: "in-a-batch" }] })).body.results[0]).toMatchObject({ error: "bad_request" });
  // Another app has none of it.
  expect((await call((await newApp("places-other")).key, "POST", "/events", event, { "Idempotency-Key": "x" })).body.error).toBe("unknown_board");
});

it("sets a look, copies a player, corrects an entry and deletes them, in both lists", async () => {
  const { app, key } = await newApp("life");
  await call(key, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "first" }] });
  await call(key, "POST", "/events", { player: "p", occurred_at: now(), scores: [{ board: "b", score: 9 }] }, { "Idempotency-Key": "k" });
  expect((await call(key, "PUT", "/players/p", { look: { avatar: 3 }, occurred_at: now() })).body).toEqual({ ok: true });
  expect((await call(key, "PUT", "/players/p", { look: { avatar: 3 } })).status).toBe(400);
  expect((await call(key, "GET", "/players/p")).body).toMatchObject({ look: { avatar: 3 }, entries: [{ board: "b", score: 9 }] });
  expect((await call(key, "DELETE", "/players/p/entries?board=b")).body).toEqual({ removed: 1 });
  expect((await call(key, "DELETE", "/players/p")).status).toBe(400); // Without a moment.

  const at = now();
  expect((await call(key, "DELETE", `/players/p?occurred_at=${at}`)).body).toEqual({ deleted: true, receipt: expect.any(String) });
  expect((await call(key, "DELETE", `/players/p?occurred_at=${at}`)).body).toEqual({ deleted: false, receipt: expect.any(String) });
  expect((await call(key, "GET", "/players/p")).status).toBe(404);
  const rows = await env.DB.prepare("SELECT hash, at FROM deleted_player WHERE app = ?").bind(app.id).all();
  expect(rows.results).toEqual([{ hash: expect.stringMatching(/^[0-9a-f]{64}$/), at: Date.parse(at) }]);
});

it("keeps a deleted player out when the customer's clock is ahead", async () => {
  const { key } = await newApp("ahead");
  await call(key, "POST", "/boards", { boards: [{ key: "b", title: "B", mode: "first" }] });
  const ahead = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
  const play = (at: string, id: string) => call(key, "POST", "/events", { player: "p", occurred_at: at, scores: [{ board: "b", score: 9 }] }, { "Idempotency-Key": id });
  const waits = ahead(120);
  expect((await play(ahead(100), "1")).status).toBe(200);
  expect((await call(key, "DELETE", `/players/p?occurred_at=${ahead(150)}`)).body).toEqual({ deleted: true, receipt: expect.any(String) });
  expect((await play(waits, "2")).body.error).toBe("deleted");
  expect((await call(key, "GET", "/players/p")).status).toBe(404);
  expect((await play(ahead(200), "3")).status).toBe(200); // They came back after it.
});

it("writes no key and no player's id to the log when something fails", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  await env.DB.exec("ALTER TABLE deleted_player RENAME TO away");
  const res = await call(mine.key, "DELETE", `/players/secret-player?occurred_at=${now()}`);
  await env.DB.exec("ALTER TABLE away RENAME TO deleted_player");
  const logged = said.mock.calls.flat().join();
  said.mockRestore();
  expect([res.status, res.body.error]).toEqual([500, "internal"]);
  expect(logged).toContain("/v1/players/:id");
  expect(logged).not.toContain("secret-player");
  expect(logged).not.toContain(mine.key.slice(PREFIX));
  // Sent again, it finishes.
  expect((await call(mine.key, "DELETE", `/players/secret-player?occurred_at=${now()}`)).status).toBe(200);
});
