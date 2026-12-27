import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { ICON_ART, linesOf } from "../worker/icon-art";
import { ICONS } from "../worker/icons";
import { deleteApp } from "../worker/deletion";
import { goalKind, ringOf } from "../worker/goal-words";
import { DEFAULT_ICONS, OWN, iconPath } from "../worker/looks";
import { KINDS, UNUSED_DAYS, cleanUnused, takeDown } from "../worker/pictures";
import { sealPlayer } from "../worker/public-keys";
import { SITE, Person, liveApp, secretFor, studioOf, worker } from "./agent";
import { png } from "./picture-files";

const DAY = 86_400_000;
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const first = <T>(query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).first<T>();
const appRow = async (id: string) => (await first<App>("SELECT * FROM app WHERE id = ?", id))!;
const files = async () => (await env.FILES.list()).objects.map(({ key }) => key.split("/").at(-1)!.replace(/\.\w+$/, "")).sort();

const call = async (who: Person, method: string, path: string, body?: Uint8Array | object) => {
  const res = await who.open(path, { method, headers: { Origin: SITE, "Sec-Fetch-Mode": "cors" }, body: body === undefined ? undefined : body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
/** The answer of the API, as text, so that a test can look through all of it. */
const v1 = async (secret: string, method: string, path: string, body?: object, headers: Record<string, string> = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (text.startsWith("{") && !text.includes("\n") ? JSON.parse(text) : {}) as any };
};
async function signedIn(email: string) {
  const person = new Person(email);
  await person.signIn();
  return { person, actor: await studioOf(env.DB, (await first<{ id: string }>("SELECT id FROM user WHERE email = ?", email))!.id) };
}
async function newApp(actor: Actor, name: string) {
  await run("DELETE FROM verification");
  const { app, secret, key } = await liveApp(actor, { name });
  return { app, secret, key, pictures: `/api/apps/${app.id}/pictures/icon`, setup: `/api/apps/${app.id}/setup` };
}

let ann: Person;
let actor: Actor;
let bob: Person;
let bobs: Actor;
let game: Awaited<ReturnType<typeof newApp>>;
let other: Awaited<ReturnType<typeof newApp>>; // In the same studio.
let foreign: Awaited<ReturnType<typeof newApp>>;
beforeAll(async () => {
  ({ person: ann, actor } = await signedIn("ann@badges.test"));
  ({ person: bob, actor: bobs } = await signedIn("bob@badges.test"));
  await run('UPDATE workspace SET limits_json = \'{"apps":20}\'');
  [game, other, foreign] = [await newApp(actor, "Night Owl"), await newApp(actor, "Second"), await newApp(bobs, "Elsewhere")];
});
beforeEach(() => run("DELETE FROM verification")); // The uploads of an hour, and the new apps of a day.
afterEach(() => vi.restoreAllMocks());

const upload = async (who: Person, to: { pictures: string }) => {
  const res = await call(who, "POST", to.pictures, png());
  expect(res).toEqual({ status: 200, body: { icon: expect.stringMatching(/^picture:[\w-]{16}$/) } });
  return res.body.icon as string;
};
const idOf = (icon: string) => icon.slice("picture:".length);
const goal = (key: string, more: object = {}) => ({ key, title: key, steps: [{ on: "go", count: 1 }], ...more });
const save = (to: { secret: string }, ...goals: object[]) => v1(to.secret, "POST", "/setup", { goals });
const unused = (icon: string) => first<{ unused: number | null }>("SELECT unused FROM picture WHERE id = ?", idOf(icon)).then((row) => (row ? row.unused : "gone"));

describe("the words and the drawings", () => {
  it("has 51 drawings, each with a file, and draws the lines of each without its tint", () => {
    expect(ICONS).toHaveLength(51);
    expect(Object.keys(ICON_ART).sort()).toEqual([...ICONS].sort());
    for (const art of Object.values(ICON_ART)) expect([art.includes('opacity="0.2"'), linesOf(art).includes("opacity"), linesOf(art).startsWith("<path")]).toEqual([true, false, true]);
  });

  it("serves each drawing that an address names as a file, to any website", () => {
    const names = (of: Record<string, unknown>) => Object.keys(of).map((path) => /([\w-]+)\.svg$/.exec(path)![1]);
    expect(names(import.meta.glob("../src/drawings/*.svg")).sort()).toEqual([...ICONS].sort());
    expect(names(import.meta.glob("../src/logos/*.svg")).sort()).toEqual([...OWN].sort());
    expect(Object.values(DEFAULT_ICONS).every((name) => ICONS.includes(name))).toBe(true);
    const [headers] = Object.values(import.meta.glob<string>("../public/_header[s]", { query: "?raw", import: "default", eager: true }));
    expect(headers).toMatch(/\n\/icons\/\*\n  Access-Control-Allow-Origin: \*\n/);
  });

  it("calls a goal by what it is", () => {
    const one = { resets: "never", starts: null, ends: null, for: "player" };
    expect([one, { ...one, resets: "day" }, { ...one, ends: "2027-01-01" }, { ...one, starts: 1 }, { ...one, for: "everyone" }, { ...one, for: "everyone", ends: 1 }].map(goalKind)).toEqual(["achievement", "quest", "quest", "quest", "shared achievement", "shared quest"]);
    expect([iconPath(null, "goal"), iconPath("crown", "goal"), iconPath("picture:abcdefghijklmnop", "goal")]).toEqual(["medal", "crown", "/picture/abcdefghijklmnop"]);
  });
});

describe("a goal with a description and an icon", () => {
  it("reads as before without them, and is the same when it is saved again", async () => {
    const old = { key: "old", title: "Old", steps: [{ on: "old", count: 1 }] };
    await save(other, old);
    expect((await save(other, old)).body.goals).toEqual([{ key: "old", result: "same", reads: expect.not.stringMatching(/icon|banner|Players see/) }]);
    expect((await v1(other.secret, "GET", "/setup")).body.goals).toMatchObject([{ key: "old", description: null, icon: null }]);
    await v1(other.secret, "POST", "/events", { player: "p1", occurred_at: new Date().toISOString(), actions: [{ name: "old" }] }, { "Idempotency-Key": "old-1" });
    expect((await v1(other.secret, "GET", "/players/p1/progress")).body.goals).toMatchObject([{ goal: "old", description: null, icon: `${SITE}/icons/medal.svg`, resets: "never", for: "player", done: true }]);
    // Players hold it, and both may still change.
    const said = await save(other, { ...old, description: "  Your first step. ", icon: "footprints" });
    expect(said.body.goals).toMatchObject([{ result: "changed", reads: expect.stringContaining('Players see this description: "Your first step." Its icon is `footprints` from our set.') }]);
    expect((await v1(other.secret, "GET", "/players/p1/progress")).body.goals).toMatchObject([{ description: "Your first step.", icon: `${SITE}/icons/footprints.svg` }]);
  });

  it("refuses a drawing that is not ours, any address, and a text that is empty or long", async () => {
    for (const bad of [{ icon: "nope" }, { icon: "https://evil.example/a.png" }, { icon: "/picture/abcdefghijklmnop" }, { icon: "picture:../../x" }, { icon: "" }, { description: "  " }, { description: "a".repeat(161) }])
      expect((await save(game, goal("bad", bad))).status, JSON.stringify(bad)).toBe(400);
  });

  it("goes through an export and a restore", async () => {
    const icon = await upload(ann, game);
    expect((await save(game, goal("kept", { description: "Go once.", icon }))).body.saved).toBe(true);
    await backUp(env, Date.now());
    const copy = await (await env.BACKUPS.get(`apps/${game.app.id}/${new Date().toISOString().slice(0, 10)}.jsonl`))!.text();
    expect(copy).toContain(`"description":"Go once.","icon":"${icon}"`);
    // The icon goes from the setup, the cleanup sees that, and then an old copy brings the setup back.
    await save(game, goal("kept"));
    await cleanUnused(env, Date.now() + DAY);
    expect(await unused(icon)).toBe(await first("SELECT unused FROM picture WHERE id = ?", idOf(icon)).then((row) => (row as any).unused));
    await cleanUnused(env, Date.now() + 30 * DAY);
    expect(await files()).toContain(idOf(icon));
    await restoreApp(env, game.app, new Date().toISOString().slice(0, 10));
    expect((await v1(game.secret, "GET", "/setup")).body.goals).toMatchObject([{ key: "kept", description: "Go once.", icon }]);
    await cleanUnused(env, Date.now() + 90 * DAY);
    expect([await unused(icon), (await files()).includes(idOf(icon))]).toEqual([null, true]);
  });
});

describe("a secret goal", () => {
  it("is nowhere before the player has it: no title, text, icon, picture or number", async () => {
    const secret = await newApp(actor, "Hush");
    const picture = await upload(ann, secret);
    const hidden = [
      goal("hush-a", { title: "Zebra title", description: "Zebra text.", icon: "skull", secret: true, steps: [{ on: "zebra", count: 1 }] }),
      goal("hush-b", { title: "Zebra picture", icon: picture, secret: true, steps: [{ on: "zebra", count: 1 }] }),
    ];
    expect((await save(secret, goal("open", { icon: "crown" }), ...hidden)).body.saved).toBe(true);
    const event = (key: string, name: string) => v1(secret.secret, "POST", "/events", { player: "p1", occurred_at: new Date().toISOString(), actions: [{ name }] }, { "Idempotency-Key": key });
    await event("s1", "go");
    const token = { headers: { Authorization: `Bearer ${sealPlayer(secret.app.id, "p1", 60).token}` } };
    const reads = async () => {
      const said = [];
      for (const path of [`/v1/public/${secret.key}/progress`, `/embed/${secret.key}/+me`]) for (const init of [token, {}]) said.push(await (await worker(`${SITE}${path}`, init)).text());
      return said;
    };
    const skull = linesOf(ICON_ART.skull!).slice(9, 60);
    const before = await reads();
    for (const text of before) for (const word of ["ebra", "hush", "skull", idOf(picture), "secret goal", skull]) expect(text).not.toContain(word);
    expect(before[0]).toContain(`"icon":"${SITE}/icons/crown.svg"`);
    expect(before[2]).toContain("Achievements");
    await event("s2", "zebra");
    const [open, , embed] = await reads();
    for (const word of ["Zebra title", "Zebra text.", `/picture/${idOf(picture)}`]) for (const text of [open, embed]) expect(text).toContain(word);
    expect(embed).toContain(skull);
  });
});

describe("the wall in the embed", () => {
  it("cuts the ring into the levels, says the state in words, and may load only our own pictures", async () => {
    const picture = await upload(bob, foreign);
    const goals = [goal("far", { title: "Far", description: "Go ten times.", icon: "crown", steps: [{ on: "go", count: 10 }], resets: "day" }), goal("steps", { title: "Climber", icon: picture, steps: [{ on: "go", count: 30 }], levels: [1, 20, 30] })];
    expect((await save(foreign, ...goals)).body.saved).toBe(true);
    await v1(foreign.secret, "POST", "/events", { player: "p1", occurred_at: new Date().toISOString(), actions: [{ name: "go" }] }, { "Idempotency-Key": "wall" });
    const page = await worker(`${SITE}/embed/${foreign.key}/+me`, { headers: { Authorization: `Bearer ${sealPlayer(foreign.app.id, "p1", 60).token}` } });
    expect(page.headers.get("Content-Security-Policy")).toContain("img-src 'self';");
    const text = await page.text();
    const [won, far] = [...text.matchAll(/<li class="badge[\s\S]*?<\/div><\/li>/g)].map(([one]) => one) as [string, string];
    // What the player has stands first.
    for (const words of ["Climber", "Level 1 of 3", "Nobody else has this level", "1 of 20", 'pathLength="3"', `src="/picture/${idOf(picture)}"`, "arc lit"]) expect(won).toContain(words);
    for (const words of ["Far", "Go ten times.", "1 of 10", "Quest, new each day"]) expect(far).toContain(words);
    expect(far).not.toMatch(/arc lit|Reached|opacity=/);
    expect(text).not.toContain(" style=");
    expect(ringOf(1, 0)).toEqual({ all: "1 0", lit: null, from: "0" });
    // Every arc and gap of a ring together go round once.
    for (const [levels, level] of [[1, 1], [3, 2], [10, 10]] as const) expect(ringOf(levels, level).lit!.split(" ").reduce((sum, part) => sum + Number(part), 0)).toBeCloseTo(levels, 1);
    await save(foreign, ...goals.map((one) => ({ ...one, icon: null, off: true })));
  });
});

describe("an uploaded picture for an icon", () => {
  it("belongs to one app: no other app and no other studio can name it", async () => {
    const icon = await upload(ann, game);
    for (const [app, says] of [[other, icon], [foreign, icon], [game, "picture:aaaaaaaaaaaaaaaa"]] as const) {
      const said = await save(app, goal("taken", { icon: says }));
      expect([said.status, said.body.error, said.body.goal]).toEqual([422, "unknown_picture", "taken"]);
      const checked = await v1(app.secret, "POST", "/setup", { goals: [goal("taken", { icon: says })], check: true });
      expect(checked.body.error).toBe("unknown_picture");
    }
    // A logo is no icon.
    const logo = (await call(ann, "POST", `/api/apps/${game.app.id}/logo`, png())).body.logo.slice("/picture/".length);
    expect((await save(game, goal("taken", { icon: `picture:${logo}` }))).body.error).toBe("unknown_picture");
    expect((await save(game, goal("mine", { icon }))).body.saved).toBe(true);
    expect((await worker(`${SITE}/picture/${idOf(icon)}`)).status).toBe(200);
  });

  it("takes one from an owner, an admin or a member, and from nobody else", async () => {
    expect(await call(bob, "POST", game.pictures, png())).toMatchObject({ status: 404, body: { error: "no_app" } });
    const role = (as: string) => run("INSERT INTO member VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET role = excluded.role", actor.workspace, bobs.user, as, Date.now());
    await role("viewer");
    expect((await call(bob, "POST", game.pictures, png())).status).toBe(403);
    await role("member");
    await upload(bob, game);
    await run("DELETE FROM member WHERE workspace = ? AND user = ?", actor.workspace, bobs.user);
    expect((await worker(`${SITE}${game.pictures}`, { method: "POST", headers: { Origin: SITE, "Sec-Fetch-Mode": "cors" }, body: png() })).status).toBe(401);
  });

  it("has the checks and the limits of a logo, and 100 for each app", async () => {
    const before = await files();
    for (const [file, error] of [[png(128, 128), "picture_size"], [new TextEncoder().encode("<svg/>"), "not_a_picture"], [new Uint8Array(200 * 1024 + 1), "picture_too_large"]] as const) expect((await call(ann, "POST", game.pictures, file)).body.error).toBe(error);
    expect(await files()).toEqual(before);
    await run("DELETE FROM verification WHERE identifier LIKE 'pictures by %'");
    for (let i = 0; i < 20; i++) await upload(ann, other);
    expect(await call(ann, "POST", other.pictures, png())).toMatchObject({ status: 429, body: { error: "too_many_pictures" } });
    await run("DELETE FROM verification WHERE identifier LIKE 'pictures by %'");
    await env.DB.batch(Array.from({ length: 79 }, (_, i) => env.DB.prepare("INSERT INTO picture (id, workspace, app, kind, type, bytes, made_by, created) VALUES (?, ?, ?, 'icon', 'image/png', 1, 'x', 1)").bind(`filler-${i}`, actor.workspace, other.app.id)));
    await upload(ann, other);
    expect(await call(ann, "POST", other.pictures, png())).toMatchObject({ status: 422, body: { error: "pictures_full" } });
    await upload(ann, game); // Another app has its own hundred.
  });

  it("shows the same in the test app, which has none of its own", async () => {
    const live = await newApp(actor, "Pair");
    const icon = await upload(ann, live);
    await save(live, goal("one", { icon }));
    const test = (await createTestApp(env, actor, await appRow(live.app.id))) as App;
    const tests = { pictures: `/api/apps/${test.id}/pictures/icon`, setup: `/api/apps/${test.id}/setup` };
    expect((await call(ann, "GET", tests.setup)).body.goals).toMatchObject([{ key: "one", icon }]);
    // One that the test app gets belongs to the live app, and the live app can take it.
    const second = await upload(ann, tests);
    expect(await first("SELECT app FROM picture WHERE id = ?", idOf(second))).toEqual({ app: live.app.id });
    expect((await call(ann, "POST", tests.setup, { goals: [goal("one", { icon: second })] })).body.saved).toBe(true);
    // Each is in use in one of the two, so both stay.
    await cleanUnused(env, Date.now() + 90 * DAY);
    expect([await unused(icon), await unused(second)]).toEqual([null, null]);
    await deleteApp(env, test);
    expect(await files()).toEqual(expect.arrayContaining([idOf(icon), idOf(second)]));
    await deleteApp(env, await appRow(live.app.id));
    for (const one of [icon, second]) expect([await unused(one), (await files()).includes(idOf(one))]).toEqual(["gone", false]);
  });

  it("goes when nothing has shown it for 31 days, and not while its app is being restored", async () => {
    const app = await newApp(actor, "Sweep");
    const [used, dropped, never] = [await upload(ann, app), await upload(ann, app), await upload(ann, app)];
    await save(app, goal("a", { icon: used }), goal("b", { icon: dropped }));
    await save(app, goal("b"));
    const now = Date.now();
    await cleanUnused(env, now);
    expect([await unused(used), await unused(dropped)]).toEqual([null, now]);
    await cleanUnused(env, now + 30 * DAY);
    expect([await unused(dropped), typeof (await unused(never))]).toEqual([now, "number"]);
    // Taken again on the last day, it counts as in use.
    const late = now + UNUSED_DAYS * DAY + 1;
    await run("UPDATE app SET status = 'restoring' WHERE id = ?", app.app.id);
    await cleanUnused(env, late);
    expect(await unused(dropped)).toBe(now);
    await run("UPDATE app SET status = 'live' WHERE id = ?", app.app.id);
    // A file that cannot be removed keeps its row, no save takes it any more, and the next day finishes it.
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(env.FILES, "delete").mockRejectedValue(new Error("R2 did not answer"));
    await cleanUnused(env, late);
    vi.restoreAllMocks();
    expect(await unused(dropped)).toBe(0);
    expect((await save(app, goal("b", { icon: dropped }))).body.error).toBe("unknown_picture");
    await cleanUnused(env, late);
    expect([await unused(used), await unused(dropped), await unused(never)]).toEqual([null, "gone", "gone"]);
    const left = await files();
    expect([used, dropped, never].map((icon) => left.includes(idOf(icon)))).toEqual([true, false, false]);
  });

  it("can be taken down by the desk, and the goal then shows the default", async () => {
    const app = foreign;
    const icon = await upload(bob, app);
    await save(app, goal("a", { icon, description: "Stays." }));
    expect(await takeDown(env, idOf(icon))).toBe(bobs.workspace);
    expect((await v1(app.secret, "GET", "/setup")).body.goals.at(-1)).toMatchObject({ key: "a", icon: null, description: "Stays." });
    expect([await unused(icon), (await worker(`${SITE}/picture/${idOf(icon)}`)).status]).toEqual(["gone", 404]);
  });
});

/* ---- Every kind of thing, banners, and the catalog ---- */

const wide = async (who: Person, app: string, file = png(KINDS.banner.width, KINDS.banner.height)) => (await call(who, "POST", `/api/apps/${app}/pictures/banner`, file)).body;
/** One of each kind, with the same looks. */
const everything = (looks: object, more: object = {}) => ({
  boards: [{ key: "board", title: "Board", mode: "best", public: true, ...looks }],
  streaks: [{ key: "streak", title: "Streak", on: "go", ...looks }],
  currencies: [{ key: "currency", title: "Currency", levels: { steps: [10, 20] }, ...looks }],
  goals: [goal("goal", { title: "Goal", ...looks, ...more })],
  counters: [{ key: "counter", title: "Counter", ...looks, ...more }],
  leagues: [{ key: "league", title: "League", on: "go", tiers: ["One", "Two"], public: true, ...looks }],
});
const KIND_NAMES = ["board", "goal", "streak", "currency", "counter", "league"];
const DEFAULTS = ["ranking", "medal", "flame", "coins", "gauge", "shield-star"];
const has = (body: any, at = 0) => body.apps[at].has as { kind: string; key: string; icon: string; banner: string | null; description: string | null; off?: boolean; secret?: boolean }[];

describe("the looks of every kind", () => {
  it("stand in the setup as they were sent, in each read as full addresses, and go to a test app, a backup and back", async () => {
    const app = await newApp(actor, "Every kind");
    expect((await v1(app.secret, "POST", "/setup", everything({}))).body.saved).toBe(true);
    const plain = has((await v1(app.secret, "GET", "/catalog")).body);
    expect(plain.map(({ kind, icon, banner, description }) => [kind, icon, banner, description])).toEqual(KIND_NAMES.map((kind, i) => [kind, `${SITE}/icons/${DEFAULTS[i]}.svg`, null, null]));

    const [icon, { banner }] = [await upload(ann, app), await wide(ann, app.app.id)];
    const looks = { description: "What it is.", icon, banner };
    const seen = { description: "What it is.", icon: `${SITE}/picture/${idOf(icon)}`, banner: `${SITE}/picture/${idOf(banner)}` };
    expect((await v1(app.secret, "POST", "/setup", everything(looks))).body.saved).toBe(true);
    const setup = (await v1(app.secret, "GET", "/setup")).body;
    for (const list of ["boards", "streaks", "currencies", "goals", "counters", "leagues"]) expect(setup[list], list).toMatchObject([looks]);

    const said = await v1(app.secret, "POST", "/events", { player: "p1", occurred_at: new Date().toISOString(), scores: [{ board: "board", score: 5 }], actions: [{ name: "go" }] }, { "Idempotency-Key": "each" });
    expect(said.body.goals).toEqual([{ goal: "goal", level: 1, title: "Goal", ...seen }]);
    const pass = { Authorization: `Bearer ${sealPlayer(app.app.id, "p1", 60).token}` };
    const open = async (path: string) => (await (await worker(`${SITE}/v1/public/${app.key}${path}`, { headers: pass })).json()) as any;
    for (const progress of [(await v1(app.secret, "GET", "/players/p1/progress")).body, await open("/progress")])
      for (const list of ["streaks", "currencies", "goals", "counters", "leagues"]) expect(progress[list], list).toMatchObject([seen]);
    for (const what of ["top", "view"]) for (const read of [(await v1(app.secret, "GET", `/boards/board/${what}?player=p1`)).body, await open(`/boards/board/${what}`)]) if (!read.error) expect(read, what).toMatchObject(seen);
    expect(await open("/boards/board/top")).toMatchObject(seen);
    for (const read of [(await v1(app.secret, "GET", "/players/p1/leagues/league")).body, await open("/leagues/league")]) expect(read).toMatchObject(seen);
    for (const one of [...has((await v1(app.secret, "GET", "/catalog")).body), ...has(await open("/catalog"))]) expect(one, one.kind).toMatchObject(seen);

    const test = (await createTestApp(env, actor, await appRow(app.app.id))) as App;
    expect((await call(ann, "GET", `/api/apps/${test.id}/setup`)).body).toMatchObject({ goals: [looks], leagues: [looks], streaks: [looks] });
    expect(await runInDurableObject(appObject(env, test), (object) => object.catalog(false))).toHaveLength(6);

    await backUp(env, Date.now());
    await v1(app.secret, "POST", "/setup", everything({ description: null, icon: null, banner: null }));
    expect(has((await v1(app.secret, "GET", "/catalog")).body).map((one) => one.icon)).toEqual(DEFAULTS.map((name) => `${SITE}/icons/${name}.svg`));
    await restoreApp(env, app.app, new Date().toISOString().slice(0, 10));
    for (const one of has((await v1(app.secret, "GET", "/catalog")).body)) expect(one, one.kind).toMatchObject(seen);
    // Both are in use by a board too, so the cleanup leaves them.
    await v1(app.secret, "POST", "/setup", { ...everything({}), boards: [] });
    await cleanUnused(env, Date.now() + 90 * DAY);
    expect([await unused(icon), await unused(banner)]).toEqual([null, null]);
  });

  it("take a picture only of their own app and only of its kind, on every kind, also by POST /v1/boards", async () => {
    const [icon, { banner }] = [await upload(ann, game), await wide(ann, game.app.id)];
    // Of another app of the same studio, of another studio, and an icon where a banner has to be.
    for (const [app, looks] of [[other, { icon }], [other, { banner }], [foreign, { icon }], [foreign, { banner }], [game, { banner: icon }], [game, { icon: banner }]] as const)
      for (const [list, items] of Object.entries(everything(looks))) {
        const said = await v1(app.secret, "POST", "/setup", { [list]: items });
        expect([list, said.status, said.body.error]).toEqual([list, 422, "unknown_picture"]);
        if (list === "boards") expect(await v1(app.secret, "POST", "/boards", { boards: items })).toMatchObject({ status: 422, body: { error: "unknown_picture", board: "board" } });
      }
    expect((await v1(game.secret, "POST", "/setup", everything({ icon, banner }))).body.saved).toBe(true);
    // A drawing is no banner, and a rule takes none of the three.
    expect((await v1(game.secret, "POST", "/setup", everything({ banner: "crown" }))).status).toBe(400);
    expect((await v1(game.secret, "POST", "/setup", { rules: [{ key: "r", title: "R", on: "go", do: [{ tell: "a" }], icon: "crown" }] })).status).toBe(400);
  });

  it("lose a picture that the desk takes down, on a board as well", async () => {
    const app = await newApp(actor, "Down");
    const { banner } = await wide(ann, app.app.id);
    await v1(app.secret, "POST", "/setup", everything({ banner, description: "Stays." }));
    await call(ann, "PUT", `/api/apps/${app.app.id}/banner`, { banner });
    await takeDown(env, idOf(banner));
    const { body } = await v1(app.secret, "GET", "/catalog");
    expect([body.apps[0].banner, ...has(body).map((one) => [one.banner, one.description])]).toEqual([null, ...KIND_NAMES.map(() => [null, "Stays."])]);
  });
});

describe("a banner", () => {
  it("has one size and its own limit of bytes, is never an SVG, and counts in the same hundred", async () => {
    const app = await newApp(actor, "Wide");
    const at = `/api/apps/${app.app.id}/pictures/banner`;
    for (const [file, error] of [[png(), "picture_size"], [png(1200, 401), "picture_size"], [new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), "not_a_picture"], [new Uint8Array(300 * 1024 + 1), "picture_too_large"]] as const) expect((await call(ann, "POST", at, file)).body.error).toBe(error);
    expect((await call(ann, "POST", app.pictures, png(1200, 400))).body.error).toBe("picture_size");
    await env.DB.batch(Array.from({ length: 99 }, (_, i) => env.DB.prepare("INSERT INTO picture (id, workspace, app, kind, type, bytes, made_by, created) VALUES (?, ?, ?, 'icon', 'image/png', 1, 'x', 1)").bind(`wide-${i}`, actor.workspace, app.app.id)));
    expect(await wide(ann, app.app.id)).toEqual({ banner: expect.stringMatching(/^picture:/) });
    for (const path of [at, app.pictures]) expect((await call(ann, "POST", path, path === at ? png(1200, 400) : png())).body.error).toBe("pictures_full");
    // The folders of the bucket.
    const keys = (await env.FILES.list({ prefix: `studios/${actor.workspace}/apps/${app.app.id}/` })).objects.map(({ key }) => key.split("/")[4]);
    expect(keys).toEqual(["banners"]);
  });

  it("of the app is its own picture, stays while it is used, and only who manages the app sets it", async () => {
    const app = await newApp(actor, "Face");
    const at = `/api/apps/${app.app.id}/banner`;
    const { banner } = await wide(ann, app.app.id);
    expect((await call(ann, "PUT", at, { banner: (await wide(ann, other.app.id)).banner ?? "picture:aaaaaaaaaaaaaaaa" })).body.error).toBe("unknown_picture");
    expect((await call(ann, "PUT", at, { banner: await upload(ann, app) })).body.error).toBe("unknown_picture");
    expect((await call(bob, "PUT", at, { banner })).status).toBe(404);
    expect((await call(ann, "PUT", at, { banner })).body).toEqual({ banner: `/picture/${idOf(banner)}` });
    await cleanUnused(env, Date.now() + 90 * DAY);
    expect(await unused(banner)).toBeNull();
    expect((await v1(app.secret, "GET", "/catalog")).body.apps).toMatchObject([{ app: app.app.id, name: "Face", logo: null, banner: `${SITE}/picture/${idOf(banner)}` }]);
    expect((await call(ann, "DELETE", at)).body).toEqual({ banner: null });
    const test = (await createTestApp(env, actor, await appRow(app.app.id))) as App;
    expect((await call(ann, "PUT", `/api/apps/${test.id}/banner`, { banner })).body.error).toBe("test_app_logo");
  });
});

describe("the embed of a board", () => {
  it("is the same page as before without an icon and a banner, and shows them when they are set", async () => {
    const app = await newApp(actor, "Framed");
    const board = { key: "board", title: "Board", mode: "best", public: true };
    const page = async (query = "") => {
      const res = await worker(`${SITE}/embed/${app.key}/board${query}`);
      return [await res.text(), res.headers.get("Content-Security-Policy")!] as const;
    };
    await v1(app.secret, "POST", "/boards", { boards: [board] });
    const [text, policy] = await page();
    for (const word of ["face", "banner", "<img", "ranking"]) expect(text).not.toContain(word);
    expect(policy).not.toContain("img-src");

    const [icon, { banner }] = [await upload(ann, app), await wide(ann, app.app.id)];
    // The public reads keep an answer for 10 seconds, so each setting has a board of its own.
    await v1(app.secret, "POST", "/boards", { boards: [{ ...board, key: "drawn", icon: "crown" }, { ...board, key: "pictured", icon, banner, description: "Told." }] });
    const open = async (key: string, query = "") => {
      const res = await worker(`${SITE}/embed/${app.key}/${key}${query}`);
      return [await res.text(), res.headers.get("Content-Security-Policy")!] as const;
    };
    expect((await open("drawn"))[0]).toContain('<svg class="face"');
    const [pictured, may] = await open("pictured");
    for (const id of [icon, banner]) expect(pictured).toContain(`src="/picture/${idOf(id)}"`);
    expect(may).toContain("img-src 'self';");
    expect(pictured).not.toContain(" style=");
    // The page around has its own heading then.
    expect((await open("pictured", "?title=0"))[0]).not.toContain("<img");
  });

  it("shows the logo of its own app when the address asks, and nothing broken without one", async () => {
    const app = await newApp(actor, "Marked");
    await v1(app.secret, "POST", "/boards", { boards: [{ key: "board", title: "Board", mode: "best", public: true, page: true }] });
    const open = async (path: string) => {
      const res = await worker(`${SITE}${path}`);
      return { text: await res.text(), policy: res.headers.get("Content-Security-Policy")! };
    };
    const [board, mine] = [`/embed/${app.key}/board`, `/embed/${app.key}/+me`];
    for (const path of [board, mine]) expect((await open(`${path}?logo=1`)).text).not.toMatch(/<header|<img/);
    const logo = (await call(ann, "POST", `/api/apps/${app.app.id}/logo`, png())).body.logo as string;
    expect(logo).toMatch(/^\/picture\//);
    for (const path of [board, `${mine}?sample=1`, mine]) {
      const { text, policy } = await open(`${path}${path.includes("?") ? "&" : "?"}logo=1`);
      expect(text).toContain(`<header><img src="${logo}" alt=""`);
      expect(policy).toContain("img-src 'self';");
      // The same address without it stays as it was, also right after.
      expect((await open(path)).text).not.toContain(logo);
    }
    // One of our drawings is black as a picture, so it stands in the page and takes the accent.
    await call(ann, "POST", `/api/apps/${app.app.id}/logo`, { own: 1 });
    for (const path of [`${board}?logo=1`, `/b/${app.app.id}/board`]) expect((await open(path)).text).toMatch(/<header><svg viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path/);
  });
});

describe("the catalog", () => {
  const open = async (app: { key: string }) => (await worker(`${SITE}/v1/public/${app.key}/catalog`)).text();

  it("marks what is secret, off or not public for the server, and leaves it out for everybody else", async () => {
    const app = await newApp(actor, "Marks");
    const [icon, { banner }] = [await upload(ann, app), await wide(ann, app.app.id)];
    const hush = { title: "Zebra", description: "Zebra text.", icon, banner };
    const setup = {
      boards: [{ key: "open", title: "Open", mode: "best", public: true }, { key: "zebra-board", mode: "best", ...hush }, { key: "zebra-old", mode: "best", public: true, archived: true, ...hush }],
      goals: [goal("seen"), goal("zebra-goal", { ...hush, secret: true }), goal("zebra-off", { ...hush, off: true })],
      counters: [{ key: "zebra-counter", ...hush, secret: true }],
      // The player's own progress names their league as before, also one whose group is not public.
      leagues: [{ key: "own-league", title: "Own", on: "go", tiers: ["One", "Two"] }],
    };
    expect((await v1(app.secret, "POST", "/setup", setup)).body.saved).toBe(true);
    const all = has((await v1(app.secret, "GET", "/catalog")).body);
    expect(all.map(({ key, off, secret, public: shown }: any) => [key, off, secret, shown])).toEqual([
      ["open", false, undefined, true], ["zebra-board", false, undefined, false], ["zebra-old", true, undefined, true],
      ["seen", false, false, undefined], ["zebra-goal", false, true, undefined], ["zebra-off", true, false, undefined],
      ["zebra-counter", false, true, undefined], ["own-league", false, undefined, false],
    ]);
    const token = { headers: { Authorization: `Bearer ${sealPlayer(app.app.id, "p1", 60).token}` } };
    await v1(app.secret, "POST", "/events", { player: "p1", occurred_at: new Date().toISOString(), actions: [{ name: "other" }] }, { "Idempotency-Key": "marks" });
    const texts = [await open(app), await (await worker(`${SITE}/v1/public/${app.key}/catalog`, token)).text(), await (await worker(`${SITE}/v1/public/${app.key}/progress`, token)).text()];
    for (const text of texts) for (const word of ["ebra", idOf(icon), idOf(banner), app.app.id]) expect(text).not.toContain(word);
    expect(has(JSON.parse(texts[0]!)).map(({ key }) => key)).toEqual(["open", "seen"]);
    for (const text of texts.slice(0, 2)) expect(text).not.toMatch(/"(off|secret|public)":/);
  });

  it("shows another app only while that one names this app, only what is public in it, and never across studios or into a test app", async () => {
    const [menu, yes, no] = [await newApp(actor, "Menu"), await newApp(actor, "Said yes"), await newApp(actor, "Said nothing")];
    const far = await newApp(bobs, "Far away");
    const { banner } = await wide(ann, yes.app.id);
    await call(ann, "PUT", `/api/apps/${yes.app.id}/banner`, { banner });
    await call(ann, "POST", `/api/apps/${yes.app.id}/logo`, { own: 1 });
    for (const app of [menu, yes, no, far]) await v1(app.secret, "POST", "/setup", { boards: [{ key: "open", title: "Open", mode: "best", public: true }, { key: "closed", title: "Closed", mode: "best" }], goals: [goal("hush", { secret: true })] });
    const read = async (app = menu) => (await v1(app.secret, "GET", "/catalog?apps=all")).body.apps as { app: string; name: string; has: { key: string }[] }[];
    const names = async (app = menu) => (await read(app)).map(({ name }) => name);
    expect(await names()).toEqual(["Menu"]);

    expect((await v1(yes.secret, "POST", "/setup", { studio_from: [menu.app.id] })).body.saved).toBe(true);
    expect(await read()).toMatchObject([{ name: "Menu", has: [{ key: "open" }, { key: "closed" }, { key: "hush" }] }, { app: yes.app.id, name: "Said yes", logo: `${SITE}/icons/moon-stars.svg`, banner: `${SITE}/picture/${idOf(banner)}`, has: [{ key: "open" }] }]);
    const text = (await v1(menu.secret, "GET", "/catalog?apps=all")).text;
    for (const word of [no.app.id, "Said nothing", far.app.id, "Far away"]) expect(text).not.toContain(word);
    // It goes one way, not without asking for it, and not with a public key.
    expect(await names(yes)).toEqual(["Said yes"]);
    expect((await v1(menu.secret, "GET", "/catalog")).body.apps).toHaveLength(1);
    expect((await worker(`${SITE}/v1/public/${menu.key}/catalog?apps=all`)).status).toBe(400);

    // Another studio cannot give the right, and a list that names the app of another studio by a trick gives nothing either.
    expect((await v1(far.secret, "POST", "/setup", { studio_from: [menu.app.id] })).body.error).toBe("unknown_app");
    await runInDurableObject(appObject(env, far.app), ({ store }) => store.all("UPDATE meta SET studio_from = ?", JSON.stringify([menu.app.id])));
    expect(await names()).toEqual(["Menu", "Said yes"]);
    const test = (await createTestApp(env, actor, await appRow(menu.app.id))) as App;
    const secret = await secretFor(actor, test);
    expect((await v1(secret, "GET", "/catalog?apps=all")).body.apps).toHaveLength(1);

    // An app that is stopped, and a right that is taken back, end at once.
    await run("UPDATE app SET status = 'suspended' WHERE id = ?", yes.app.id);
    expect(await names()).toEqual(["Menu"]);
    await run("UPDATE app SET status = 'live' WHERE id = ?", yes.app.id);
    expect(await names()).toEqual(["Menu", "Said yes"]);
    await v1(yes.secret, "POST", "/setup", { studio_from: [] });
    expect(await names()).toEqual(["Menu"]);
  });
});
