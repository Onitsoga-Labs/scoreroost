import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { DAY, dateOf } from "../worker/app-object/store";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import type { ListingInfo, ProfilePage, OpsAudit, OpsOverview, OpsDirectory } from "../worker/contract";
import { deleteApp } from "../worker/deletion";
import { summarize } from "../worker/directory";
import { MARK } from "../worker/mark";
import { runJob } from "../worker/jobs";
import { plain } from "../worker/listing-words";
import { checkProofs, proofValue } from "../worker/proof";
import { addPublicKey } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { setup } from "../worker/schemas";
import { mailOwners } from "../worker/webhooks";
import { Person, SITE, studioOf, worker } from "./agent";
import { room } from "./room";

type Mail = { to: string; subject: string; text: string };
const post: Mail[] = [];

/** The sites of the developers and the DNS resolver, the only outside services here. */
const sites = { txt: new Map<string, string[]>(), files: new Map<string, () => Response>(), asked: [] as { url: string; redirect?: string; signal?: unknown }[], down: false };
const pretendSites = () =>
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(new Request(input as RequestInfo, init).url);
    sites.asked.push({ url: url.href, redirect: init?.redirect, signal: init?.signal });
    if (url.origin === "https://cloudflare-dns.com") {
      if (sites.down) return new Response("busy", { status: 503 });
      const name = url.searchParams.get("name")!;
      return Response.json({ Status: 0, Answer: (sites.txt.get(name) ?? []).map((data) => ({ name, type: data.startsWith("CNAME ") ? 5 : 16, data: data.replace("CNAME ", "") })) });
    }
    if (sites.down) throw new Error("no such host");
    return sites.files.get(url.href)?.() ?? new Response("Not found", { status: 404 });
  });
const nothingPublished = () => {
  sites.txt.clear();
  sites.files.clear();
  sites.asked = [];
  sites.down = false;
};

const owner = new Person("owner@scoreroost.test");
const ann = new Person("ann@scoreroost.test");
const bob = new Person("bob@scoreroost.test");

type Made = { actor: Actor; app: App; key: string };
let anns: Made;
let bobs: Made;

const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
const first = <T>(sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).first<T>();

/** Days of use as the app's object copies them to D1. */
const used = (app: string, events: number, players: number, ago = 0) =>
  run("INSERT OR REPLACE INTO usage_day VALUES (?, ?, ?, 0, ?, 0, '{}', 0, 0, 0, 0, 0)", app, dateOf(Date.now() - ago * DAY), events, players);

async function makeApp(actor: Actor, name: string): Promise<Made> {
  const app = (await createApp(env.DB, actor, name))!;
  const board = { mode: "best" as const, order: "high" as const, period: "all" as const, starts: null, ends: null, season_start: null, season_days: null, one_period: false, opens_before: 0, closes_after: 0, ties: "shared" as const, tiebreak_order: "low" as const, segment: false, buckets: false };
  await appObject(env, app).saveBoards(
    [
      { ...board, key: "open", title: "Open", public: true },
      { ...board, key: "shut", title: "Shut" },
      { ...board, key: "advert", title: "Visit www.example.test", public: true },
    ],
    false,
    room(1e9),
  );
  const { key } = (await addPublicKey(env.DB, actor, app, { name: "website", origins: ["https://game.example"] })) as { key: string };
  return { actor, app, key };
}

async function person(who: Person) {
  await who.signIn();
  return studioOf(env.DB, (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", who.email.toLowerCase()))!.id);
}

async function call<T>(who: Person, method: string, path: string, body?: unknown) {
  const res = await who.open(`/api${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": "application/json" } });
  return { status: res.status, body: (await res.json()) as T & { error?: string; message?: string } };
}
const listing = (who: Person, made: Made, method = "GET", more = "", body?: unknown) => call<ListingInfo>(who, method, `/apps/${made.app.id}/listing${more}`, body);
/** Saves the profile, and then reads how far its public page is. */
async function save(who: Person, made: Made, words: object = {}) {
  const profile = { type: "game", name: "Nest Quiz", headline: "Guess the bird in five tries, one round a day.", categories: ["quiz"], platforms: [{ platform: "web" }], url: "https://quiz.example.test/play", ...words };
  const said = await call<ProfilePage>(who, "PUT", `/apps/${made.app.id}/profile`, profile);
  return said.status === 200 ? listing(who, made) : { ...said, body: said.body as unknown as ListingInfo & { error?: string } };
}
const ask = (who: Person, made: Made) => listing(who, made, "POST", "/ask", { may_use_pictures: true });
const desk = <T = OpsDirectory>(method = "GET", path = "", body?: unknown) => call<T>(owner, method, `/ops/directory${path}`, body);
const queued = async (made: Made) => (await desk()).body.queue.find(({ app }) => app === made.app.id);
const sayYes = async (made: Made) => desk("POST", `/${made.app.id}/yes`, { changed: (await queued(made))!.changed });

async function page(path: string, init?: RequestInit) {
  const res = await worker(`${SITE}${path}`, init);
  return { status: res.status, headers: res.headers, text: await res.text() };
}

/** The developer's site shows the code in a TXT record. */
const publish = (made: Made, host: string) => sites.txt.set(`_scoreroost.${host}`, [`"${proofValue(env, made.app.id, host)}"`]);

/** A profile that is proved and has the owner's yes. */
async function show(who: Person, made: Made, words: { name?: string; url?: string; [more: string]: unknown } = {}) {
  const saved = await save(who, made, words);
  expect(saved.status).toBe(200);
  publish(made, saved.body.proof!.host);
  await used(made.app.id, 60, 12);
  expect((await listing(who, made, "POST", "/prove")).body.listing?.proved_at).toEqual(expect.any(String));
  expect((await ask(who, made)).body.listing?.state).toBe("waiting");
  expect((await sayYes(made)).body).toEqual({ state: "shown" });
  return (await listing(who, made)).body.listing!;
}

beforeAll(async () => {
  await owner.signIn();
  anns = await makeApp(await person(ann), "Anns");
  bobs = await makeApp(await person(bob), "Bobs");
  pretendSites();
  Object.assign(env, { EMAIL: { send: async (mail: Mail) => void post.push(mail) } });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("while the directory is off", () => {
  it("has no page under /apps: each answers like an address that does not exist", async () => {
    // Also with a listing that was shown before the owner closed it.
    await run(
      "INSERT INTO listing (app, slug, title, url, state, shown_url, since, proved, created, changed) VALUES (?, 'earlier', 'Earlier', 'https://earlier.example.test/', 'shown', 'https://earlier.example.test/', 1, 1, 1, 1)",
      bobs.app.id,
    );
    await used(bobs.app.id, 60, 12);
    for (const method of ["GET", "POST"]) {
      const nothing = await page("/nothing-here", { method });
      for (const path of ["/apps", "/apps/", "/apps?type=game", "/apps/earlier", "/apps/earlier/board", "/apps/earlier/report"]) {
        const got = await page(path, { method });
        expect([got.status, got.text, [...got.headers]], `${method} ${path}`).toEqual([nothing.status, nothing.text, [...nothing.headers]]);
        expect(got.status).toBe(404);
      }
    }
  });

  it("takes no proof and no request, and calls nobody", async () => {
    nothingPublished();
    for (const answer of [await listing(ann, anns, "POST", "/prove"), await ask(ann, anns)]) {
      expect([answer.status, answer.body.error]).toEqual([422, "directory_closed"]);
    }
    expect((await listing(ann, anns)).body).toMatchObject({ open: false, listing: null, proof: null });
    expect(await checkProofs(env, Date.now() + 30 * DAY)).toBe("");
    expect(sites.asked).toEqual([]);
  });

  it("is opened on the desk, and only there", async () => {
    expect((await call(ann, "PATCH", "/ops/settings", { directory: "on" })).status).toBe(404);
    expect((await call<{ directory: string }>(owner, "PATCH", "/ops/settings", { directory: "on" })).body.directory).toBe("on");
    expect((await call<OpsAudit>(owner, "GET", "/ops/audit")).body.lines).toContainEqual(expect.objectContaining({ what: "setting.directory", detail: "directory off to on" }));
    await run("DELETE FROM listing");
  });
});

describe("the words and the address", () => {
  it("takes one line of plain words", () => {
    for (const text of ["Guess the bird!", "Fish & chips, 2.0: e.g. a quiz", "Über die Vögel. 100 % neu?!", "क्‍ष", "Since 2026 (beta)"]) expect(plain(text), text).toBe(true);
  });

  it("refuses what would break the line or lead somewhere else", () => {
    const refused = [
      "Two\nlines",
      "Back\u202Ewards",
      "Zero\u200Bwidth",
      "Tab\there",
      "Play now!!!",
      "★★★ Quiz",
      "Write to me@example.test",
      "Write to me＠example．test",
      "Call +49 170 1234567",
      "See https://example.test",
      "See www.example.test",
      "Also on other-site.com",
      "Also on other\u200D-site.com",
    ];
    for (const text of refused) expect(plain(text), JSON.stringify(text)).toBe(false);
  });

  it("answers 400 with the field, and 422 for an address that we would not call", async () => {
    for (const words of [{ name: "x".repeat(61) }, { headline: "x".repeat(141) }, { headline: "Mail me@example.test" }, { type: "casino" }, { public_key: anns.key }, { image: "a.png" }]) {
      expect((await save(ann, anns, words)).status, JSON.stringify(words)).toBe(400);
    }
    const addresses = ["http://quiz.example.test/", "https://ann:pw@quiz.example.test/", "https://quiz.example.test:8443/", "https://203.0.113.5/", "https://[2001:db8::1]/", "https://localhost/", "https://printer.local/", `${SITE}/`, "javascript:alert(1)"];
    for (const url of addresses) expect((await save(ann, anns, { url })).body.error, url).toBe("bad_profile_url");
    expect((await listing(ann, anns)).body.listing).toBe(null);
  });

  it("takes only a public board of this app, with a title that may stand on our page", async () => {
    expect((await save(ann, anns, { board: "shut" })).body.error).toBe("unknown_board");
    expect((await save(ann, anns, { board: "advert" })).body.error).toBe("board_title_not_listable");
  });

  it("is 404 for another person, on every route, and only an owner or an admin writes", async () => {
    for (const [method, more] of [["GET", ""], ["POST", "/prove"], ["POST", "/ask"], ["DELETE", ""]] as const) {
      const got = await listing(bob, anns, method, more);
      expect([got.status, got.body.error], `${method} ${more}`).toEqual([404, "no_app"]);
    }
    await run("INSERT INTO member VALUES (?, ?, 'viewer', ?)", anns.actor.workspace, bobs.actor.user, Date.now());
    expect((await listing(bob, anns)).status).toBe(200);
    expect((await save(bob, anns)).body.error).toBe("not_allowed");
    await run("DELETE FROM member WHERE workspace = ? AND user = ?", anns.actor.workspace, bobs.actor.user);
  });
});

describe("the proof that a site is the developer's", () => {
  const host = "quiz.example.test";
  const file = `https://${host}/.well-known/scoreroost.txt`;
  const prove = async () => listing(ann, anns, "POST", "/prove");
  /** Forgets the tries of this hour, so that each test starts with all of them. */
  const freshTries = () => run("DELETE FROM verification WHERE identifier = ?", `proof:${anns.app.id}`);

  beforeAll(async () => {
    expect((await save(ann, anns)).body).toMatchObject({ listing: null, missing: [] });
  });

  it("says where to put which value, and asks for it before anybody can ask to be listed", async () => {
    const { body } = await listing(ann, anns);
    expect(body.proof).toEqual({ host, value: proofValue(env, anns.app.id, host), record: `_scoreroost.${host}`, file });
    expect(body.proof!.value).toMatch(/^scoreroost=[\w-]{43}$/);
    expect((await ask(ann, anns)).body.error).toBe("not_proven");
  });

  it("finds it in a TXT record, also one that comes in several strings", async () => {
    await freshTries();
    nothingPublished();
    const value = proofValue(env, anns.app.id, host);
    sites.txt.set(`_scoreroost.${host}`, ['"v=spf1 -all"', `"${value.slice(0, 20)}" "${value.slice(20)}"`]);
    expect((await prove()).body.listing).toMatchObject({ state: "draft", how: "dns", proved_at: expect.any(String), shown: null, address: null });
    expect(sites.asked).toEqual([{ url: `https://cloudflare-dns.com/dns-query?name=_scoreroost.${host}&type=TXT`, redirect: "manual", signal: expect.anything() }]);
  });

  it("finds it in the file, reads 1 KB at most and follows no redirect", async () => {
    await freshTries();
    nothingPublished();
    let cancelled = false;
    const value = proofValue(env, anns.app.id, host);
    // A file that never ends.
    sites.files.set(file, () => new Response(new ReadableStream({ start: (to) => to.enqueue(new TextEncoder().encode(`${value}\r\n`)), pull: (to) => to.enqueue(new Uint8Array(512).fill(97)), cancel: () => void (cancelled = true) })));
    expect((await prove()).body.listing?.how).toBe("file");
    expect(cancelled).toBe(true);
    expect(sites.asked.at(-1)).toMatchObject({ url: file, redirect: "manual" });
  });

  it("does not take a value of another app or host, a part of a line, another record, a redirect or what stands after 1 KB", async () => {
    nothingPublished();
    const value = proofValue(env, anns.app.id, host);
    const wrong: [string, () => void][] = [
      ["another app", () => publish(bobs, host)],
      ["another host", () => sites.txt.set(`_scoreroost.${host}`, [`"${proofValue(env, anns.app.id, "other.example.test")}"`])],
      ["more in the line", () => sites.txt.set(`_scoreroost.${host}`, [`"${value} and more"`])],
      ["not a TXT record", () => sites.txt.set(`_scoreroost.${host}`, [`CNAME "${value}"`])],
      ["the host's own record", () => sites.txt.set(host, [`"${value}"`])],
      ["a redirect", () => sites.files.set(file, () => new Response(value, { status: 302, headers: { Location: "https://elsewhere.example.test/" } }))],
      ["after 1 KB", () => sites.files.set(file, () => new Response(`${"x".repeat(1100)}\n${value}\n`))],
    ];
    for (const [what, put] of wrong) {
      await freshTries();
      nothingPublished();
      put();
      expect((await prove()).body.error, what).toBe("proof_not_found");
      expect(sites.asked.map(({ url }) => new URL(url).host), what).toEqual(["cloudflare-dns.com", host]);
    }
  });

  it("lets an app try 10 times an hour, and then calls nobody", async () => {
    await freshTries();
    nothingPublished();
    for (let i = 0; i < 10; i++) expect((await prove()).body.error).toBe("proof_not_found");
    const asked = sites.asked.length;
    expect((await prove()).body.error).toBe("too_many_proofs");
    expect(sites.asked.length).toBe(asked);
    await freshTries();
  });
});

describe("asking and the owner's answer", () => {
  it("needs 50 events and 10 players in the last 30 days", async () => {
    nothingPublished();
    publish(anns, "quiz.example.test");
    await listing(ann, anns, "POST", "/prove");
    for (const [events, players, ago] of [[49, 10, 0], [50, 9, 0], [50, 10, 31]] as const) {
      await run("DELETE FROM usage_day WHERE app = ?", anns.app.id);
      await used(anns.app.id, events, players, ago);
      expect((await ask(ann, anns)).body.error, `${events} events, ${players} players, ${ago} days ago`).toBe("too_little_use");
    }
    await run("DELETE FROM usage_day WHERE app = ?", anns.app.id);
    await used(anns.app.id, 50, 10);
    expect((await ask(ann, anns)).body).toMatchObject({ listing: { state: "waiting" }, use: { events: 50, players: 10, need_events: 50, need_players: 10 } });
  });

  it("shows nothing before the yes", async () => {
    expect((await page("/apps/nest-quiz")).status).toBe(404);
    expect((await page("/apps")).text).not.toContain("Nest Quiz");
    // The overview of the desk says that a listing waits.
    expect((await call<OpsOverview>(owner, "GET", "/ops/overview")).body.needs).toContainEqual({ kind: "listing", text: "1 game waits for your answer on the public game list.", to: "/ops/directory", since: expect.any(Number) });
    expect(await queued(anns)).toMatchObject({ now: { name: "Nest Quiz", url: "https://quiz.example.test/play" }, how: "dns", proved: expect.any(Number), state: "waiting", shown: null, reports: {}, name: "Anns" });
  });

  it("is on the owner's desk and nobody else's, and the yes names the words that were read", async () => {
    for (const who of [ann, bob]) {
      expect((await call(who, "GET", "/ops/directory")).status).toBe(404);
      for (const say of ["yes", "no", "down"]) expect((await call(who, "POST", `/ops/directory/${anns.app.id}/${say}`, {})).status).toBe(404);
    }
    const { changed } = (await queued(anns))!;
    expect((await desk("POST", `/${anns.app.id}/yes`, { changed: changed - 1 })).body.error).toBe("listing_changed");
    expect((await desk("POST", `/nobody/yes`, { changed })).status).toBe(404);
    expect((await desk("POST", `/${anns.app.id}/yes`, {})).status).toBe(400);
    expect((await desk("POST", `/${anns.app.id}/no`, { changed, reason: "because" })).status).toBe(400);
    expect((await desk("POST", `/${anns.app.id}/yes`, { changed })).body).toEqual({ state: "shown" });
    expect((await desk("POST", `/${anns.app.id}/yes`, { changed })).body.error).toBe("not_waiting");
    expect((await call<OpsAudit>(owner, "GET", "/ops/audit")).body.lines).toContainEqual(expect.objectContaining({ by: "owner", what: "directory.yes", target: anns.app.id, detail: "state waiting to shown" }));
  });

  it("then has a page with the words, a link straight to the site, what is set up and the board", async () => {
    expect((await save(ann, anns, { board: "open" })).body.listing).toMatchObject({ state: "waiting", address: `${SITE}/apps/nest-quiz` });
    expect((await page("/apps/nest-quiz")).text).not.toContain("<iframe");
    await sayYes(anns);
    await appObject(env, anns.app).record({ player: "made-up-player", at: Date.now(), key: "1", scores: [{ board: "open", score: 7 }] }, room(1000));
    const got = await page("/apps/nest-quiz");
    expect(got.status).toBe(200);
    expect(got.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(got.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(got.headers.get("Content-Security-Policy")).toBe("default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    expect(got.headers.get("Set-Cookie")).toBe(null);
    expect(got.text).toContain("<h1>Nest Quiz</h1>");
    expect(got.text).toContain('<a class="button main" href="https://quiz.example.test/play" rel="nofollow ugc noopener">Visit quiz.example.test</a>');
    expect(got.text).toContain("<p>2 boards</p>");
    expect(got.text).toContain('src="/apps/nest-quiz/board"');
    expect(got.text).not.toMatch(/<script(?! type="application\/ld\+json">)/);
    expect(got.text).not.toContain(" style=");
    expect(got.text).not.toMatch(/made-up-player|\d+ (players|events)/);

    const board = await page("/apps/nest-quiz/board");
    expect(board.status).toBe(200);
    expect(board.text).toContain("<table>");
    expect(board.text).not.toContain("made-up-player");
    expect(board.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'self'");
    expect(board.headers.get("X-Frame-Options")).toBe(null);
    // The embed itself still lets only the websites of the key frame it.
    expect((await page(`/embed/${anns.key}/open`)).headers.get("Content-Security-Policy")).toContain("frame-ancestors https://game.example");
  });

  it("drops the board when its key is stopped", async () => {
    await run("UPDATE public_key SET revoked = 1 WHERE key = ?", anns.key);
    expect((await page("/apps/nest-quiz")).text).not.toContain("<iframe");
    expect((await page("/apps/nest-quiz/board")).status).toBe(404);
    await run("UPDATE public_key SET revoked = NULL WHERE key = ?", anns.key);
  });

  it("keeps the old words while new ones wait, and writes them escaped", async () => {
    const changed = (await save(ann, anns, { name: 'Nest <i> "Quiz"' })).body.listing!;
    expect(changed).toMatchObject({ state: "waiting", shown: { name: "Nest Quiz" } });
    expect((await page("/apps/nest-quiz")).text).toContain("<h1>Nest Quiz</h1>");
    expect((await sayYes(anns)).body).toEqual({ state: "shown" });
    const { text } = await page("/apps/nest-quiz");
    expect(text).toContain("<h1>Nest &lt;i&gt; &quot;Quiz&quot;</h1>");
    expect(text).not.toContain("<i>");
    expect((await page("/apps")).text).toContain("Nest &lt;i&gt;");
  });

  it("wants a new proof for another site, and shows the old one until the yes", async () => {
    nothingPublished();
    const moved = (await save(ann, anns, { url: "https://new.example.test/" })).body;
    expect(moved.listing).toMatchObject({ state: "draft", proved_at: null, how: null, shown: { url: "https://quiz.example.test/play" } });
    expect(moved.proof!.value).toBe(proofValue(env, anns.app.id, "new.example.test"));
    expect((await ask(ann, anns)).body.error).toBe("not_proven");
    expect((await page("/apps/nest-quiz")).text).toContain("https://quiz.example.test/play");
    publish(anns, "new.example.test");
    await listing(ann, anns, "POST", "/prove");
    await ask(ann, anns);
    expect((await sayYes(anns)).body).toEqual({ state: "shown" });
    expect((await page("/apps/nest-quiz")).text).toContain('href="https://new.example.test/"');
  });

  it("can say no with one of five reasons, and the developer reads why", async () => {
    await save(ann, anns, { url: "https://new.example.test/", headline: "The best quiz there is." });
    const { changed } = (await queued(anns))!;
    expect((await desk("POST", `/${anns.app.id}/no`, { changed, reason: "words" })).body).toEqual({ state: "refused" });
    expect((await listing(ann, anns)).body.listing).toMatchObject({ state: "refused", reason: { code: "words", says: expect.stringContaining("advert") }, shown: { headline: "Guess the bird in five tries, one round a day." } });
    expect((await page("/apps/nest-quiz")).text).not.toContain("The best quiz");
    expect((await save(ann, anns, { url: "https://new.example.test/", headline: "A quiz about birds." })).body.listing).toMatchObject({ state: "draft", reason: null });
  });

  it("takes a listing down at once", async () => {
    expect((await desk("GET")).body.shown.map(({ app }) => app)).toContain(anns.app.id);
    expect((await desk("POST", `/${anns.app.id}/down`, {})).body).toEqual({ state: "down" });
    expect((await desk("POST", `/${anns.app.id}/down`, {})).body).toEqual({ state: "down" });
    expect((await page("/apps/nest-quiz")).status).toBe(404);
    expect((await page("/apps/nest-quiz/board")).status).toBe(404);
    expect((await page("/apps")).text).not.toContain("nest-quiz");
    expect((await listing(ann, anns)).body.listing).toMatchObject({ state: "down", shown: null, address: null });
  });
});

/** What a yes copied, for a row that a test writes itself. */
const shownAs = (name: string, more: object = {}) =>
  JSON.stringify({ type: "app", name, headline: "One line.", description: null, categories: ["travel"], platforms: [], status: null, play_modes: [], price: null, languages: [], for_children: false, url: "https://c.example.test/", board: null, screenshots: [], logo: null, banner: null, ...more });

describe("the list", () => {
  beforeAll(() => run("DELETE FROM listing"));

  it("says what to do while it is empty", async () => {
    const got = await page("/apps");
    expect(got.status).toBe(200);
    expect(got.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(got.text).toContain("No app is listed yet.");
    // The head of every page has our mark, the egg in its cup, and no longer the three wires.
    expect(got.text).toContain(`d="${MARK.egg}"/><path fill="var(--ink)" d="${MARK.cup}"`);
    expect(got.text).not.toContain("M3 27h26");
    expect(got.text).not.toMatch(/<script(?! type="application\/ld\+json">)/);
  });

  it("has one address for each page", async () => {
    for (const [asked, to] of [["/apps/", "/apps"], ["/apps?page=1", "/apps"], ["/apps?utm=x&type=game", "/apps?type=game"], ["/apps?page=abc", "/apps"]]) {
      const got = await page(asked!);
      expect([got.status, new URL(got.headers.get("Location")!, SITE).href], asked).toEqual([301, `${SITE}${to}`]);
    }
    expect((await page("/apps?type=casino")).status).toBe(404);
    expect((await page("/apps?page=2")).status).toBe(404);
  });

  it("gives two apps with one title two addresses", async () => {
    await show(ann, anns, { name: "Twins" });
    const two = await show(bob, bobs, { name: "Twins", url: "https://bobs.example.test/", type: "app", categories: ["education"] });
    expect(two.address).toMatch(/\/apps\/twins-[0-9a-f]{4}$/);
    expect((await page(new URL(two.address!).pathname)).text).toContain("https://bobs.example.test/");
  });

  it("filters by type", async () => {
    const got = await page("/apps?type=app");
    expect(got.text).toContain("Twins");
    expect(got.text).not.toContain('href="/apps/twins"');
    expect(got.text).toContain('href="/apps?type=app" aria-current="page"');
    
  });

  it("leaves out an app without an event for 14 days, a suspended one and one of a frozen workspace", async () => {
    const listed = async () => (await page("/apps")).text.includes('href="/apps/twins"');
    const hidden = async () => [await listed(), (await page("/apps/twins")).status];
    await run("DELETE FROM usage_day WHERE app = ?", anns.app.id);
    await used(anns.app.id, 60, 12, 15);
    expect(await hidden()).toEqual([false, 404]);
    await used(anns.app.id, 1, 1, 13);
    expect(await listed()).toBe(true);
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", anns.app.id);
    expect(await hidden()).toEqual([false, 404]);
    await run("UPDATE app SET status = 'live' WHERE id = ?", anns.app.id);
    await run("UPDATE workspace SET frozen = 1 WHERE id = ?", anns.actor.workspace);
    expect(await hidden()).toEqual([false, 404]);
    await run("UPDATE workspace SET frozen = NULL WHERE id = ?", anns.actor.workspace);
  });

  it("draws the board that a developer chose as a wire, one egg for each player that a public read gives", async () => {
    const cara = new Person("cara@scoreroost.test");
    const caras = await makeApp(await person(cara), "Caras");
    for (let i = 0; i < 12; i++) await appObject(env, caras.app).record({ player: `secret-player-${i}`, at: Date.now(), key: `wire-${i}`, scores: [{ board: "open", score: 100 * (12 - i) }] }, room(1000));
    await used(caras.app.id, 60, 12);
    const list = async (board: string | null) => {
      await run("DELETE FROM listing WHERE app = ?", caras.app.id);
      await run("INSERT INTO listing (app, slug, title, url, state, shown_url, shown_profile, since, created, changed) VALUES (?1, 'caras', 'Caras', 'https://c.example.test/', 'shown', 'https://c.example.test/', ?2, 1, 1, 1)", caras.app.id, shownAs("Caras", { board }));
      const text = (await page("/apps")).text.replace(/<li><a href="\/apps\/twins[^]*?<\/li>/g, "");
      return { text, eggs: [...text.matchAll(/<svg x="([\d.]+)%" y="24" overflow="visible"><path class="egg" d="[^"]+" fill="url\(#shell\)"><title>([^<]*)<\/title>/g)].map(([, x, says]) => ({ x: Number(x), says: says! })) };
    };

    const open = await list("open");
    // The first 10 of the 12, the best at the right and in front, each with a bird name. No id of the developer's.
    expect(open.eggs).toHaveLength(10);
    expect(open.eggs.map(({ x }) => x)).toEqual([...open.eggs.map(({ x }) => x)].sort((a, b) => a - b));
    expect([open.eggs[0]!.x, open.eggs.at(-1)!.x]).toEqual([3, 97]);
    expect(open.eggs.at(-1)!.says).toMatch(/^[A-Z]\w+ [A-Z]\w+ \d\d, place 1, 1,200$/);
    expect(open.text).not.toContain("secret-player");
    expect(open.text).toContain('<p class="of">Open</p>');
    expect(open.text).toContain("Each egg on it is a player");
    expect(open.text).not.toMatch(/\sstyle=|<style|<script|\d+ (players|events)/);
    // The app itself has no egg: what is drawn is its board's players, and nothing else.
    expect(open.text.match(/class="egg"/g)).toHaveLength(10);

    // Without a public board the words stand alone: none chosen, a private one, and one whose title may not stand on our page.
    for (const board of [null, "shut", "advert"]) {
      const { text, eggs } = await list(board);
      expect([board, eggs, text.includes('class="wired"'), text.includes("<h2>Caras</h2>"), text.includes("Each egg")]).toEqual([board, [], false, true, false]);
    }
    // And with a key that was stopped, at once.
    await run("UPDATE public_key SET revoked = 1 WHERE key = ?", caras.key);
    expect((await list("open")).eggs).toEqual([]);
    await run("DELETE FROM listing WHERE app = ?", caras.app.id);
    await run("DELETE FROM usage_day WHERE app = ?", caras.app.id);
  });

  it("shows 60 a page, the newest first", async () => {
    const app = (await first<Record<string, unknown>>("SELECT * FROM app WHERE id = ?", anns.app.id))!;
    const columns = Object.keys(app);
    await env.DB.batch(
      Array.from({ length: 60 }, (_, i) => {
        const id = `many-${i}`;
        const row = { ...app, id, name: id };
        const url = `https://${id}.example.test/`;
        return [
          env.DB.prepare(`INSERT INTO app (${columns.join()}) VALUES (${columns.map(() => "?").join()})`).bind(...columns.map((column) => row[column as keyof typeof row])),
          env.DB.prepare("INSERT INTO usage_day VALUES (?, ?, 1, 0, 1, 0, '{}', 0, 0, 0, 0, 0)").bind(id, dateOf(Date.now())),
          env.DB.prepare("INSERT INTO listing (app, slug, title, url, state, shown_url, shown_profile, since, created, changed) VALUES (?1, ?1, ?1, ?2, 'shown', ?2, ?4, ?3, 1, 1)").bind(id, url, i + 1, shownAs(id)),
        ];
      }).flat(),
    );
    const one = await page("/apps");
    expect(one.text.match(/<li><a href="\/apps\/[a-z0-9-]+">/g)).toHaveLength(60);
    expect(one.text).toContain('href="/apps?page=2">Older apps');
    const two = await page("/apps?page=2");
    // Ann's and Bob's got their yes now, so they are the newest, and the two oldest of the 60 moved over.
    expect(two.text.match(/<li><a href="\/apps\/[a-z0-9-]+">/g)).toHaveLength(2);
    expect(two.text).toContain('href="/apps/many-0"');
    expect(two.text).toContain('href="/apps">Newer apps');
    expect((await page("/apps?type=game")).text).not.toContain("Older apps");
  });
});

it("shows a visitor who looks too fast a page that says when to come back", async () => {
  const real = env.LIMIT_PLAYER;
  const keys: string[] = [];
  Object.assign(env, { LIMIT_PLAYER: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } });
  try {
    const res = await worker(`${SITE}/apps`, { headers: { "CF-Connecting-IP": "2001:db8:1:ab02:3:4:5:6" } });
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([429, "no-store"]);
    expect(await res.text()).toContain("Try again in a minute");
    expect(keys).toEqual(["apps 2001:db8:1:ab"]);
  } finally {
    Object.assign(env, { LIMIT_PLAYER: real });
  }
});

describe("a report", () => {
  const send = (slug: string, reason: string, headers: Record<string, string> = {}) =>
    page(`/apps/${slug}/report`, { method: "POST", headers: { Origin: SITE, "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": "198.51.100.7", ...headers }, body: `reason=${reason}` });
  const counts = async (app: string) => JSON.parse((await first<{ reports: string }>("SELECT reports FROM listing WHERE app = ?", app))!.reports);

  it("is a form without a script, counted for the listing, with one mail a day to the owner", async () => {
    post.length = 0;
    const form = (await page("/apps/twins")).text;
    expect(form).toContain('<form method="post" action="/apps/twins/report">');
    expect(form).not.toContain("<input");
    expect(form).not.toContain("<textarea");
    const got = await send("twins", "misleading");
    expect([got.status, got.headers.get("Set-Cookie"), got.headers.get("Cache-Control")]).toEqual([200, null, "no-store"]);
    await send("twins", "misleading");
    await send("twins", "broken", { "CF-Connecting-IP": "198.51.100.8" });
    expect(await counts(anns.app.id)).toEqual({ misleading: 2, broken: 1 });
    expect((await desk()).body.shown[0]).toMatchObject({ app: anns.app.id, reports: { misleading: 2, broken: 1 } });
    await vi.waitFor(() => expect(post.length).toBe(1));
    expect(post[0]).toMatchObject({ to: "owner@scoreroost.test" });
    expect(JSON.stringify(post)).not.toContain("198.51.100");
    // The address of a sender is nowhere in D1.
    expect(JSON.stringify((await env.DB.prepare("SELECT * FROM verification").all()).results)).not.toContain("198.51.100");
  });

  it("answers the same, whatever happened", async () => {
    const counted = await send("twins", "copied");
    for (const got of [await send("twins", "because"), await send("nobody", "copied"), await send("twins", "copied", { Origin: "https://elsewhere.example" }), await send("twins", "x".repeat(2000))]) {
      expect([got.status, got.text]).toEqual([counted.status, counted.text]);
    }
    expect((await counts(anns.app.id)).copied).toBe(1);
  });

  it("counts nothing for a sender that sends too much, by the home that an IPv6 address belongs to", async () => {
    const real = env.LIMIT_OPEN;
    const keys: string[] = [];
    Object.assign(env, { LIMIT_OPEN: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } });
    try {
      const got = await send("twins", "harmful", { "CF-Connecting-IP": "2001:db8:1:ab02:3:4:5:6" });
      expect(got.status).toBe(200);
      expect(keys).toEqual(["report 2001:db8:1:ab"]);
      expect((await counts(anns.app.id)).harmful).toBeUndefined();
    } finally {
      Object.assign(env, { LIMIT_OPEN: real });
    }
  });
});

describe("the weekly check", () => {
  const state = () => first<{ state: string; misses: number; shown_url: string | null; proved: number | null }>("SELECT state, misses, shown_url, proved FROM listing WHERE app = ?", anns.app.id);
  const weekLater = (weeks: number) => Date.now() + weeks * 7 * DAY + 60_000;

  beforeAll(async () => {
    await run("DELETE FROM listing WHERE app <> ?", anns.app.id);
  });

  it("asks once in 7 days, and a site that still shows the code stays", async () => {
    nothingPublished();
    publish(anns, "quiz.example.test");
    expect(await checkProofs(env, Date.now())).toBe("");
    expect(sites.asked).toEqual([]);
    expect(await checkProofs(env, weekLater(1))).toBe("1 proofs asked, 0 lost");
    expect(await state()).toMatchObject({ state: "shown", misses: 0 });
  });

  it("counts no miss when neither the resolver nor the site answers", async () => {
    nothingPublished();
    sites.down = true;
    await checkProofs(env, weekLater(2));
    expect(await state()).toMatchObject({ misses: 0 });
  });

  it("fetches no file from an address that we would refuse today", async () => {
    nothingPublished();
    await run("UPDATE listing SET shown_url = 'https://router.local/' WHERE app = ?", anns.app.id);
    sites.files.set("https://router.local/.well-known/scoreroost.txt", () => new Response(proofValue(env, anns.app.id, "router.local")));
    try {
      await checkProofs(env, weekLater(2));
      expect(sites.asked.map(({ url }) => new URL(url).hostname)).toEqual(["cloudflare-dns.com"]);
      expect(await state()).toMatchObject({ misses: 1 });
    } finally {
      await run("UPDATE listing SET shown_url = 'https://quiz.example.test/play', misses = 0, checked = 0 WHERE app = ?", anns.app.id);
    }
  });

  it("mails the owner of a studio, and nobody once the studio goes away", async () => {
    post.length = 0;
    await mailOwners(env, anns.app.id, "Test", (name) => name, "last");
    expect(post).toEqual([expect.objectContaining({ to: "ann@scoreroost.test" })]);
    await run("UPDATE workspace SET state = 'deleting' WHERE id = (SELECT workspace FROM app WHERE id = ?)", anns.app.id);
    try {
      expect(await mailOwners(env, anns.app.id, "Test", (name) => name)).toBe(false);
      expect(post).toHaveLength(1);
    } finally {
      await run("UPDATE workspace SET state = 'active' WHERE id = (SELECT workspace FROM app WHERE id = ?)", anns.app.id);
    }
  });

  it("takes the listing off after 3 misses, asks for a new yes, and tells the owner of the app", async () => {
    nothingPublished();
    post.length = 0;
    for (const week of [2, 3]) await checkProofs(env, weekLater(week));
    expect(await state()).toMatchObject({ state: "shown", misses: 2 });
    expect((await page("/apps/twins")).status).toBe(200);
    // The daily cleanup is what runs it.
    await run("UPDATE listing SET checked = 0");
    expect(await runJob(env, "clean", Date.now())).toBe(true);
    expect((await first<{ note: string }>("SELECT note FROM job_run WHERE job = 'clean' ORDER BY id DESC LIMIT 1"))!.note).toBe("1 proofs asked, 1 lost");
    expect(await state()).toEqual({ state: "waiting", misses: 3, shown_url: null, proved: null });
    expect((await page("/apps/twins")).status).toBe(404);
    expect(await queued(anns)).toBeUndefined();
    expect(post).toEqual([expect.objectContaining({ to: "ann@scoreroost.test", text: expect.stringContaining("quiz.example.test") })]);
    // Nobody is asked about it any more.
    nothingPublished();
    await checkProofs(env, weekLater(9));
    expect(sites.asked).toEqual([]);
  });

  it("starts the count again for a new site, once the old one was taken down", async () => {
    nothingPublished();
    post.length = 0;
    await run("UPDATE listing SET state = 'waiting', url = 'https://moved.example.test/', shown_url = 'https://quiz.example.test/play', proved = 1, how = 'dns', misses = 0, checked = 0 WHERE app = ?", anns.app.id);
    const said: string[] = [];
    for (const week of [10, 11, 12]) said.push(await checkProofs(env, weekLater(week)));
    expect(said).toEqual(["1 proofs asked, 0 lost", "1 proofs asked, 0 lost", "1 proofs asked, 1 lost"]);
    expect(await state()).toEqual({ state: "waiting", misses: 0, shown_url: null, proved: 1 });
    expect(post).toEqual([expect.objectContaining({ text: expect.stringContaining("quiz.example.test") })]);
    // Its own three misses.
    for (const [week, left] of [[13, 1], [14, 2]]) expect([await checkProofs(env, weekLater(week!)), await state()]).toEqual(["1 proofs asked, 0 lost", { state: "waiting", misses: left, shown_url: null, proved: 1 }]);
    expect(await checkProofs(env, weekLater(15))).toBe("1 proofs asked, 1 lost");
    expect((await state())!.proved).toBeNull();
    await run("UPDATE listing SET url = 'https://quiz.example.test/play' WHERE app = ?", anns.app.id);
  });

  it("comes back with a new proof and a new yes", async () => {
    publish(anns, "quiz.example.test");
    expect((await listing(ann, anns, "POST", "/prove")).body.listing).toMatchObject({ state: "waiting", misses: 0 });
    expect((await sayYes(anns)).body).toEqual({ state: "shown" });
    expect((await page("/apps/twins")).status).toBe(200);
  });
});

describe("leaving", () => {
  it("lets the developer take the app out", async () => {
    expect((await listing(ann, anns, "DELETE")).body).toEqual({ removed: true });
    expect((await page("/apps/twins")).status).toBe(404);
    expect((await listing(ann, anns, "DELETE")).body.error).toBe("no_listing");
    expect((await ask(ann, anns)).body.error).toBe("not_proven");
  });

  it("takes the listing with the app", async () => {
    await show(ann, anns, { name: "Last" });
    await deleteApp(env, anns.app);
    expect(await first("SELECT 1 FROM listing WHERE app = ?", anns.app.id)).toBe(null);
    expect((await page("/apps/last")).status).toBe(404);
  });

  it("gives a test app no profile", async () => {
    const test = { ...bobs, app: (await createTestApp(env, bobs.actor, bobs.app)) as App };
    expect((await save(bob, test)).body).toEqual({ error: "test_app_profile", message: REASONS.test_app_profile });
  });
});

describe("a player's name and a board that the game sends to", () => {
  it("lists no such board, and shows bird names only, on the list and in the framed board", async () => {
    const dora = new Person("dora@scoreroost.test");
    const doras = await makeApp(await person(dora), "Doras");
    const object = appObject(env, doras.app);
    const game = { key: "game", title: "Game", mode: "best" as const, public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true };
    expect((await object.saveSetup(setup.parse({ names: true, boards: [game] }), room(1e9))) as object).toMatchObject({ saved: true });
    await object.record({ player: "p1", key: "k1", at: Date.now(), name: "Zorblax", scores: [{ board: "open", score: 5 }] }, room(1000));
    expect((await object.places("p1"))!.name).toBe("Zorblax");
    expect((await save(dora, doras, { board: "game" })).body.error).toBe("unknown_board");

    await show(dora, doras, { name: "Dora", board: "open" });
    const listed = (await page("/apps")).text;
    const framed = (await page("/apps/dora/board")).text;
    expect(listed).toContain("place 1, 5");
    for (const text of [listed, framed, (await page("/apps/dora")).text]) expect(text).not.toContain("Zorblax");
    expect(framed).toMatch(/[A-Z]\w+ [A-Z]\w+ \d\d/);
    // Each visitor has a count of their own there too.
    const keys = vi.spyOn(env.LIMIT_PUBLIC, "limit");
    for (const ip of ["198.51.100.1", "198.51.100.2"]) expect((await page("/apps/dora/board", { headers: { "CF-Connecting-IP": ip } })).status).toBe(200);
    expect(keys.mock.calls.map(([{ key }]) => key).filter((key) => key.startsWith("door "))).toEqual(["198.51.100.1", "198.51.100.2"].map((ip) => `door ${doras.app.id} ${ip}`));
    keys.mockRestore();

    // A board with the mark that was chosen before it had it, such as an empty one that got it later.
    await run("UPDATE listing SET shown_profile = json_set(shown_profile, '$.board', 'game') WHERE app = ?", doras.app.id);
    await caches.default.delete(`https://directory.invalid/${doras.app.id}`);
    expect((await page("/apps/dora/board")).status).toBe(404);
    expect((await page("/apps?type=game")).text).not.toContain('<p class="of">Game</p>');
    expect(summarize(await object.setup()).boards).not.toContain("game");
  });
});

describe("what a page says about the setup", () => {
  it("counts only what is public, in our words", () => {
    const board = (key: string, more = {}) => ({ key, title: key, public: true, ...more });
    expect(
      summarize({
        boards: [board("a"), board("old", { archived: true }), board("hidden", { public: false }), board("game", { unchecked: true })],
        streaks: [{ every: "day" }, { every: "week", off: true }],
        currencies: [{}, {}, { off: true }],
        goals: [{}, { secret: true }, { off: true }],
        counters: [{}, { secret: true }],
        leagues: [{ off: true }],
      }),
    ).toEqual({ sets: "1 board, a daily streak, 2 currencies, 1 achievement, 1 counter", boards: ["a", "old"] });
    expect(summarize({ boards: [], streaks: [{ every: "week" }], currencies: [], goals: [] })).toEqual({ sets: "a weekly streak", boards: [] });
  });
});
