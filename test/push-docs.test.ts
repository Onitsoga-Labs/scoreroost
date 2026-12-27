import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { KOTLIN, SWIFT } from "../site/push";
import { guide } from "../worker/guide";
import { TRIGGER, TRIGGERS, needsNews } from "../worker/messages";
import { ALL_CALLS } from "../worker/reference";
import { addOutsideKey } from "../worker/outside-keys";
import { Person, SITE, liveApp, studioOf, worker } from "./agent";
import { accountFile } from "./google";
import { browserAt, outside } from "./push-tools";

/* The page about push. Its code for a web game and a server runs here as it stands. Kotlin and Swift can't, so their calls and fields are held against the API. Apple, Google and the browsers are a stand-in. */

const files = build();
const page = files["docs/push.md"]!;
const blocks = (caption: string, of = page) => of.split(`${caption}:\n\n`).slice(1).map((text) => text.replace(/^ *```\w+\n/, "").split(/\n *```/)[0]!);
const PROJECT = "made-up-game"; // As in the made-up file of test/google.ts.
const ann = new Person("ann@push-docs.test");
let made: Awaited<ReturnType<typeof liveApp>>;
let asked: ReturnType<typeof outside>;

const ask = async (method: string, path: string, bearer: string, body?: unknown) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
/** A guest of the game, who may have any device. */
const guest = async () => ((await (await worker(`${SITE}/v1/public/${made.key}/players`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json()) as { secret: string }).secret;

beforeAll(async () => {
  await ann.signIn();
  const owner = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(ann.email).first<string>("id"))!);
  made = await liveApp(owner, { name: "Push docs", origins: ["https://game.example"] });
  expect(await addOutsideKey(env.DB, owner, { kind: "fcm", file: await accountFile() })).toHaveProperty("id");
  const goals = [{ key: "first-win", title: "First win", steps: [{ on: "win", count: 1 }] }];
  const [setup] = blocks("In the body of POST /v1/setup");
  expect((await ask("POST", "/setup", made.secret, { goals, ...JSON.parse(setup!) })).body).toMatchObject({ saved: true });
});
afterEach(() => void vi.restoreAllMocks());

describe("the page about push", () => {
  it("says first that Steam has none, and that nobody tried a real one", () => {
    const [, start] = page.split(/^# .*$/m) as [string, string];
    const before = start.split("\n## ")[0]!;
    expect(before.trim()).toMatch(/^\*\*Steam has no push\.\*\*/);
    expect(before).toContain("No real push was ever sent with this");
    for (const code of ["GameActivity.kt, in Kotlin", "iPhone and iPad, in Swift", "Your privacy notice", "AndroidManifest.xml"]) expect(blocks(code), code).toHaveLength(1);
    expect(files["docs/privacy.md"]).toContain("/docs/push");
  });

  it("names each text that needs the yes to news, and says where a friend's name shows", () => {
    const line = (text: string, start: string) => text.split("\n").find((one) => one.includes(start))!;
    const says = guide("push", SITE);
    for (const text of [line(page, "News rings once"), line(says, "Also news and offers?")])
      for (const on of TRIGGERS) {
        const { of } = TRIGGER[on];
        const words = of instanceof Array ? of.filter((word) => needsNews(on, word)) : needsNews(on) ? [on] : [];
        for (const word of words) expect(text, on).toContain(`\`${word}\``);
      }
    for (const text of [page, says]) expect(text).toContain("A push in a browser is encrypted and shows the name, also on a locked screen.");
    expect(says).toContain("News rings also while the game is open.");
  });

  it("tells who restores a lost app that a no to push is lost", () => {
    const [restore] = Object.values(import.meta.glob<string>("../docs/RESTORE.md", { query: "?raw", import: "default", eager: true }));
    expect(restore!.split("**When the app was empty before the first try,**")[1]!.split("things stay wrong")[0]).toContain("A no to push, to news or to single texts from after the copy is lost");
  });

  it("names every text that the app sends by itself, and each word of its `of`", () => {
    const says = guide("messages", SITE);
    for (const on of TRIGGERS) {
      expect(says, on).toMatch(new RegExp(`^\\| \`${on.replace(".", "\\.")}\` \\| \\S`, "m"));
      const { of } = TRIGGER[on];
      if (of instanceof Array) expect(files["docs/messages.md"], on).toContain(`\`${on}\`: ${of.map((word) => `\`${word}\``).join(", ")}`);
    }
  });

  it("asks, sends the browser and stops it in a web game", async () => {
    const web = browserAt("docs");
    const registration = { pushManager: { subscribe: async () => ({ toJSON: () => ({ endpoint: web.address, keys: web.keys }) }) } };
    const Notification = { permission: "granted", requestPermission: async () => "granted" };
    let disk: unknown;
    const given = {
      fetch: (url: string, init?: RequestInit) => worker(url.replace("PUBLIC_KEY", made.key), { ...init, headers: { Origin: "https://game.example", ...(init?.headers as object) } }),
      window: { PushManager: class {}, Notification }, Notification,
      navigator: { language: "en", serviceWorker: { register: async () => {}, ready: Promise.resolve(registration) } },
      disk: { read: () => disk, write: (value: unknown) => void (disk = structuredClone(value)) },
    };
    const base = `async function load() { return disk.read(); }\nasync function save(value) { disk.write(value); }\n${blocks("Your game", files["docs/no-server.md"])[1]}\n${blocks("Your game")[0]}`;
    const run = new Function(...Object.keys(given), `return (async () => {\n${base}\nawait join();\nreturn [await turnPushOn("en", true), await myPush(), await choosePush({ push: false })];\n})();`);
    const [on, is, off] = await run(...Object.values(given));
    expect(on).toBe(true);
    expect(is).toMatchObject({ push: true, news: true, devices: [{ channel: "web" }] });
    expect(off).toMatchObject({ push: false, news: false, devices: [] });
  });

  it("keeps a device, rings it and tests it on a server", async () => {
    asked = outside(({ url }) => (url.includes("oauth2") ? Response.json({ access_token: "made-up", expires_in: 3599, token_type: "Bearer" }) : Response.json({ name: "x" })));
    await ask("POST", "/events", made.secret, { player: "u_1001", occurred_at: new Date().toISOString(), actions: [{ name: "win" }] });
    const [server, ring, test] = blocks("Your server, in JavaScript") as [string, string, string];
    const run = (code: string, give: string) => new Function("fetch", "process", "user", `return (async () => {\n${code}\nreturn ${give};\n})();`)(worker, { env: { SCOREROOST_KEY: made.secret } }, { id: "u_1001" });
    const device = { yes: true, channel: "fcm", app: PROJECT, address: "made-up-docs-phone-token", language: "en", zone: "UTC" };
    const { id } = await run(server, `await addDevice(${JSON.stringify(device)})`);
    expect(await run(ring, "sent")).toMatchObject({ sent: 1 });
    expect(await run(test, "test")).toEqual({ results: [{ id, channel: "fcm", status: 200, reason: "sent" }] });
    expect(asked.length).toBeGreaterThan(0);
  });

  it.each([
    ["Kotlin", KOTLIN, /\.put\("(\w+)", ([^)\n]+(?:\(\)\.\w+(?:\(\))?)?)\)/g],
    ["Swift", SWIFT, /"(\w+)": ([^\n\]]+?),?(?=[\n\]])/g],
  ])("sends fields and calls in %s that the API takes", async (language, code, field) => {
    const known = ALL_CALLS.map(({ method, path }) => `${method} ${path}`);
    const paths = [...new Set([...code.matchAll(/put\("(\/[^"]+)"/g)].map(([, path]) => path!))];
    expect(paths.sort()).toEqual(["/push", "/push/devices"]);
    // At a start it asks what the player chose, and sends the device only while that is a yes.
    expect(known).toContain("GET /v1/public/:key/push");
    const keep = code.slice(code.indexOf(language === "Kotlin" ? "fun keepPush" : "func keepPush"));
    expect(keep.slice(0, 500)).toMatch(language === "Kotlin" ? /call\("GET", "\/push"\)[\s\S]+optBoolean\("push", false\)\) sendDevice\(\) else/ : /call\("GET", "\/push"\)[\s\S]+\["push"\] as\? Bool == true/);
    expect(code).toMatch(language === "Kotlin" ? /getBoolean\("on", false\)\) thread \{ keepPush\(\) \}/ : /bool\(forKey: "push"\) \{ Task \{ await Push\.keepPush\(\) \} \}/);
    // A no that could not be sent waits, goes out before anything else at the next start, and ends with a new yes.
    expect(code).toMatch(language === "Kotlin" ? /fun playerSaidNo[^}]+"noWaits", true/ : /func playerSaidNo[^}]+set\(true, forKey: "noWaits"\)/);
    expect(code).toMatch(language === "Kotlin" ? /if \(put\("\/push", JSONObject\(\)\.put\("push", false\)\)\) [^\n]+"noWaits", false/ : /if await put\("\/push", \["push": false\]\) \{[^\n]+set\(false, forKey: "noWaits"\)/);
    expect(code).toMatch(language === "Kotlin" ? /"noWaits", false\)\) thread \{ sendNo\(\) \}\s+else if/ : /"noWaits"\) \{ Task \{ await Push\.sendNo\(\) \} \}\s+else if/);
    expect(code).toMatch(language === "Kotlin" ? /fun turnOn\(\) \{\s+[^\n]+"noWaits", false/ : /func playerSaidYes[\s\S]+?set\(false, forKey: "noWaits"\)\s+UIApplication/);
    for (const path of paths) expect(known).toContain(`PUT /v1/public/:key${path}`);
    expect(code).toContain("/v1/public/PUBLIC_KEY");

    const named = [...code.matchAll(field)].map(([, name]) => name!);
    const made_up: Record<string, unknown> = { yes: true, channel: language === "Kotlin" ? "fcm" : "apns", app: PROJECT, address: "made-up-app-phone-token", sandbox: false, language: "en-US", zone: "America/New_York" };
    const device = Object.fromEntries(named.filter((name) => name in made_up).map((name) => [name, made_up[name]]));
    expect(Object.keys(device)).toEqual(Object.keys(made_up).filter((name) => name !== "sandbox" || language === "Swift"));
    expect(new Set(named.filter((name) => !(name in made_up)))).toEqual(new Set(["push", "news"]));
    expect(code).toContain(language === "Kotlin" ? '.put("channel", "fcm")' : '"channel": "apns"');
    const at = `/public/${made.key}/push`;
    const secret = await guest();
    // The made-up studio has a key of Firebase only, so Apple's fields go in with that channel.
    const sent = await ask("PUT", `${at}/devices`, secret, { ...device, channel: "fcm" });
    expect(sent.body.message).toBeUndefined();
    expect(sent).toMatchObject({ status: 200, body: { id: expect.any(String) } });
    expect((await ask("PUT", at, secret, { news: true })).body).toMatchObject({ push: true, news: true, language: "en-US" });
    expect((await ask("PUT", at, secret, { push: false })).body).toMatchObject({ push: false, devices: [] });
    // Nothing goes out before the yes: the phone's own question and the address stand behind it.
    expect(code.indexOf(language === "Kotlin" ? "fun playerSaidYes" : "func playerSaidYes")).toBeGreaterThan(0);
    for (const [open, close] of ["{}", "()", "[]"]) expect(code.split(open!).length, open).toBe(code.split(close!).length);
  });
});
