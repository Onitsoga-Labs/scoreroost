import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DAY, dateOf } from "../worker/app-object/store";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import type { ListingInfo, OpsDirectory, Profile } from "../worker/contract";
import { deleteApp } from "../worker/deletion";
import { SHOTS } from "../worker/listing-words";
import { UNUSED_DAYS, cleanUnused, keyOf, takeDown } from "../worker/pictures";
import { proofValue } from "../worker/proof";
import { profile as schema } from "../worker/schemas";
import { Person, SITE, studioOf, worker } from "./agent";
import { png } from "./picture-files";

/* The profile of an app: its words, its screenshots, and what a stranger sees of it before and after the owner's yes. */

type Made = { who: Person; actor: Actor; app: App };
type Said<T = Record<string, unknown>> = { status: number; body: T & { error?: string } };

const owner = new Person("owner@scoreroost.test");
let ann: Made;
let bob: Made;
const txt = new Map<string, string>();

const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
const first = <T>(sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).first<T>();
const freshHour = () => run("DELETE FROM verification WHERE identifier LIKE 'pictures by %'");

async function made(name: string): Promise<Made> {
  const who = new Person(`${name}@scoreroost.test`);
  await who.signIn();
  const actor = await studioOf(env.DB, (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", who.email))!.id);
  return { who, actor, app: (await createApp(env.DB, actor, name))! };
}
async function call<T = Record<string, unknown>>(who: Person, method: string, path: string, body?: unknown): Promise<Said<T>> {
  const file = body instanceof Uint8Array;
  const res = await who.open(`/api${path}`, { method, body: file ? (body as BodyInit) : body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": file ? "image/png" : "application/json" } });
  return { status: res.status, body: await res.json() };
}
const at = (one: Made, more = "") => `/apps/${one.app.id}/profile${more}`;
const WORDS = { type: "game", name: "Nest Quiz", headline: "Guess the bird.", description: "One round a day.\nFive tries.", categories: ["quiz", "word"], platforms: [{ platform: "web" }, { platform: "ios", url: "https://apps.example.test/nest" }], status: "out", play_modes: ["alone", "versus"], price: "free", languages: ["en", "pt-BR"], for_children: true, url: "https://quiz.example.test/" };
const save = (one: Made, words: object = {}) => call<{ profile: Profile }>(one.who, "PUT", at(one), { ...WORDS, ...words });
const read = async (one: Made) => (await call<{ profile: Profile }>(one.who, "GET", at(one))).body.profile;
const send = (one: Made, shape: keyof typeof SHOTS = "wide", file = png(SHOTS[shape].width, SHOTS[shape].height)) => call<{ id: string }>(one.who, "POST", at(one, `/screenshots/${shape}`), file);
const name = (one: Made, list: { id: string; alt: string }[]) => call<{ profile: Profile }>(one.who, "PUT", at(one, "/screenshots"), { screenshots: list });
/** Sends a screenshot and puts it after the others. */
async function add(one: Made, alt: string, shape: keyof typeof SHOTS = "wide") {
  const { id } = (await send(one, shape)).body;
  expect((await name(one, [...(await read(one)).screenshots.map(({ id, alt }) => ({ id, alt })), { id, alt }])).status).toBe(200);
  return id;
}
const listing = async (one: Made) => (await call<ListingInfo>(one.who, "GET", `/apps/${one.app.id}/listing`)).body;
const desk = async () => (await call<OpsDirectory>(owner, "GET", "/ops/directory")).body;
const waiting = async (one: Made) => (await desk()).queue.find(({ app }) => app === one.app.id);
const say = (one: Made, what: string, body: object = {}) => call(owner, "POST", `/ops/directory/${one.app.id}/${what}`, body);
const yes = async (one: Made) => expect((await say(one, "yes", { changed: (await waiting(one))!.changed })).body).toEqual({ state: "shown" });

const open = async (path: string) => {
  const res = await worker(`${SITE}${path}`);
  return { status: res.status, headers: res.headers, text: await res.text() };
};
const stranger = async (id: string) => (await open(`/picture/${id}`)).status;
const linked = (text: string) => JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(text)![1]!);
const files = async (one: Made) => (await env.FILES.list({ prefix: `studios/${one.actor.workspace}/apps/${one.app.id}/` })).objects.map(({ key }) => key);

beforeAll(async () => {
  await owner.signIn();
  ann = await made("ann");
  bob = await made("bob");
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const found = txt.get(new URL(new Request(input as RequestInfo).url).searchParams.get("name") ?? "");
    return Response.json({ Status: 0, Answer: found ? [{ type: 16, data: `"${found}"` }] : [] });
  });
  await run("INSERT INTO ops_setting (name, value) VALUES ('directory', 'on') ON CONFLICT DO UPDATE SET value = 'on'");
});
afterAll(() => vi.unstubAllGlobals());

describe("the words", () => {
  it("need only a type and a name, and are private", async () => {
    expect(await read(ann)).toBe(null);
    const { body } = await call<{ profile: Profile }>(ann.who, "PUT", at(ann), { type: "app", name: "Nest" });
    expect(body.profile).toEqual({ type: "app", name: "Nest", headline: null, description: null, categories: [], platforms: [], status: null, play_modes: [], price: null, languages: [], for_children: null, url: null, board: null, screenshots: [] });
    expect(await listing(ann)).toMatchObject({ listing: null, missing: ["headline", "url", "categories", "platforms"], proof: null });
    expect((await open("/apps")).text).not.toContain("Nest");
    expect((await call(ann.who, "POST", `/apps/${ann.app.id}/listing/prove`)).body).toMatchObject({ error: "profile_incomplete" });
    expect((await call(ann.who, "POST", `/apps/${ann.app.id}/listing/ask`, { may_use_pictures: true })).body).toMatchObject({ error: "profile_incomplete", missing: ["headline", "url", "categories", "platforms"] });
  });

  it("take only what the fixed lists have, and no link in any text", async () => {
    const refused: object[] = [
      { type: "book" }, { categories: ["books"] }, { type: "app", play_modes: [], categories: ["quiz"] }, { categories: ["quiz", "word", "card", "board"] }, { categories: ["quiz", "quiz"] }, { platforms: [{ platform: "phone" }] },
      { platforms: [{ platform: "web" }, { platform: "web" }] }, { status: "soon" }, { play_modes: ["teams"] }, { type: "app", categories: ["music"] }, { price: "cheap" }, { languages: ["xx"] }, { for_children: "yes" }, { extra: 1 },
      { headline: "x".repeat(141) }, { description: "x".repeat(1001) }, { description: "Fine.\nSee www.example.test" }, { description: "Write to me@example.test" }, { description: "A\u202Etrick" }, { name: "https://example.test" },
    ];
    for (const words of refused) expect([words, (await save(ann, words)).status]).toEqual([words, 400]);
    for (const url of ["http://a.example.test/", "https://127.0.0.1/", "javascript:alert(1)", "https://localhost/"]) {
      expect((await save(ann, { platforms: [{ platform: "ios", url }] })).body.error, url).toBe("bad_profile_url");
      expect((await save(ann, { url })).body.error, url).toBe("bad_profile_url");
    }
    expect((await read(ann)).name).toBe("Nest");
    expect(schema.safeParse({ ...WORDS, description: "One.\r\n\r\nTwo." }).data!.description).toBe("One.\n\nTwo.");
  });

  it("are one profile for each live app, and a test app has none", async () => {
    expect((await save(ann)).status).toBe(200);
    expect((await save(ann, { name: "Nest Quiz 2" })).status).toBe(200);
    expect(await first("SELECT count(*) AS n FROM profile WHERE app = ?", ann.app.id)).toEqual({ n: 1 });
    const test = (await createTestApp(env, ann.actor, ann.app)) as App;
    expect((await save({ ...ann, app: test })).body.error).toBe("test_app_profile");
    expect((await send({ ...ann, app: test })).body.error).toBe("test_app_profile");
  });
});

describe("the screenshots", () => {
  let one: string;
  let two: string;

  it("have one of two sizes, a description, and an order", async () => {
    expect((await send(ann, "wide", png(SHOTS.tall.width, SHOTS.tall.height))).body.error).toBe("picture_size");
    expect((await send(ann, "wide", new TextEncoder().encode("<svg/>"))).body.error).toBe("not_a_picture");
    expect((await send(ann, "tall", new Uint8Array(400 * 1024 + 1))).body.error).toBe("picture_too_large");
    [one, two] = [await add(ann, "The first question."), await add(ann, "The result.", "tall")];
    expect((await read(ann)).screenshots).toEqual([{ id: one, shape: "wide", alt: "The first question." }, { id: two, shape: "tall", alt: "The result." }]);
    expect(await files(ann)).toEqual([one, two].map((id) => `studios/${ann.actor.workspace}/apps/${ann.app.id}/screenshots/${id}.png`).sort());
    expect((await name(ann, [{ id: two, alt: "The end." }, { id: one, alt: "The start." }])).body.profile.screenshots.map(({ id, alt }) => [id, alt])).toEqual([[two, "The end."], [one, "The start."]]);
    for (const alt of ["", "See www.example.test", "x".repeat(161)]) expect((await name(ann, [{ id: two, alt }, { id: one, alt: "The start." }])).status).toBe(400);
  });

  it("are not lost to a page that is an hour old", async () => {
    expect((await name(ann, [{ id: one, alt: "Only this." }])).body.error).toBe("screenshots_changed");
    expect((await name(ann, [{ id: one, alt: "a" }, { id: one, alt: "b" }])).status).toBe(400);
    expect((await read(ann)).screenshots).toHaveLength(2);
  });

  it("stay in their app: another studio, and another app of the same one, neither see, name nor take them", async () => {
    await save(bob);
    expect((await call(bob.who, "GET", at(ann))).body.error).toBe("no_app");
    expect((await call(bob.who, "GET", at(ann, `/screenshots/${one}`))).status).toBe(404);
    // With their own app in the address, and the id of Ann's.
    const other: Made = { ...ann, app: (await createApp(env.DB, ann.actor, "Other"))! };
    await save(other);
    for (const them of [bob, other]) {
      expect((await call(them.who, "GET", at(them, `/screenshots/${one}`))).status).toBe(404);
      expect((await call(them.who, "DELETE", at(them, `/screenshots/${one}`))).body.error).toBe("unknown_picture");
      expect((await name(them, [{ id: one, alt: "Mine now." }])).body.error).toBe("unknown_picture");
    }
    expect((await read(ann)).screenshots).toHaveLength(2);
    const seen = await ann.who.open(`/api${at(ann, `/screenshots/${one}`)}`);
    expect([seen.status, seen.headers.get("Cache-Control"), seen.headers.get("Content-Type")]).toEqual([200, "private, no-store", "image/png"]);
    await seen.arrayBuffer();
  });

  it("are for whoever the one list says: a viewer looks, a member too, an admin changes", async () => {
    for (const [role, may] of [["viewer", false], ["member", false], ["admin", true]] as const) {
      await run("INSERT INTO member VALUES (?1, ?2, ?3, 1) ON CONFLICT DO UPDATE SET role = ?3", ann.actor.workspace, bob.actor.user, role);
      const guest = { ...ann, who: bob.who };
      const now = (await read(guest)).screenshots.map(({ id, alt }) => ({ id, alt }));
      const seen = await bob.who.open(`/api${at(ann, `/screenshots/${one}`)}`);
      await seen.arrayBuffer();
      expect([role, seen.status, (await save(guest)).status, (await name(guest, now)).status]).toEqual([role, 200, may ? 200 : 403, may ? 200 : 403]);
      if (!may) expect([(await send(guest)).status, (await call(bob.who, "DELETE", at(ann, `/screenshots/${one}`))).status]).toEqual([403, 403]);
    }
    await run("DELETE FROM member WHERE workspace = ? AND user = ?", ann.actor.workspace, bob.actor.user);
  });

  it("are 8 at most, also when two come at once", async () => {
    await freshHour();
    for (let i = 3; i <= 7; i++) await add(ann, `Number ${i}.`);
    const both = await Promise.all([send(ann), send(ann)]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 422]);
    expect(both.find(({ status }) => status === 422)!.body.error).toBe("too_many_screenshots");
    expect(await files(ann)).toHaveLength(8);
    // The one that was sent and never named gives its place back after an hour.
    expect((await send(ann)).body.error).toBe("too_many_screenshots");
    await run("UPDATE picture SET unused = 1 WHERE id = ?", both.find(({ status }) => status === 200)!.body.id);
    const id = await add(ann, "Number 8.");
    expect([(await read(ann)).screenshots.length, (await files(ann)).length]).toEqual([8, 8]);
    expect((await name(ann, Array.from({ length: 9 }, (_, i) => ({ id: `${i}`.repeat(16), alt: "a" })))).status).toBe(400);
    for (const { id } of (await read(ann)).screenshots.slice(2)) expect((await call(ann.who, "DELETE", at(ann, `/screenshots/${id}`))).body).toEqual({ removed: true });
    expect([(await read(ann)).screenshots.length, (await files(ann)).length, await first("SELECT 1 FROM picture WHERE id = ?", id)]).toEqual([2, 2, null]);
    await freshHour();
  });

  it("are not touched by the cleanup while the profile names them, and go after it when it does not", async () => {
    const { id } = (await send(ann)).body;
    const now = Date.now();
    await cleanUnused(env, now + (UNUSED_DAYS + 1) * DAY);
    expect((await files(ann)).some((key) => key.includes(id))).toBe(false);
    expect(await files(ann)).toHaveLength(2);
    expect(await first("SELECT count(*) AS n FROM picture WHERE app = ? AND unused IS NULL", ann.app.id)).toEqual({ n: 2 });
  });
});

describe("the public page", () => {
  const page = "/apps/nest-quiz-2";
  const shots = async () => (await read(ann)).screenshots.map(({ id }) => id);

  it("needs our question about the pictures answered once, and shows nothing before the yes", async () => {
    await save(ann, { name: "Nest Quiz 2" });
    await run("INSERT OR REPLACE INTO usage_day VALUES (?, ?, 60, 0, 12, 0, '{}', 0, 0, 0, 0, 0)", ann.app.id, dateOf(Date.now()));
    txt.set("_scoreroost.quiz.example.test", proofValue(env, ann.app.id, "quiz.example.test"));
    expect((await call<ListingInfo>(ann.who, "POST", `/apps/${ann.app.id}/listing/prove`)).body.listing).toMatchObject({ state: "draft", confirmed: false });
    expect((await call(ann.who, "POST", `/apps/${ann.app.id}/listing/ask`, {})).body.error).toBe("pictures_not_confirmed");
    expect((await call<ListingInfo>(ann.who, "POST", `/apps/${ann.app.id}/listing/ask`, { may_use_pictures: true })).body.listing).toMatchObject({ state: "waiting", confirmed: true });
    const [a, b] = await shots();
    expect([(await open(page)).status, await stranger(a!), await stranger(b!)]).toEqual([404, 404, 404]);
    // The answer for a held one is the one for a picture that does not exist.
    const [held, none] = [await open(`/picture/${a}`), await open("/picture/AAAAAAAAAAAAAAAA")];
    expect([held.status, held.text, [...held.headers]]).toEqual([none.status, none.text, [...none.headers]]);
    // The desk sees them, and only the desk.
    const seen = await owner.open(`/api/ops/pictures/${a}`);
    expect([seen.status, seen.headers.get("Cache-Control")]).toEqual([200, "private, no-store"]);
    await seen.arrayBuffer();
    expect((await call(ann.who, "GET", `/ops/pictures/${a}`)).status).toBe(404);
    expect((await call(bob.who, "GET", `/ops/pictures/${a}`)).status).toBe(404);
  });

  it("shows exactly what got the yes, for people and for programs", async () => {
    await yes(ann);
    const { status, text } = await open(page);
    const [a, b] = await shots();
    expect([status, await stranger(a!), await stranger(b!)]).toEqual([200, 200, 200]);
    for (const words of ["<h1>Nest Quiz 2</h1>", "Guess the bird.", "One round a day.\nFive tries.", "Game, Quiz, Word", 'href="https://apps.example.test/nest" rel="nofollow ugc noopener"', "Alone, Against each other", "Made for children", `src="/picture/${a}" alt="The end." width="720" height="1280"`]) expect(text).toContain(words);
    expect(linked(text)).toEqual({
      "@context": "https://schema.org", "@type": "VideoGame", name: "Nest Quiz 2", headline: "Guess the bird.", description: "One round a day.\nFive tries.", url: "https://quiz.example.test/", genre: ["Quiz", "Word"],
      gamePlatform: ["Web", "iOS"], installUrl: ["https://apps.example.test/nest"], creativeWorkStatus: "Out", playMode: ["https://schema.org/SinglePlayer", "https://schema.org/MultiPlayer"], isAccessibleForFree: true, inLanguage: ["en", "pt-BR"],
      audience: { "@type": "Audience", audienceType: "Children" },
      screenshot: [{ "@type": "ImageObject", contentUrl: `${SITE}/picture/${a}`, caption: "The end.", width: 720, height: 1280 }, { "@type": "ImageObject", contentUrl: `${SITE}/picture/${b}`, caption: "The start.", width: 1280, height: 720 }],
    });
  });

  it("holds back each change, and a yes to an older version publishes nothing newer", async () => {
    const before = (await open(page)).text;
    await save(ann, { name: "Nest Quiz 2", headline: "A first change." });
    const read_then = (await waiting(ann))!;
    expect(read_then).toMatchObject({ now: { headline: "A first change." }, shown: { headline: "Guess the bird." } });
    const fresh = await add(ann, "A new one.");
    expect((await waiting(ann))!.now.screenshots.map(({ id }) => id)).toContain(fresh);
    expect((await say(ann, "yes", { changed: read_then.changed })).body.error).toBe("listing_changed");
    expect([(await open(page)).text === before, await stranger(fresh), linked((await open(page)).text).screenshot.length]).toEqual([true, 404, 2]);
    await yes(ann);
    expect([(await open(page)).text.includes("A first change."), await stranger(fresh), linked((await open(page)).text).screenshot.length]).toEqual([true, 200, 3]);
    // An order and a description are part of it too.
    const list = (await read(ann)).screenshots.map(({ id, alt }) => ({ id, alt }));
    await name(ann, [...list.slice(1), { ...list[0]!, alt: "Other words." }]);
    expect([(await listing(ann)).listing!.state, (await open(page)).text.includes("Other words.")]).toEqual(["waiting", false]);
    await yes(ann);
    // The same words again are no change.
    await save(ann, { name: "Nest Quiz 2", headline: "A first change." });
    expect((await listing(ann)).listing!.state).toBe("shown");
  });

  it("writes a stranger's words so that they end no element", async () => {
    await save(ann, { name: "Nest Quiz 2", headline: "A </script><b> trick" });
    await yes(ann);
    const { text } = await open(page);
    expect(linked(text).headline).toBe("A </script><b> trick");
    expect(text).not.toContain("</script><b>");
    expect(text.match(/<\/script>/g)).toHaveLength(1);
  });

  it("shows a new logo and banner only after a yes, and one that was taken away no longer", async () => {
    const put = async (method: string, path: string, body?: unknown) => (await call<any>(ann.who, method, `/apps/${ann.app.id}/${path}`, body)).body;
    await freshHour();
    const { logo } = await put("POST", "logo", png());
    const { banner } = await put("POST", "pictures/banner", png(1200, 400));
    const path = (await put("PUT", "banner", { banner })).banner;
    expect((await listing(ann)).listing!.state).toBe("waiting");
    const shown = async () => {
      const { text } = await open(page);
      return [logo, path].map((one) => text.includes(`src="${one}"`));
    };
    expect(await shown()).toEqual([false, false]);
    expect((await waiting(ann))!.now).toMatchObject({ logo: logo.slice(9), banner: path.slice(9) });
    await yes(ann);
    expect(await shown()).toEqual([true, true]);
    // A second banner waits, and the first one stays on the page and in the bucket.
    const next = (await put("POST", "pictures/banner", png(1200, 400))).banner;
    await put("PUT", "banner", { banner: next });
    await cleanUnused(env, Date.now());
    await cleanUnused(env, Date.now() + (UNUSED_DAYS + 1) * DAY);
    expect(await shown()).toEqual([true, true]);
    await put("DELETE", "banner");
    await put("DELETE", "logo");
    expect(await shown()).toEqual([false, false]);
    expect(linked((await open(page)).text).image).toBeUndefined();
    await freshHour();
  });

  it("loses a screenshot at once when it is taken away, by the studio or by the desk, without a new yes", async () => {
    await yes(ann);
    const [a, b, c] = await shots();
    expect((await call(ann.who, "DELETE", at(ann, `/screenshots/${a}`))).body).toEqual({ removed: true });
    const { text } = await open(page);
    expect([text.includes(a!), text.includes(b!), await stranger(a!), (await listing(ann)).listing!.state]).toEqual([false, true, 404, "shown"]);
    expect(await takeDown(env, b!)).toBe(ann.actor.workspace);
    expect([(await open(page)).text.includes(b!), await stranger(b!), await shots()]).toEqual([false, 404, [c]]);
    expect((await files(ann)).filter((key) => key.includes("/screenshots/"))).toHaveLength(1);
  });

  it("goes with an incomplete profile only after a new question, and with a take down at once", async () => {
    const [c] = await shots();
    await save(ann, { name: "Nest Quiz 2", categories: [] });
    expect(await listing(ann)).toMatchObject({ missing: ["categories"], listing: { state: "draft", shown: { categories: ["quiz", "word"] } } });
    expect(await waiting(ann)).toBeUndefined();
    await save(ann, { name: "Nest Quiz 2" });
    expect((await call<ListingInfo>(ann.who, "POST", `/apps/${ann.app.id}/listing/ask`, {})).body.listing!.state).toBe("waiting");
    await yes(ann);
    // While the directory is closed, no screenshot is public either.
    await run("UPDATE ops_setting SET value = 'off' WHERE name = 'directory'");
    expect(await stranger(c!)).toBe(404);
    await run("UPDATE ops_setting SET value = 'on' WHERE name = 'directory'");
    expect(await stranger(c!)).toBe(200);
    expect((await say(ann, "down")).body).toEqual({ state: "down" });
    expect([(await open(page)).status, await stranger(c!), (await read(ann)).screenshots.length]).toEqual([404, 404, 1]);
  });
});

it("goes with its app: no row and no file is left", async () => {
  await freshHour();
  await add(ann, "One more.", "tall");
  expect((await files(ann)).filter((key) => key.includes("/screenshots/"))).toHaveLength(2);
  await deleteApp(env, ann.app);
  expect(await files(ann)).toEqual([]);
  for (const table of ["profile", "listing", "picture"]) expect([table, await first(`SELECT 1 FROM ${table} WHERE app = ?`, ann.app.id)]).toEqual([table, null]);
  expect(await first("SELECT 1 FROM profile WHERE app = ?", bob.app.id)).toEqual({ 1: 1 });
});

it("keeps the folders of the bucket", () => {
  const row = { id: "x", workspace: "w", app: "a", type: "image/jpeg" } as const;
  expect([keyOf({ ...row, kind: "screenshot_wide" }), keyOf({ ...row, kind: "screenshot_tall" })]).toEqual(["studios/w/apps/a/screenshots/x.jpg", "studios/w/apps/a/screenshots/x.jpg"]);
});
