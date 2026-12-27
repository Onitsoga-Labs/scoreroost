import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { pushDue, pushStats } from "../worker/app-object/push";
import { DAY } from "../worker/app-object/store";
import { forgetGoogleTokens } from "../worker/google-token";
import { addOutsideKey } from "../worker/outside-keys";
import { type Asked, type Inside, LOTS, browserAt, outside, withPush } from "./push-tools";

/* What goes to Apple, Google and the makers of browsers, what their answers mean, and what a wake may cost. Nobody outside is asked: the answers are written from the documents of each. */

const NOW = Date.parse("2027-01-06T12:01:00Z");
const [MINUTE, HOUR] = [60_000, 3_600_000];
const pem = (bytes: ArrayBuffer) => `-----BEGIN ${"PRIVATE"} KEY-----\n${Buffer.from(bytes).toString("base64")}\n-----END ${"PRIVATE"} KEY-----\n`;
let p8: string, rsa: string, applePublic: CryptoKey, googlePublic: CryptoKey;
let logged: string[] = [];
beforeAll(async () => {
  const [ec, other] = (await Promise.all([
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]),
    crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]),
  ])) as [CryptoKeyPair, CryptoKeyPair];
  [applePublic, googlePublic] = [ec.publicKey, other.publicKey];
  [p8, rsa] = (await Promise.all([ec, other].map(async ({ privateKey }) => pem((await crypto.subtle.exportKey("pkcs8", privateKey)) as ArrayBuffer)))) as [string, string];
});
beforeEach(() => {
  forgetGoogleTokens();
  logged = [];
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
});
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const BUNDLE = "com.example.game";
const token = (n: number) => n.toString(16).padStart(64, "a");
const iphone = (n: number, more = {}) => ({ channel: "apns", app: BUNDLE, address: token(n), keys: undefined, ...more });
const android = (name: string) => ({ channel: "fcm", app: "made-up-game", address: `${name}:${"x".repeat(100)}`, keys: undefined });
const workspaceOf = async (id: string) => (await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(id).first<string>("workspace"))!;
async function keysFor(at: Inside, ...kinds: ("apns" | "fcm")[]) {
  const actor = { user: "someone", workspace: await workspaceOf(at.id), role: "owner" as const };
  const ids: string[] = [];
  for (const kind of kinds) {
    const said = await addOutsideKey(env.DB, actor, kind === "apns" ? { kind, key_id: "ABC123DEFG", team: "TEAM123456", bundles: [BUNDLE], key: p8 } : { kind, file: JSON.stringify({ type: "service_account", project_id: "made-up-game", private_key: rsa, client_email: "push@made-up-game.iam.gserviceaccount.com" }) });
    ids.push((said as { id: string }).id);
  }
  return ids;
}
const wrongOf = (id: string) => env.DB.prepare("SELECT wrong FROM outside_key WHERE id = ?").bind(id).first<string | null>("wrong");
const read = (text: string) => JSON.parse(Buffer.from(text, "base64url").toString()) as Record<string, unknown>;
const json = (status: number, body: object, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const google = (answer: (asked: Asked, n: number) => Response = () => json(200, { name: "x" })) => outside((asked, n) => (asked.url.startsWith("https://oauth2.") ? json(200, { access_token: "made-up-token", expires_in: 3599 }) : answer(asked, n)));
const next = () => vi.setSystemTime(Date.now() + 1000);

describe("Apple", () => {
  it("gets the call as its documents say, with one token for 40 minutes", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      at.score("ann");
      await at.device("ann", iphone(1));
      await at.device("ann", iphone(2, { sandbox: true }));
      const asked = outside(() => new Response(null, { status: 200 }));
      const say = () => at.send({ awaited: true, message: { title: "Your turn", text: "Bob played.", data: { game: 7 }, group: "games", sound: false } });
      await say();
      await at.app.alarm();
      expect(asked.map(({ url }) => url).sort()).toEqual([`https://api.push.apple.com/3/device/${token(1)}`, `https://api.sandbox.push.apple.com/3/device/${token(2)}`]);
      const { headers, body } = asked[0]!;
      expect(Object.fromEntries(headers)).toMatchObject({ "apns-topic": BUNDLE, "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": expect.stringMatching(/^.{16}$/), "apns-expiration": String((NOW + 30 * DAY) / 1000) });
      expect(JSON.parse(body.toString())).toEqual({ aps: { alert: { title: "Your turn", body: "Bob played." }, badge: 1, "thread-id": "games", category: "direct" }, kind: "direct", line: expect.any(Number), data: { game: 7 } });
      const [head, claims, sign] = headers.get("authorization")!.replace("bearer ", "").split(".") as [string, string, string];
      expect([read(head), read(claims)]).toEqual([{ alg: "ES256", kid: "ABC123DEFG" }, { iss: "TEAM123456", iat: Math.floor(NOW / 1000) }]);
      expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, applePublic, Buffer.from(sign, "base64url"), Buffer.from(`${head}.${claims}`))).toBe(true);
      const stored = await env.DB.prepare("SELECT state_json FROM outside_key WHERE id = ?").bind(id).first<string>("state_json");
      expect(stored).not.toContain(sign); // Sealed.
      vi.setSystemTime(NOW + 39 * MINUTE);
      await say();
      await at.app.alarm();
      vi.setSystemTime(NOW + 41 * MINUTE);
      await say();
      await at.app.alarm();
      const auth = asked.map(({ headers }) => headers.get("authorization"));
      expect([auth[2] === auth[0], auth[4] === auth[0]]).toEqual([true, false]);
    }));

  it("says that a device is gone, and false tokens stop no key", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      const names = Array.from({ length: 41 }, (_, i) => `p${i}`);
      for (const [i, name] of names.entries()) { at.score(name); await at.device(name, i < 20 ? iphone(i) : i < 40 ? browserAt(name) : iphone(i)); }
      const asked = outside(({ url }) => (url.includes("apple") ? (url.endsWith(token(40)) ? new Response(null, { status: 200 }) : json(400, { reason: "BadDeviceToken" })) : new Response(null, { status: 403 })));
      await at.send({ players: names, awaited: true });
      while ((pushDue(at.store, Date.now()) ?? Infinity) <= Date.now()) { await at.app.alarm(); next(); }
      expect(asked).toHaveLength(41);
      expect(await wrongOf(id!)).toBeNull();
      expect(at.store.all("SELECT player FROM receiver")).toEqual([{ player: at.number("p40") }]);
      expect(pushStats(at.store, 1).days).toMatchObject([{ sent: 1, failed: 20 }]); // A browser that is gone is no failure.
    }));

  it("stops a wrong key after one call, tells the developer once a day, and goes on when the key works", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      for (const one of ["ann", "bob", "carl"]) { at.score(one); await at.device(one, iphone(one.length + one.charCodeAt(0))); }
      let works = false;
      const asked = outside(() => (works ? new Response(null, { status: 200 }) : json(403, { reason: "InvalidProviderToken" })));
      await at.send({ players: ["ann", "bob", "carl"], awaited: true, ends: NOW + 3 * HOUR });
      await at.app.alarm();
      expect(asked).toHaveLength(1);
      expect(await wrongOf(id!)).toBe("InvalidProviderToken");
      expect(at.waits()).toHaveLength(3);
      expect(logged.filter((line) => line.includes("push_key_refused"))).toHaveLength(1);
      vi.setSystemTime(NOW + HOUR + 1000);
      await at.app.alarm();
      expect(asked).toHaveLength(2);
      expect(logged.filter((line) => line.includes("push_key_refused"))).toHaveLength(1);
      works = true;
      vi.setSystemTime(NOW + 2 * HOUR + 5000);
      await at.app.alarm();
      expect(asked).toHaveLength(5);
      expect(await wrongOf(id!)).toBeNull();
      expect(at.waits()).toEqual([]);
    }));

  it("waits when the database does not take a new token", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      at.score("ann"), await at.device("ann", iphone(1));
      const asked = outside(() => new Response(null, { status: 200 }));
      await env.DB.prepare("CREATE TRIGGER no_token BEFORE UPDATE ON outside_key BEGIN SELECT RAISE(ABORT, 'full'); END").run();
      try {
        await at.send({ awaited: true });
        await at.app.alarm();
      } finally {
        await env.DB.prepare("DROP TRIGGER no_token").run();
      }
      expect(asked).toHaveLength(0);
      expect(at.waits()).toMatchObject([{ due: NOW + MINUTE, tries: 1 }]);
      vi.setSystemTime(NOW + MINUTE);
      await at.app.alarm();
      expect([asked.length, at.waits().length, await wrongOf(id!)]).toEqual([1, 0, null]);
    }));

  it("waits 20 minutes when it had too many tokens, and blames nobody", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      at.score("ann"), await at.device("ann", iphone(1));
      outside(() => json(429, { reason: "TooManyProviderTokenUpdates" }));
      await at.send({ awaited: true });
      await at.app.alarm();
      expect(await wrongOf(id!)).toBeNull();
      expect(at.waits()).toMatchObject([{ due: NOW + 20 * MINUTE }]);
      expect(logged.join()).not.toContain("push_key_refused");
    }));
});

describe("a key of Apple", () => {
  it("that has to wait holds back news, and nobody misses it", () =>
    withPush(async (at) => {
      await keysFor(at, "apns");
      for (let i = 0; i < 50; i++) { at.score(`p${i}`); await at.device(`p${i}`, iphone(i)); await at.choose(`p${i}`, { news: true }); }
      const asked = outside((_, n) => (n === 1 ? json(429, { reason: "TooManyProviderTokenUpdates" }) : new Response(null, { status: 200 })));
      await at.news({});
      await at.app.alarm();
      next();
      await at.app.alarm();
      expect(asked).toHaveLength(1);
      expect(at.app.listNews().news[0]).toMatchObject({ sent: 0, failed: 0 });
      expect(pushDue(at.store, Date.now())).toBeGreaterThanOrEqual(NOW + 20 * MINUTE);
      vi.setSystemTime(NOW + 20 * MINUTE + 5000);
      while ((pushDue(at.store, Date.now()) ?? Infinity) <= Date.now()) { await at.app.alarm(); next(); }
      expect(new Set(asked.slice(1).map(({ url }) => url)).size).toBe(50);
      expect(asked).toHaveLength(51);
      expect(at.app.listNews().news[0]).toMatchObject({ sent: 50, failed: 0 });
    }));

  it("is fine again after a test that works, and what waited goes out", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      at.score("ann"), await at.device("ann", iphone(1));
      let works = false;
      const asked = outside(() => (works ? new Response(null, { status: 200 }) : json(403, { reason: "InvalidProviderToken" })));
      await at.send({ awaited: true });
      await at.app.alarm();
      expect(await wrongOf(id!)).toBe("InvalidProviderToken");
      expect(at.waits()).toMatchObject([{ due: NOW + HOUR }]);
      works = true;
      vi.setSystemTime(NOW + MINUTE);
      expect(await at.app.testPush("ann", undefined, LOTS)).toMatchObject({ results: [{ reason: "sent" }] });
      expect(await wrongOf(id!)).toBeNull();
      expect(at.waits()).toMatchObject([{ due: NOW + MINUTE }]);
      await at.app.alarm();
      expect([asked.length, at.waits().length]).toEqual([3, 0]);
    }));
});

it("names a maker of browsers in an alert, and never an address that a player can make up", () =>
  withPush(async (at) => {
    const [made, real] = ["your-copy-was-hacked.notify.windows.com", "wns2-by3p.notify.windows.com"];
    for (const [i, host] of [made, made, real, real].entries()) { at.score(`p${i}`); await at.device(`p${i}`, browserAt(`a${i}`, host)); await at.device(`p${i}`, browserAt(`b${i}`, host)); }
    outside(({ url }) => { if (url.includes(made)) throw new Error("No such server"); return new Response(null, { status: 503 }); });
    await at.send({ players: ["p0", "p1", "p2", "p3"], awaited: true });
    for (let i = 0; i < 8; i++) { const due = pushDue(at.store, Date.now()); if (due === null) break; vi.setSystemTime(Math.max(due, Date.now())); await at.app.alarm(); next(); }
    const down = logged.filter((line) => line.includes("push_channel_down"));
    expect(down).toHaveLength(1);
    expect(down[0]).toContain("The channel is web, at Microsoft.");
    expect(logged.join()).not.toMatch(/hacked|wns2/);
  }));

describe("Firebase", () => {
  it("signs in once and gets the call as its documents say", () =>
    withPush(async (at) => {
      await keysFor(at, "fcm");
      at.score("ann"), await at.device("ann", android("ann")), await at.device("ann", android("ann2"));
      const asked = google();
      await at.send({ awaited: true, message: { title: "Your turn", text: "Bob played.", data: { game: 7 }, group: "games" } });
      await at.app.alarm();
      expect(asked.map(({ url }) => url)).toEqual(["https://oauth2.googleapis.com/token", ...Array(2).fill("https://fcm.googleapis.com/v1/projects/made-up-game/messages:send")]);
      const assertion = new URLSearchParams(asked[0]!.body.toString()).get("assertion")!.split(".") as [string, string, string];
      expect(read(assertion[1])).toMatchObject({ iss: "push@made-up-game.iam.gserviceaccount.com", scope: "https://www.googleapis.com/auth/firebase.messaging" });
      expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", googlePublic, Buffer.from(assertion[2], "base64url"), Buffer.from(assertion.slice(0, 2).join(".")))).toBe(true);
      expect(asked[1]!.headers.get("authorization")).toBe("Bearer made-up-token");
      const { message } = JSON.parse(asked[1]!.body.toString());
      expect(message).toMatchObject({
        token: expect.stringContaining("ann"), notification: { title: "Your turn", body: "Bob played." }, data: { kind: "direct", line: expect.any(String), data: '{"game":7}' },
        android: { priority: "high", ttl: `${28 * 86_400}s`, notification: { channel_id: "games", sound: "default", notification_count: 1 } },
        apns: { headers: { "apns-push-type": "alert", "apns-priority": "10" }, payload: { aps: { badge: 1, sound: "default", "thread-id": "games" } } },
      });
    }));

  it("tells apart a device that is gone, one of another project, a slow answer and a key without the right", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "fcm");
      const error = (status: number, errorCode: string, headers = {}) => json(status, { error: { status: "X", details: [{ "@type": "x", errorCode }] } }, headers);
      const answers: Record<string, () => Response> = { gone: () => error(404, "UNREGISTERED"), other: () => error(403, "SENDER_ID_MISMATCH"), slow: () => error(429, "QUOTA_EXCEEDED", { "retry-after": "90" }), apple: () => error(401, "THIRD_PARTY_AUTH_ERROR") };
      for (const one of Object.keys(answers)) { at.score(one); await at.device(one, android(one)); }
      google(({ body }) => answers[(JSON.parse(body.toString()) as { message: { token: string } }).message.token.split(":")[0]!]!());
      await at.send({ players: Object.keys(answers), awaited: true });
      await at.app.alarm();
      expect(at.store.all<{ external_id: string }>("SELECT external_id FROM receiver JOIN player ON number = player ORDER BY 1").map((row) => row.external_id)).toEqual(["apple", "slow"]);
      expect(at.waits()).toMatchObject([{ player: at.number("slow"), due: NOW + 90_000, tries: 1 }]);
      expect(await wrongOf(id!)).toBeNull();
      vi.setSystemTime(NOW + 91_000);
      google(() => json(403, { error: { status: "PERMISSION_DENIED" } }));
      await at.app.alarm();
      expect(await wrongOf(id!)).toBe("403");
    }));

  it("takes a refused sign-in for a wrong key, and a silent one for a pause", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "fcm");
      at.score("ann"), await at.device("ann", android("ann"));
      outside(() => new Response(null, { status: 503 }));
      await at.send({ awaited: true });
      await at.app.alarm();
      expect(await wrongOf(id!)).toBeNull();
      expect(at.waits()).toMatchObject([{ due: NOW + MINUTE, tries: 1 }]);
      vi.setSystemTime(NOW + 2 * MINUTE);
      const asked = outside(() => new Response(null, { status: 400 }));
      await at.app.alarm();
      expect(asked).toHaveLength(1);
      expect(await wrongOf(id!)).toBe("refused");
    }));
});

it("sends the data of one message over that of its template, and leaves no line in the inbox", () =>
  withPush(async (at) => {
    await keysFor(at, "apns", "fcm");
    at.score("ann"), await at.device("ann", iphone(1)), await at.device("ann", android("ann"));
    const asked = google((one) => (one.url.includes("apple") ? new Response(null, { status: 200 }) : json(200, { name: "x" })));
    expect(await at.send({ message: undefined, push: undefined, template: "dare", data: { code: "BCDFG" }, awaited: true })).toMatchObject({ sent: 1 });
    expect(at.store.all("SELECT 1 FROM inbox")).toEqual([]);
    await at.app.alarm();
    const body = (host: string) => JSON.parse(asked.find(({ url }) => url.includes(host))!.body.toString());
    expect(body("push.apple").data).toEqual({ page: "room", code: "BCDFG" });
    expect(JSON.parse(body("fcm.").message.data.data)).toEqual({ page: "room", code: "BCDFG" });
  }, { templates: [{ key: "dare", on: "server", to: ["push"], title: "A dare", text: "Play now.", data: { page: "room", code: "none" } }] }));

it("rings for a challenge that comes while a round waits for Apple, in the next round", () =>
  withPush(async (at) => {
    await keysFor(at, "apns");
    const names = Array.from({ length: 90 }, (_, i) => `p${i}`);
    for (const [i, name] of [...names, "ann"].entries()) { at.score(name); await at.device(name, iphone(i + 1)); }
    await at.send({ players: names, at: NOW + MINUTE });
    vi.setSystemTime(NOW + 4 * MINUTE);
    let came: Promise<unknown> | undefined;
    const asked = outside(async () => {
      came ??= at.send({ players: ["ann"], awaited: true });
      await came;
      return new Response(null, { status: 200 });
    });
    await at.app.alarm(); // The free plan: one round.
    const first = asked.length;
    next();
    await at.app.alarm();
    expect(first).toBeLessThan(90);
    expect(asked[first]!.url).toContain(token(91));
  }));

describe("what one device may cause", () => {
  it("rings nobody twice when one of two devices gets no answer", () =>
    withPush(async (at) => {
      at.score("ann"), await at.device("ann", browserAt("one")), await at.device("ann", browserAt("two"));
      const asked = outside(({ url }) => { if (url.endsWith("two")) throw new Error("no answer"); return new Response(null, { status: 201 }); });
      await at.send({ awaited: true });
      await at.app.alarm();
      expect([asked.length, at.waits().length]).toEqual([2, 0]);
      expect(pushStats(at.store, 1).days).toMatchObject([{ sent: 1, failed: 1 }]);
    }));

  it("loses at most one round when the app breaks between the plan and the answers", () =>
    withPush(async (at) => {
      at.score("ann"), await at.device("ann");
      await at.send({ awaited: true });
      const asked = outside(() => { at.app.wipe(); return new Response(null, { status: 201 }); });
      await at.app.alarm(); // Emptied while the call was on its way.
      expect(asked).toHaveLength(1);
      expect(at.store.all("SELECT 1 FROM push UNION ALL SELECT 1 FROM pushed UNION ALL SELECT 1 FROM receiver")).toEqual([]);
    }));

  it("does not come back for a player who said no, left or deleted the message meanwhile", () =>
    withPush(async (at) => {
      for (const one of ["ann", "bob", "carl"]) { at.score(one); await at.device(one); }
      outside(async ({ url }) => {
        if (url.endsWith("ann")) await at.choose("ann", { push: false });
        if (url.endsWith("bob")) await at.app.restrict("bob", true, LOTS);
        if (url.endsWith("carl")) await at.app.erase("carl", Date.now(), LOTS);
        return new Response(null, { status: 503 });
      });
      await at.send({ players: ["ann", "bob", "carl"], awaited: true });
      await at.app.alarm();
      expect(at.waits()).toEqual([]);
      // Another player with the same id and number has nothing of it.
      next();
      at.score("carl");
      expect(await at.app.readPush({ id: "carl" })).toMatchObject({ push: null, devices: [] });
    }));

  it("goes to nobody when the last key went away", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns");
      at.score("ann"), await at.device("ann", iphone(1));
      await at.send({ awaited: true });
      await env.DB.prepare("DELETE FROM outside_key WHERE id = ?").bind(id).run();
      const asked = outside();
      await at.app.alarm();
      expect([asked.length, at.waits().length, pushDue(at.store, Date.now())]).toEqual([0, 0, null]);
    }));

  it("rests while the app is closed, and sends nothing", () =>
    withPush(async (at) => {
      at.score("ann"), await at.device("ann");
      await at.send({ awaited: true });
      await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(at.id).run();
      const asked = outside();
      await at.app.alarm();
      expect(asked).toHaveLength(0);
      expect(pushDue(at.store, Date.now())).toBe(NOW + HOUR);
    }));
});

it("keeps webhooks, push and a sign-in at Google under 50 calls in one wake", () =>
  withPush(async (at) => {
    await keysFor(at, "fcm");
    expect(await at.app.saveWebhook({ url: "https://hooks.example.com/x", events: ["goal.done"] } as never, LOTS)).not.toHaveProperty("refused");
    const names = Array.from({ length: 60 }, (_, i) => `p${i}`);
    for (const [i, name] of names.entries()) { at.score(name, 1, { actions: [{ name: "tap", amount: 10 }] }); await at.device(name, i % 2 ? android(name) : browserAt(name)); }
    await at.send({ players: names, awaited: true });
    const asked = google((one) => new Response(null, { status: one.url.includes("fcm") ? 200 : 201 }));
    await at.app.alarm();
    const of = (host: string) => asked.filter(({ url }) => url.includes(host)).length;
    expect(asked.length).toBeLessThanOrEqual(50);
    expect([of("hooks.") > 0, of("mozilla") > 0, of("fcm") > 0]).toEqual([true, true, true]);
    for (let i = 0; i < 20; i++) { next(); await at.app.alarm(); }
    expect([of("hooks."), of("mozilla") + of("fcm.")]).toEqual([60, 60]);
  }, { more: { goals: [{ key: "ten", title: "Ten", steps: [{ on: "tap", count: 10 }] }] } }));

it("puts no token, address, key or text into a log or a line of the usage", () =>
  withPush(async (at) => {
    await keysFor(at, "apns", "fcm");
    at.score("ann"), await at.device("ann", iphone(1)), await at.device("ann", android("ann")), await at.device("ann", browserAt("secret-address"));
    for (const status of [400, 403, 500]) {
      outside(() => json(status, { reason: token(1), error: { status: token(1) } }));
      await at.send({ awaited: true, message: { title: "Private title", text: "Private words." } });
      await at.app.alarm();
      vi.setSystemTime(Date.now() + 2 * HOUR);
    }
    const all = logged.join("\n");
    for (const secret of [token(1), "xxxxxx", "secret-address", "Private", "ann", p8.slice(40, 80)]) expect(all).not.toContain(secret);
  }));

describe("a test push", () => {
  it("says what each device answered, also at night, 20 times an hour", () =>
    withPush(async (at) => {
      const [id] = await keysFor(at, "apns", "fcm");
      at.score("ann"), await at.device("ann", iphone(1, {})), await at.device("ann", android("ann")), await at.device("ann", browserAt("b"));
      outside(({ url }) => (url.includes("apple") ? json(403, { reason: "InvalidProviderToken" }) : url.includes("oauth2") ? new Response(null, { status: 503 }) : new Response(null, { status: 201 })));
      const { results } = (await at.app.testPush("ann", undefined, LOTS)) as { results: object[] };
      expect(results).toHaveLength(3);
      expect(results).toEqual(expect.arrayContaining([
        { id: expect.any(String), channel: "apns", status: 403, reason: "InvalidProviderToken" }, { id: expect.any(String), channel: "fcm", status: 0, reason: "silent" }, { id: expect.any(String), channel: "web", status: 201, reason: "sent" },
      ]));
      expect(await wrongOf(id!)).toBe("InvalidProviderToken");
      expect(at.store.all("SELECT sent, awaited FROM told")).toEqual([{ sent: 0, awaited: 0 }]);
      expect(await at.app.testPush("nobody", undefined, LOTS)).toEqual({ refused: "no_player" });
      for (let i = 1; i < 20; i++) await at.app.testPush("ann", "x".repeat(32), LOTS);
      expect(await at.app.testPush("ann", undefined, LOTS)).toMatchObject({ refused: "slow_down", retry_after: 3540 });
    }, { push: { quiet: { from: "00:00", to: "23:59" } } }));
});
