import { env } from "cloudflare:workers";
import { generateKeyPairSync, sign } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { make, newKey } from "../scripts/license";
import { scanSecrets } from "../scripts/secret-scan";
import { terms } from "../site/license";
import { DAY, dateOf } from "../worker/app-object/day";
import { type Actor, createApp } from "../worker/apps";
import type { OpsLicense } from "../worker/contract";
import { runJob } from "../worker/jobs";
import { RENEW_DAYS } from "../worker/license-words";
import { hidesName, nameUntil, readLicense, showsName } from "../worker/license";
import { LICENSE_KEYS } from "../worker/license-keys";
import { MARK } from "../worker/mark";
import { addPublicKey, sealCard, sealPlayer } from "../worker/public-keys";
import { report } from "../worker/report";
import { settings } from "../worker/settings";
import { SITE, Person, forgetKeys, madeStudio, secretFor, worker } from "./agent";
import type { Sold } from "./node";

/* The license of a copy: worker/license.ts. The keys here are made for each run, because the list that ships is empty. */

let answer: unknown;
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: () => ({ data: answer, reload: () => {} }) }));

const pair = newKey("t1");
const PUBLIC = /"([\w-]{43})",$/.exec(pair.line)![1]!;
const KEYS = { t1: PUBLIC };
const day = (days: number) => dateOf(Date.now() + days * DAY);
const order = { order: "A-1001", studio: "Night Owl", from: day(-10), until: day(300) };
/** Signs anything, also what `make` refuses. */
const signed = (said: unknown, id = "t1", pem = pair.pem) => {
  const text = `srl1.${id}.${Buffer.from(typeof said === "string" ? said : JSON.stringify(said)).toString("base64url")}`;
  return `${text}.${sign(null, Buffer.from(text), pem).toString("base64url")}`;
};
const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
const saved = () => env.DB.prepare("SELECT value FROM ops_setting WHERE name = 'license'").first<string>("value");
const put = (text: string) => run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('license', ?)", text);
const shipped = structuredClone(LICENSE_KEYS);

beforeEach(async () => {
  Object.assign(LICENSE_KEYS, KEYS);
  await run("DELETE FROM ops_setting WHERE name = 'license'");
  await run("DELETE FROM ops_audit");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reading a license", () => {
  const read = async (text: string | null, now = Date.now(), keys: Record<string, string> = KEYS) => (await readLicense(text, keys, now)).state;

  it("ships without a key", () => {
    expect(shipped).toEqual({});
  });

  it("says each state, by the days of UTC", async () => {
    const text = signed({ ...order, from: "2027-03-01", until: "2028-02-29" });
    const at = (time: string) => read(text, Date.parse(time));
    expect(await read(null)).toBe("none");
    expect(await read("")).toBe("none");
    expect(await at("2027-02-28T23:59:59.999Z")).toBe("starts");
    expect(await at("2027-03-01T00:00:00Z")).toBe("valid");
    expect(await at("2028-01-30T23:59:59.999Z")).toBe("valid");
    expect(await at("2028-01-31T00:00:00Z")).toBe("ending"); // 30 days are left.
    expect(await at("2028-02-29T23:59:59.999Z")).toBe("ending"); // The last day counts to its end.
    expect(await at("2028-03-01T00:00:00Z")).toBe("ended");
  });

  it("keeps our name away from the first day until 30 days after the end", () => {
    const one = { ...order, from: "2027-03-01", until: "2028-02-29" };
    const hides = (time: string) => hidesName(one, Date.parse(time));
    expect(["2027-02-28T23:59:59Z", "2027-03-01T00:00:00Z", "2028-03-30T23:59:59Z", "2028-03-31T00:00:00Z"].map(hides)).toEqual([false, true, true, false]);
    expect(nameUntil(one)).toBe("2028-03-30");
  });

  it("refuses what somebody changed, another signer, and every other text, and never throws", async () => {
    const good = signed(order);
    const [head, id, said, signature] = good.split(".") as [string, string, string, string];
    const longer = Buffer.from(JSON.stringify({ ...order, until: day(9000) })).toString("base64url");
    const stranger = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;
    const wrong = [
      `${head}.${id}.${longer}.${signature}`,
      `${head}.${id}.${said}.${"A".repeat(86)}`,
      `${head}.${id}.${said}`,
      `srl2.${id}.${said}.${signature}`,
      `${good}.x`,
      ` ${good}`,
      good.slice(0, -1),
      "x".repeat(100_000),
      signed(order, "t1", stranger),
      // Signed by us, and still not a license.
      ...["no json", "null", "[]"].map((text) => signed(text)),
      ...[{ from: "2027-02-30" }, { until: day(-20) }, { order: "" }, { studio: "ann@example.com" }, { studio: "Night\nOwl" }, { studio: undefined }].map((more) => signed({ ...order, ...more })),
    ];
    for (const text of wrong) expect(await read(text), text.slice(0, 80)).toBe("wrong");
    expect(await read(signed(order, "t9"))).toBe("unknown_key");
    for (const name of ["__proto__", "constructor"]) expect(await read(signed(order, name)), name).toBe("unknown_key");
    expect(await read(good, Date.now(), {})).toBe("unknown_key");
    for (const broken of ["", "short", "A".repeat(43)]) expect(await read(good, Date.now(), { t1: broken }), broken).toBe("wrong");
    // The key id is signed too.
    expect(await read(good.replace(".t1.", ".t2."), Date.now(), { ...KEYS, t2: PUBLIC })).toBe("wrong");
  });

  it("leaves out a field that a later version adds", async () => {
    expect(await readLicense(signed({ ...order, seats: 5 }), KEYS, Date.now())).toEqual({ state: "valid", license: order });
  });

  it("checks one signature for many pages", async () => {
    const text = signed({ ...order, order: "once" });
    const verify = vi.spyOn(crypto.subtle, "verify");
    for (let i = 0; i < 5; i++) expect(await showsName(text)).toBe(false);
    expect(verify).toHaveBeenCalledTimes(1);
    // The days count each time, also for a text that was checked before.
    expect(await showsName(text, Date.now() + 400 * DAY)).toBe(true);
    expect(await showsName(null)).toBe(true);
  });
});

describe("the script of the seller", () => {
  it("makes a license that the Worker reads", async () => {
    expect(await readLicense(await make(order, "t1", pair.pem, KEYS), KEYS, Date.now())).toEqual({ state: "valid", license: order });
    expect(pair.pem).toContain("BEGIN PRIVATE KEY"); // secret-scan:allow
    expect(pair.line).not.toContain(pair.pem.split("\n")[1]!);
  });

  it("refuses a wrong order, and never says the private key", async () => {
    const other = newKey("t1").pem;
    const secret = pair.pem.split("\n")[1]!;
    const tries: [object, string, string, Record<string, string>, RegExp][] = [
      [{ ...order, from: "soon" }, "t1", pair.pem, KEYS, /^from: /],
      [{ ...order, from: day(5), until: day(4) }, "t1", pair.pem, KEYS, /^until: A license cannot end before/],
      [{ ...order, until: day(-1) }, "t1", pair.pem, KEYS, /^until: This day is over/],
      [{ ...order, studio: "ann@example.com" }, "t1", pair.pem, KEYS, /^studio: /],
      [{}, "t1", pair.pem, KEYS, /order: /],
      [{ ...order, from: "2097-01-01", until: "2098-01-03" }, "t1", pair.pem, KEYS, /^until: A license is for one year at most/],
      [{ ...order, until: "9999-12-31" }, "t1", pair.pem, KEYS, /^until: A license is for one year at most/],
      [order, "t2", pair.pem, KEYS, /no public key/],
      [order, "t1", pair.pem, {}, /no public key/],
      [order, "t1", other, KEYS, /does not fit/],
      [order, "t1", `${secret}`, KEYS, /holds no private key/],
      [order, "t1", "", KEYS, /holds no private key/],
    ];
    for (const [asked, id, pem, keys, why] of tries) {
      const error = await make(asked as Record<string, unknown>, id, pem, keys).then(() => null, (error: Error) => error);
      expect(error?.message, String(why)).toMatch(why);
      expect(`${error!.message} ${error!.stack}`).not.toContain(secret);
    }
    expect(() => newKey("a b")).toThrow("Use 1 to 32");
    expect(await make({ ...order, from: "2097-01-01", until: "2098-01-02" }, "t1", pair.pem, KEYS)).toMatch(/^srl1/); // 366 days.
  });

  it("keeps the private key off the screen and out of the repo, on the command line too", async () => {
    const { key, mode, said } = await (await fetch(`${inject("loader")}seller`)).json<Sold>();
    expect(key).toHaveLength(64);
    expect(mode).toBe(0o600);
    for (const [name, { out }] of Object.entries(said)) expect(out.includes(key), name).toBe(false);
    expect(said["new key"]).toMatchObject({ code: 0, out: expect.stringMatching(/^  "r1": "[\w-]{43}",\n$/) });
    expect(said["same file"]).toEqual({ code: 1, out: "This file is there already. Choose another name.\n" });
    for (const name of ["two dots", "link"]) expect(said[name], name).toEqual({ code: 1, out: "Choose a file outside this repo.\n" });
    for (const name of ["key as argument", "line as argument", "key as option"]) expect(said[name], name).toMatchObject({ code: 1, out: expect.stringMatching(/^Use: new-key/) });
    expect(said["key as file"]).toEqual({ code: 1, out: "The file cannot be used: ENOENT\n" });
  });

  it("is what the secret scan finds when it lands in the repo", async () => {
    expect(scanSecrets("a.md", signed(order))).toEqual(["a.md:1  ScoreRoost license of a customer"]);
    expect(scanSecrets("a.pem", pair.pem)).toEqual(["a.pem:1  private key"]);
  });
});

/* ---- The desk ---- */

const owner = new Person(env.OPS_ROOT_EMAIL, false);
const ann = new Person("ann-of-licenses@scoreroost.test");
const call = async (who: Person, method: string, path: string, body?: unknown) => {
  const res = await who.open(`/api${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as any };
};

const actor: Actor = { user: "owner of licenses", workspace: "licenses", role: "owner" };
let secret: string;
let app: NonNullable<Awaited<ReturnType<typeof createApp>>>;
let open: string;
const ask = async (path: string, init: RequestInit = {}) => {
  const res = await worker(`${SITE}${path}`, init);
  return { status: res.status, text: await res.text() };
};
const v1 = async (path: string, body?: object, id = "x") => {
  const { status, text } = await ask(`/v1${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${secret}`, ...(body && { "Idempotency-Key": id }) }, body: body && JSON.stringify(body) });
  expect(status, text).toBe(200);
  return JSON.parse(text) as any;
};

beforeAll(async () => {
  await Promise.all([owner.signIn(), ann.signIn()]);
  await madeStudio(actor.workspace, actor.user);
  app = (await createApp(env.DB, actor, "Sky Hopper"))!;
  secret = await secretFor(actor, app);
  open = ((await addPublicKey(env.DB, actor, app, { name: "website", origins: ["https://game.example"] })) as { key: string }).key;
  await v1("/boards", { boards: [{ key: "best", title: "Best", mode: "best", public: true, page: true }] });
  await v1("/events", { player: "p-1", occurred_at: new Date().toISOString(), scores: [{ board: "best", score: 5 }] }, "first");
});

describe("the desk", () => {
  const save = (key: string, sure?: boolean) => call(owner, "PUT", "/ops/license", { key, sure });
  const audited = async () => (await env.DB.prepare("SELECT what, target, detail FROM ops_audit ORDER BY id").all()).results;

  it("is closed to everybody else", async () => {
    await put(signed(order));
    for (const [method, body] of [["GET"], ["PUT", { key: signed({ ...order, order: "theirs" }) }], ["DELETE"]] as const) {
      const said = await call(ann, method, "/ops/license", body);
      expect([said.status, said.body]).toEqual([404, { error: "not_found" }]);
    }
    expect(await saved()).toBe(signed(order));
  });

  it("saves a key, shows whose it is and until when, and takes it away", async () => {
    expect((await call(owner, "GET", "/ops/license")).body).toEqual({ state: "none", license: null, hides_name: false, name_until: null, many_players: null });
    const key = signed(order);
    const shows = { state: "valid", license: order, hides_name: true, name_until: day(330), many_players: null };
    expect((await save(`  ${key.slice(0, 40)}\n${key.slice(40)}\n`)).body).toEqual(shows); // As a mail breaks it.
    expect(await saved()).toBe(key);
    expect((await save(key)).status).toBe(200);
    expect((await call(owner, "GET", "/ops/license")).body).toEqual(shows);
    expect((await call(owner, "DELETE", "/ops/license")).body.state).toBe("none");
    expect((await call(owner, "DELETE", "/ops/license")).body.state).toBe("none");
    expect(await saved()).toBeNull();
    // The same key again and nothing to remove leave no line.
    expect(await audited()).toEqual([
      { what: "license.save", target: "A-1001", detail: `license none to until ${day(300)}` },
      { what: "license.remove", target: "A-1001", detail: `license until ${day(300)} to none` },
    ]);
  });

  it("says how many played when they are many, to nobody but its owner", async () => {
    const outside = vi.spyOn(globalThis, "fetch");
    const now = new Date();
    const month = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 10);
    const played = (day: string, players: number, id = app.id) =>
      run("INSERT INTO usage_day (app, day, events, requests, players, month_players, refused_json, rows_written, storage) VALUES (?1, ?2, 0, 0, 0, ?3, '{}', 0, 0) ON CONFLICT DO UPDATE SET month_players = ?3", id, day, players);
    const many = async () => {
      const [license, overview] = await Promise.all(["/ops/license", "/ops/overview"].map(async (path) => (await call(owner, "GET", path)).body.many_players));
      expect(overview).toBe(license);
      return license;
    };
    const test = (await env.DB.prepare("SELECT id FROM app WHERE test_of = ?").bind(app.id).first<string>("id")) ?? "";
    try {
      await played(month(2), 90_000); // Too long ago.
      await played(test, 90_000, test); // Nobody real.
      await played(month(1), 9_999);
      expect(await many()).toBeNull();
      await played(`${month(1).slice(0, 8)}02`, 1); // The days of one month count together, and two months do not.
      expect(await many()).toBe(10_000);
      await played(month(0), 25_000);
      expect(await many()).toBe(25_000);
      await save(signed(order));
      expect(await many()).toBeNull();
      expect(outside).not.toHaveBeenCalled();
    } finally {
      await run("DELETE FROM usage_day");
    }
  });

  it("never puts a wrong key in the place of a good one, and never says it back", async () => {
    const good = signed(order);
    await save(good);
    for (const [key, status, why] of [["hello-there", 422, "license_wrong"], [`${good.slice(0, -4)}AAAA`, 422, "license_wrong"], [signed(order, "t9"), 422, "license_unknown_key"], ["", 400, "bad_request"], ["y".repeat(3001), 400, "bad_request"], ["z".repeat(9000), 413, "too_large"]] as const) {
      const said = await save(key, true);
      expect([said.status, said.body.error], key.slice(0, 20)).toEqual([status, why]);
      if (key) expect(said.text).not.toContain(key.slice(0, 11));
      expect(said.text).not.toContain("saved one"); // On a first key there is none.
    }
    expect(await saved()).toBe(good);
    expect(await audited()).toHaveLength(1);
  });

  it("asks before a key that takes something away", async () => {
    await save(signed(order));
    const shorter = signed({ ...order, until: day(200) });
    const later = signed({ ...order, from: day(100), until: day(465) });
    for (const [key, why] of [[shorter, "license_ends_earlier"], [later, "license_starts_later"]] as const) {
      const said = await save(key);
      expect([said.status, said.body.error]).toEqual([409, why]);
      expect(await saved()).toBe(signed(order));
    }
    expect((await save(shorter, true)).body.license.until).toBe(day(200));
    // A renewal that starts now and ends later needs no question.
    expect((await save(signed({ ...order, until: day(365) }))).status).toBe(200);
    // Nothing is taken away from a copy whose saved text is worth nothing.
    await put("broken");
    expect((await save(later)).body.state).toBe("starts");
    expect((await audited()).at(-1)).toMatchObject({ detail: `license a key that does not work to until ${day(465)}` });
  });

  it("keeps the key out of every other answer, the logs and the copy of a studio. The backup has it", async () => {
    const key = signed({ ...order, order: "HIDDEN" });
    await save(key);
    expect(Object.keys(await settings(env.DB))).not.toContain("license");
    const studio = (await call(ann, "GET", "/apps")).body.workspaces[0].id as string;
    const exported = await ann.open(`/api/studios/${studio}/export`);
    const answers = [
      ...(await Promise.all(["/ops/settings", "/ops/overview", "/ops/license", "/ops/audit", "/ops/errors", "/ops/ending"].map((path) => call(owner, "GET", path)))).map(({ text }) => text),
      (await call(owner, "PATCH", "/ops/settings", { alerts: "off" })).text,
      (await call(ann, "GET", "/account")).text,
      await exported.text(),
      (await ask("/api/door")).text,
      (await ask("/health")).text,
    ];
    await run("DELETE FROM ops_setting WHERE name = 'alerts'");
    expect(exported.status).toBe(200);
    for (const text of answers) expect(text).not.toContain("srl1");

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    report({ event: "request_failed", name: "Error", message: `bad ${key}` });
    await vi.waitFor(async () => expect((await env.DB.prepare("SELECT message FROM ops_error WHERE place = 'request_failed'").first<{ message: string }>())?.message).toBe("bad [key]"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("bad [key]"));
    expect(JSON.stringify(log.mock.calls)).not.toContain("srl1");
    await run("DELETE FROM ops_error");

    expect(await runJob(env, "backup", Date.now())).toBe(true);
    const files = await Promise.all((await env.BACKUPS.list()).objects.map(async ({ key: name }) => [name, await (await env.BACKUPS.get(name))!.text()] as const));
    const holds = files.filter(([, text]) => text.includes(key)).map(([name]) => name);
    expect(holds).toHaveLength(1);
    expect(holds[0]).not.toMatch(/^apps\//);
  });

  it("says each state in plain words", async () => {
    const { License } = await Object.values(import.meta.glob<Record<string, () => unknown>>("../src/ops/license.tsx"))[0]!();
    const words = (it: Partial<OpsLicense>) => {
      answer = { license: null, hides_name: false, name_until: null, many_players: null, ...it };
      return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(License as never)));
    };
    const license = { ...order };
    expect(words({ state: "none" })).toContain("This copy has no license key. If your studio earned less than");
    expect(words({ state: "none" })).toContain("/docs/license#buy");
    expect(words({ state: "none" })).not.toContain("Remove the license");
    expect(words({ state: "none" })).not.toContain("Your games are growing");
    for (const text of ["12,000 players", "earned $100,000 or more in the last 12 months", "Nothing stops or slows down", "/docs/license#buy", "This copy didn&#x27;t tell us"]) expect(words({ state: "none", many_players: 12_000 })).toContain(text);
    const runs = words({ state: "valid", license, hides_name: true, name_until: day(330) });
    for (const text of ["Night Owl", "A-1001", order.until, "Players do not see our name.", "Remove the license"]) expect(runs).toContain(text);
    expect(words({ state: "starts", license: { ...license, from: day(3) } })).toContain(`starts ${day(3)}`);
    expect(words({ state: "ending", license: { ...license, until: day(4) }, hides_name: true, name_until: day(34) })).toContain("ends in 4 days");
    expect(words({ state: "ending", license: { ...license, until: day(1) }, hides_name: true, name_until: day(31) })).toContain("ends tomorrow");
    expect(words({ state: "ending", license: { ...license, until: day(0) }, hides_name: true, name_until: day(30) })).toContain("ends today");
    expect(words({ state: "ended", license, hides_name: true, name_until: "2027-01-05" })).toContain("nothing stopped. Our name stays away until 2027-01-05.");
    expect(words({ state: "ended", license })).toContain("Players see our name again.");
    expect(words({ state: "wrong" })).toContain("does not work");
    expect(words({ state: "unknown_key" })).toContain("does not know who signed");
  });
});

/* ---- What a player sees ---- */

describe("our name", () => {
  const card = (made = Date.now(), id = app.id) => `/card/${sealCard([id, made, "Best", "all", null, 1, 2, 5, "Calm Wren 12", "nobody", { as: "number", decimals: 0, unit: null }])}`;
  /** Every page that a player can meet, also those that say no. */
  const pages = () => [
    `/embed/${open}/best`,
    `/embed/${open}/best?teams=1`,
    `/embed/${open}/none`,
    `/embed/${open}/best?rows=0`,
    `/embed/${open}/+me`,
    `/embed/${open}/+me?sample=1`,
    `/embed/${open}/+me?show=x`,
    `/embed/sr_pk_${"A".repeat(32)}/best`,
    "/embed/nothing/best",
    "/embed/nothing/+me",
    `/b/${app.id}/best`,
    `/b/${app.id}/none`,
    "/b/AAAAAAAAAAAAAAAA/best",
    card(),
    card(Date.now() - 400 * DAY),
    card(Date.now(), "AAAAAAAAAAAAAAAA"),
    "/card/nothing",
  ];
  const OURS = /scoreroost|mark\.svg/i;

  it("shows without a license, and with one that is worth nothing now", async () => {
    for (const path of pages()) expect((await ask(path)).text, path).toMatch(/>(Made with |What is )?ScoreRoost</);
    const { text } = await ask(card());
    for (const part of ["<title>Place 1 of 2 on Best · ScoreRoost</title>", 'data-file="scoreroost-card-wide.png"', "/mark.svg"]) expect(text).toContain(part);
    expect(text.match(/>ScoreRoost<\/text>/g)).toHaveLength(3);
    expect(text.split(MARK.cup)).toHaveLength(4); // Our mark, once on each of the three sizes.
    for (const key of ["broken", signed(order, "t9"), signed({ ...order, from: day(1) }), signed({ ...order, from: day(-400), until: day(-31) })]) {
      await put(key);
      for (const path of [`/embed/${open}/best`, `/b/${app.id}/best`, card()]) expect((await ask(path)).text, path).toMatch(OURS);
    }
  });

  it("is gone from every page with a license that runs, and for 30 days after its end", async () => {
    for (const until of [day(300), day(3), day(0), day(-1), day(-30)]) {
      await put(signed({ ...order, from: day(-400), until }));
      forgetKeys();
      for (const path of pages()) expect((await ask(path)).text, `${path} until ${until}`).not.toMatch(OURS);
    }
    // The pages still say what they are, and keep what is not our name.
    expect((await ask(`/embed/${open}/best`)).text).toContain("<title>Scores</title>");
    expect((await ask(`/b/${app.id}/best`)).text).toContain("<title>Best · Sky Hopper</title>");
    const { text } = await ask(card());
    expect(text).toContain("<title>Place 1 of 2 on Best</title>");
    expect(text).toContain('data-file="card-tall.png"');
    expect(text).not.toContain(MARK.cup);
    // A player with their own pass, which no cache holds.
    const token = sealPlayer(app.id, "p-1", 5).token;
    for (const path of ["best", "+me"]) expect((await ask(`/embed/${open}/${path}`, { headers: { Authorization: `Bearer ${token}` } })).text).not.toMatch(OURS);
    // Also when the service ended.
    await run("INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('last_day', '2020-01-01')");
    const over = await ask(card());
    await run("DELETE FROM ops_setting WHERE name = 'last_day'");
    expect(over.text).toContain("This service has ended.");
    expect(over.text).not.toMatch(OURS);
  });

  it("costs the database one read a minute on the pages that anybody can ask for without a limit", async () => {
    await put(signed({ ...order, order: "minute" }));
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start + 2 * 60_000); // What an earlier test read is too old.
    const reads = vi.spyOn(env.DB, "prepare");
    const busy = vi.spyOn(env.LIMIT_VISITOR, "limit").mockResolvedValue({ success: false });
    const free = [card(), "/card/nothing", card(start - 400 * DAY), "/embed/nothing/best", "/embed/nothing/+me", "/b/x/best"];
    for (const path of [...free, ...free]) expect((await ask(path)).text, path).not.toMatch(OURS);
    expect(busy).toHaveBeenCalledTimes(2);
    expect(reads.mock.calls.filter(([sql]) => sql.includes("ops_setting"))).toHaveLength(1);
    expect(reads).toHaveBeenCalledTimes(1);

    // A minute later it reads again. When the database is down, the last text counts.
    clock.mockReturnValue(start + 3 * 60_000);
    reads.mockImplementation(() => ({ first: () => Promise.reject(new Error("down")) }) as never);
    expect((await ask("/card/nothing")).text).not.toMatch(OURS);
    reads.mockRestore();
    await run("DELETE FROM ops_setting WHERE name = 'license'");
    clock.mockReturnValue(start + 4 * 60_000);
    expect((await ask("/card/nothing")).text).toMatch(OURS);
  });

  it("is in no script that these pages load", () => {
    const scripts = import.meta.glob<string>(["../public/embed.js", "../public/card.js", "../public/embed.css", "../public/card.css"], { query: "?raw", import: "default", eager: true });
    expect(Object.keys(scripts)).toHaveLength(4);
    for (const [path, text] of Object.entries(scripts)) expect(text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ""), path).not.toMatch(/scoreroost/i);
  });
});

/* ---- It never stops anything ---- */

describe("everything else", () => {
  const files = import.meta.glob<string>("../worker/**/*.ts", { query: "?raw", import: "default", eager: true });
  /** The files of ours that a file imports, by their paths. A type is gone when the code runs. */
  const imports = (path: string) =>
    [...files[path]!.replace(/^(?:import|export) type .*$/gm, "").matchAll(/(?:from|import\()\s*"(\.[^"]+)"/g)].map(([, to]) => {
      const at = new URL(`${to}.ts`, `https://x.invalid/a/${path.slice(3)}`).pathname.slice(3);
      return `../${at}`;
    });
  const reach = (from: string, seen = new Set<string>()) => {
    if (seen.has(from) || !(from in files)) return seen;
    seen.add(from);
    for (const to of imports(from)) reach(to, seen);
    return seen;
  };

  it("does not know that there is a license: no event, read, job or object can reach it", () => {
    const users = Object.keys(files).filter((path) => imports(path).some((to) => /\/license(-keys)?\.ts$/.test(to)));
    expect(users.sort()).toEqual(["../worker/card.ts", "../worker/embed.ts", "../worker/license.ts", "../worker/link-page.ts", "../worker/ops.ts", "../worker/play-page.ts"]);
    const doors = Object.keys(files).filter((path) => /\/(app-object|calls)\/|\/(app-object|v1|public|jobs|mcp|studio|studio-state|webhooks|backup|copies|watch)\.ts$/.test(path));
    expect(doors.length).toBeGreaterThan(40);
    // The tools of an agent use the calls of our own pages. Two files behind those draw our name for players: the sign-in page and the board in a frame. Nothing else there may know.
    const drawn = ["../worker/play-page.ts", "../worker/embed.ts"];
    for (const door of doors) expect([...reach(door, new Set(door === "../worker/mcp.ts" ? drawn : []))].filter((path) => /\/license/.test(path)), door).toEqual([]);
    expect(reach("../worker/embed.ts")).toContain("../worker/license.ts"); // The walk does find it.
    // Nor by the name of its row. The settings read only their own names.
    expect(Object.keys(files).filter((path) => /'license'/.test(files[path]!)).sort()).toEqual(["../worker/license.ts", "../worker/ops.ts"]);
  });

  it("counts a score in every state", async () => {
    const states = {
      none: null,
      valid: signed(order),
      starts: signed({ ...order, from: day(5) }),
      ending: signed({ ...order, until: day(5) }),
      ended: signed({ ...order, until: day(-5) }),
      "ended long ago": signed({ ...order, from: day(-900), until: day(-500) }),
      wrong: "broken",
      unknown_key: signed(order, "t9"),
    };
    let score = 100;
    for (const [state, key] of Object.entries(states)) {
      await (key === null ? run("DELETE FROM ops_setting WHERE name = 'license'") : put(key));
      if (!state.includes(" ")) expect((await readLicense(key, LICENSE_KEYS, Date.now())).state).toBe(state);
      const said = await v1("/events", { player: "p-1", occurred_at: new Date().toISOString(), scores: [{ board: "best", score: ++score }] }, `in-${state.replaceAll(" ", "-")}`);
      expect(said.scores[0].result, state).toBe("counted");
      expect((await v1("/boards/best/view?player=p-1")).list[0].score, state).toBe(score);
    }
  });
});

describe("the words", () => {
  it("say who pays, that nothing stops and when a version opens, and leave the price to the answer by mail", () => {
    const html = renderToStaticMarkup(terms);
    for (const text of ["earned less than $100,000 in the last 12 months", "Business Source License 1.1", "Your game stays yours", "90 days to get a license", "Nothing stops working.", "last 30 days", "30 days after the end", "Four years after a version comes out", "free for everybody", "earned $100,000 or more, you need a commercial license once you use it in production", "servers or accounts that you provide", `within ${RENEW_DAYS} days`, "examples/LICENSE", "as far as the law allows, we owe you no money"]) expect(html).toContain(text);
    expect(html).not.toMatch(/\$(?!100,000\b)|@|open.source|a quarter of|3 months/i); // What a customer could get from us stays private.
  });
});
