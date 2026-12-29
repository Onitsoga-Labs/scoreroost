import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { createTables } from "../worker/app-object/schema";
import type { Store } from "../worker/app-object/store";
import type { Actor } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import type { PlayerList, PlayersFound, Stats } from "../worker/contract";
import { saveProfile } from "../worker/profile";
import { lookChange, mergeGuest, playersAsked, profile, way } from "../worker/schemas";
import { Person, api, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";

/* Who signed in, as the developer's server says it, and who only opened the game: worker/app-object/ways.ts. */

/** A Wednesday, far ahead, or the real alarm would run in the middle of a test. */
const NOON = "2041-05-15T12:00:00Z";
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterAll(() => vi.useRealTimers());
const at = (time: string) => vi.setSystemTime(Date.parse(time));

async function newApp(workspace: string, by?: Actor) {
  at(NOON);
  const actor: Actor = by ?? { user: `owner of ${workspace}`, workspace, role: "owner" };
  if (!by) await madeStudio(workspace);
  return { ...(await liveApp(actor)), actor };
}
type Made = Awaited<ReturnType<typeof newApp>>;

let keys = 0;
const v1 = async ({ secret }: Pick<Made, "secret">, method: string, path: string, body?: object, key = `k-${++keys}`) => {
  const res = await worker(`${env.AUTH_ORIGIN}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": key }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};
const OK = { status: 200, body: { ok: true } };
const tells = (made: Made, player: string, more: object) => v1(made, "PUT", `/players/${player}`, { occurred_at: new Date().toISOString(), ...more });
const plays = (made: Made, player: string, more: object = {}) => v1(made, "POST", "/events", { player, occurred_at: new Date().toISOString(), actions: [{ name: "go" }], ...more });
const merges = (made: Made, player: string, guest: string, more: object = {}) => v1(made, "POST", `/players/${player}/merge`, { guest, ...more });
const inside = <T>({ app }: Pick<Made, "app">, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store) as any) as Promise<T>;
const saidOf = (made: Made) => inside(made, (store) => store.all("SELECT external_id AS player, way, since FROM said_sign_in JOIN player ON number = player ORDER BY 1, 2").map((row) => Object.values(row)));
const oldOf = (made: Made) => inside(made, (store) => store.all("SELECT hash, external_id AS player, until FROM former_id JOIN player ON number = player ORDER BY 2").map((row) => Object.values(row)));
const gone = (made: Made, player: string) => v1(made, "DELETE", `/players/${player}?occurred_at=${new Date().toISOString()}`);
/** All that a call about a player could have changed. The count of the calls is not in it: a read costs that too. */
const usedOf = (made: Made) => inside(made, (store) => [store.today(store.now()).events, ...["player", "said_sign_in", "former_id", "player_source", "source_day", "event_log"].map((table) => store.all(`SELECT * FROM ${table}`))]);
const personOf = async (made: Made, player: string) => (await v1(made, "GET", `/players/${player}`)).body;
const listOf = (made: Made, by?: any, source?: string) => appObject(env, made.app).players(50, undefined, source, by) as unknown as Promise<PlayerList>;
const ids = ({ players }: PlayerList | PlayersFound) => players.map(({ player }) => player);
const now = () => Date.now();

describe("what a server says about a sign-in", () => {
  it("shows the player as signed in with each way, once, and null takes it back", async () => {
    const made = await newApp("says");
    await plays(made, "ann");
    expect((await listOf(made)).players[0]).not.toHaveProperty("signs_in_with");
    expect(await tells(made, "ann", { signed_in_with: "play_games" })).toEqual(OK);
    at("2041-05-16T12:00:00Z");
    for (const by of ["play_games", "other"]) expect(await tells(made, "ann", { signed_in_with: by })).toEqual(OK);
    expect(await saidOf(made)).toEqual([["ann", "other", now()], ["ann", "play_games", Date.parse(NOON)]]);
    expect((await listOf(made)).players[0]!.signs_in_with).toEqual(["play_games", "other"]);
    expect(await personOf(made, "ann")).toMatchObject({ said_sign_ins: [{ signed_in_with: "play_games", since: "2041-05-15T12:00:00.000Z" }, { signed_in_with: "other" }] });
    // It is no sign-in of ours, so nothing that acts on one sees it.
    expect(await inside(made, (store) => store.all("SELECT provider FROM player"))).toEqual([{ provider: null }]);
    expect(await personOf(made, "ann")).not.toHaveProperty("signed_in_with");
    expect(await tells(made, "ann", { signed_in_with: null })).toEqual(OK);
    expect(await saidOf(made)).toEqual([]);
    expect((await listOf(made)).players[0]).not.toHaveProperty("signs_in_with");
  });

  it("writes nothing and is no event when it is known", async () => {
    const made = await newApp("known");
    const used = () => usedOf(made);
    await tells(made, "ann", { signed_in_with: "google", platform: "ios" });
    const before = await used();
    for (const more of [{ signed_in_with: "google" }, { signed_in_with: "google", platform: "ios" }]) expect(await tells(made, "ann", more)).toEqual(OK);
    expect(await used()).toEqual(before);
    await tells(made, "ann", { signed_in_with: null });
    const without = await used();
    expect(without).not.toEqual(before);
    await tells(made, "ann", { signed_in_with: null });
    expect(await used()).toEqual(without);
  });

  it("makes a guest of the server a player who is none, so nobody deletes them early", async () => {
    const made = await newApp("no guest");
    await plays(made, "g1", { guest: true });
    expect(await personOf(made, "g1")).toMatchObject({ guest: true });
    await tells(made, "g1", { signed_in_with: "email" });
    expect(await personOf(made, "g1")).toMatchObject({ without_sign_in_until: "2041-05-15T12:00:00.000Z", said_sign_ins: [{ signed_in_with: "email" }] });
    expect(await inside(made, (store) => store.all("SELECT guest FROM player"))).toEqual([{ guest: 0 }]);
  });

  it("comes from a full key only", async () => {
    const made = await newApp("small keys");
    await plays(made, "ann");
    for (const kind of ["send", "read"] as const) {
      const secret = await secretFor(made.actor, made.app, kind);
      expect((await tells({ ...made, secret }, "ann", { signed_in_with: "google" })).status, kind).toBe(403);
      expect((await tells({ ...made, secret }, "ann", { opened: true })).status, kind).toBe(403);
      expect((await tells({ ...made, secret }, "ann", { name: null, signed_in_with: "google" })).status, kind).toBe(403);
    }
    expect(await saidOf(made)).toEqual([]);
  });

  it("takes only the ways on the list", () => {
    const sent = { occurred_at: NOON };
    for (const one of [...way.options, null]) expect([lookChange.safeParse({ ...sent, signed_in_with: one }).success, mergeGuest.safeParse({ guest: "g", signed_in_with: one }).success], String(one)).toEqual([true, true]);
    for (const wrong of ["Google", "facebook", "", true, ["google"]]) expect(lookChange.safeParse({ ...sent, signed_in_with: wrong }).success, String(wrong)).toBe(false);
    for (const wrong of [false, null, 1, "true"]) expect(lookChange.safeParse({ ...sent, opened: wrong }).success, String(wrong)).toBe(false);
    expect(lookChange.safeParse(sent).success).toBe(false);
    for (const by of ["yes", "no", ...way.options]) expect(playersAsked.safeParse({ signed_in: by }).success, by).toBe(true);
    for (const wrong of ["", "true", "facebook"]) expect(playersAsked.safeParse({ signed_in: wrong }).success, wrong).toBe(false);
    expect(playersAsked.safeParse({ signed_in: "yes", played: "today" }).success).toBe(false);
  });
});

describe("a player who only opened the game", () => {
  it("is there, counts once a day, also for the source, and moves nothing", async () => {
    const made = await newApp("opened");
    await v1(made, "POST", "/setup", { streaks: [{ key: "days", title: "Days", on: "go" }] });
    const used = () => usedOf(made);
    const open = () => tells(made, "ann", { opened: true, platform: "ios" });
    expect(await open()).toEqual(OK);
    const once = await used();
    for (let i = 0; i < 3; i++) expect(await open()).toEqual(OK);
    expect(await used()).toEqual(once);
    const read = async () => (await v1(made, "GET", "/stats?days=30")).body as Stats;
    const first = await read();
    expect([first.active, first.span, first.actions]).toMatchObject([{ today: 1, week: 1, month: 1 }, { new: 1, returning: 0 }, []]);
    expect(first.sources).toMatchObject([{ source: "ios", active: { today: 1 }, new: 1, returning: 0 }]);
    expect(await personOf(made, "ann")).toMatchObject({ last_day: "2041-05-15", entries: [], event_keys: [] });
    expect(await inside(made, (store) => store.all("SELECT 1 FROM streak"))).toEqual([]);

    at("2041-05-16T12:00:00Z");
    await open();
    expect((await read()).active).toMatchObject({ today: 1, week: 1, month: 1 });
    // They are no new player on another platform a day later.
    await tells(made, "ann", { opened: true, platform: "web" });
    const web = (await read()).sources!.find(({ source }) => source === "web")!;
    expect([web.new, web.active.today]).toEqual([0, 1]);
  });

  it("can still be marked as a guest by the first event, and not after a sign-in", async () => {
    const made = await newApp("opened guest");
    const guestOf = (player: string) => inside(made, (store) => store.all("SELECT guest FROM player WHERE external_id = ?", player)[0]!.guest);
    await tells(made, "g1", { opened: true });
    await plays(made, "g1", { guest: true });
    expect(await guestOf("g1")).toBe(1);
    await tells(made, "g2", { opened: true, signed_in_with: "apple" });
    await plays(made, "g2", { guest: true });
    expect(await guestOf("g2")).toBe(0);
    await plays(made, "g3");
    await plays(made, "g3", { guest: true });
    expect(await guestOf("g3")).toBe(0);
    // Or with the open itself, so that they can be merged before they have played.
    for (const [who, sent, guest] of [["g4", { opened: true }, 0], ["g4", { opened: true, guest: true }, 1], ["g4", { opened: true, guest: true }, 1], ["g3", { opened: true, guest: true }, 0], ["g5", { opened: true, guest: true, signed_in_with: "google" }, 0]] as const) {
      expect((await tells(made, who, sent)).status).toBe(200);
      expect(await guestOf(who), who).toBe(guest);
    }
    expect(lookChange.safeParse({ guest: true, look: {}, occurred_at: new Date().toISOString() }).success).toBe(false);
  });

  it("is refused where a look is: too old, stopped, only kept or deleted", async () => {
    const made = await newApp("opened refused");
    expect((await tells(made, "ann", { opened: true, occurred_at: "2041-05-01T12:00:00Z" })).body.error).toBe("too_old");
    await tells(made, "ann", { opened: true });
    expect((await gone(made, "ann")).status).toBe(200);
    expect((await tells(made, "ann", { opened: true })).body.error).toBe("deleted");
    expect((await listOf(made)).players).toEqual([]);
  });
});

describe("one person before and after the sign-in", () => {
  it("stays one player, is found by the old id, and the id itself is stored nowhere", async () => {
    const made = await newApp("merge");
    await plays(made, "guest-old-7", { guest: true });
    at("2041-05-17T12:00:00Z");
    expect((await merges(made, "u1", "guest-old-7", { signed_in_with: "play_games" })).status).toBe(200);
    const person = await personOf(made, "u1");
    expect(person).toMatchObject({ first_event_at: "2041-05-15T12:00:00.000Z", said_sign_ins: [{ signed_in_with: "play_games" }], without_sign_in_until: "2041-05-17T12:00:00.000Z" });
    expect(JSON.stringify(person)).not.toContain("guest-old-7");
    const object = appObject(env, made.app);
    expect(await object.findPlayers("player", "guest-old-7")).toMatchObject({ players: [{ player: "u1", signs_in_with: ["play_games"] }], more: false, old_id: true });
    for (const wrong of ["guest-old", "guest-old-77"]) expect(await object.findPlayers("player", wrong), wrong).toEqual({ players: [], more: false });
    const [[hash]] = (await oldOf(made)) as [[string]];
    expect(hash).not.toContain("guest");
    expect(await inside(made, (store) => JSON.stringify([store.all("SELECT * FROM said_sign_in"), store.all("SELECT * FROM former_id"), store.all("SELECT * FROM merged")]))).not.toContain("guest-old-7");

    // Deleting the player takes both with them.
    expect((await gone(made, "u1")).status).toBe(200);
    expect(await inside(made, (store) => [store.all("SELECT * FROM said_sign_in"), store.all("SELECT * FROM former_id")])).toEqual([[], []]);
  });

  it("keeps the first time of each way, and the older ids of both", async () => {
    const made = await newApp("chain");
    await plays(made, "a", { guest: true });
    await merges(made, "b", "a", { signed_in_with: "google" });
    at("2041-05-16T12:00:00Z");
    await tells(made, "c", { signed_in_with: "google" });
    await tells(made, "c", { signed_in_with: "steam" });
    expect((await merges(made, "c", "b", { any: true })).status).toBe(200);
    expect(await saidOf(made)).toEqual([["c", "google", Date.parse(NOON)], ["c", "steam", now()]]);
    expect(await personOf(made, "c")).toMatchObject({ without_sign_in_until: "2041-05-15T12:00:00.000Z" });
    expect(await appObject(env, made.app).findPlayers("player", "a")).toMatchObject({ players: [{ player: "c" }], old_id: true });
  });

  it("doesn't say that somebody signed in when no one said so", async () => {
    const made = await newApp("no word");
    await plays(made, "a", { guest: true });
    await merges(made, "b", "a");
    expect(await personOf(made, "b")).not.toHaveProperty("without_sign_in_until");
    expect((await listOf(made, "no")).players).toHaveLength(1);
  });

  it("comes back with the nightly copy, and the hash is in no export", async () => {
    const made = await newApp("copy");
    await plays(made, "a", { guest: true });
    await merges(made, "b", "a", { signed_in_with: "google" });
    const before = [await saidOf(made), await oldOf(made)];
    const lines = async (nightly: boolean) => (await appObject(env, made.app).exportPart(null, nightly)).lines.filter((line) => line.includes("signed_in_of"));
    const [[hash]] = before[1] as [[string]];
    const own = await lines(false);
    expect(own).toEqual([JSON.stringify({ signed_in_of: "b", said: [["google", "2041-05-15T12:00:00.000Z"]], without_sign_in_until: "2041-05-15T12:00:00.000Z" })]);
    expect((await lines(true)).join()).toContain(hash);

    await backUp(env, now());
    // Said and merged after the copy: a merge is made again, with what it said.
    at("2041-05-16T12:00:00Z");
    await plays(made, "late", { guest: true });
    await inside(made, (store) => store.change(store.now(), () => store.all("DELETE FROM said_sign_in")));
    await restoreApp(env, made.app, "2041-05-15");
    expect([await saidOf(made), await oldOf(made)]).toEqual(before);
  });
});

describe("the lists of players", () => {
  it("can be read by who signed in, with the source, and count both kinds", async () => {
    const owner = new Person("ways@example.com");
    await owner.signIn();
    const user = await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(owner.email).first<string>("id");
    const made = await newApp("way lists", await studioOf(env.DB, user!));
    const page = (path: string, body?: object) => api(`/api/apps/${made.app.id}`)(owner, body ? "POST" : "GET", path, body);
    await v1(made, "POST", "/setup", { counters: [{ key: "keys", title: "Keys" }], segments: [{ key: "all", title: "All", when: ["player.days_known", ">=", 0] }] });
    for (const [player, platform, by] of [["ann", "ios", "apple"], ["bob", "web", undefined], ["cat", "ios", undefined], ["dan", "web", "play_games"]] as const) {
      await plays(made, player, { platform });
      if (by) await tells(made, player, { signed_in_with: by });
    }
    // A sign-in of ours counts too.
    await inside(made, (store) => store.change(store.now(), () => store.all("UPDATE player SET provider = 'steam' WHERE external_id = 'bob'")));
    const all = (await page("/players")).body as PlayerList;
    expect([all.counts, all.ways]).toEqual([{ total: 4, new_today: 4, signed_in: 3, not_signed_in: 1 }, ["apple", "play_games", "steam"]]);
    for (const list of ["/players", "/segments/all/players"]) {
      const of = async (query: string) => ids((await page(`${list}?${query}`)).body);
      expect(await of("signed_in=yes"), list).toEqual(["dan", "bob", "ann"]);
      expect(await of("signed_in=no"), list).toEqual(["cat"]);
      expect(await of("signed_in=steam"), list).toEqual(["bob"]);
      expect(await of("signed_in=google"), list).toEqual([]);
      expect(await of("signed_in=yes&source=ios"), list).toEqual(["ann"]);
      const first = (await page(`${list}?signed_in=yes&limit=2`)).body;
      expect([ids(first), ids((await page(`${list}?signed_in=yes&limit=2&from=${first.next}`)).body)], list).toEqual([["dan", "bob"], ["ann"]]);
      expect((await page(`${list}?signed_in=maybe`)).status).toBe(400);
      expect((await page(`${list}?from=3`)).body).not.toHaveProperty("ways");
    }
    expect((await page("/players?signed_in=yes&played=today")).status).toBe(400);
    expect((await page("/players?source=ios")).body.counts).toEqual({ total: 2, new_today: 2, signed_in: 1, not_signed_in: 1 });
  });

  it("find by a beginning, first the whole id, and an older id before other beginnings", async () => {
    const made = await newApp("beginnings");
    await plays(made, "u_1", { guest: true });
    await merges(made, "z", "u_1");
    for (const player of ["u_10", "u_11"]) await plays(made, player);
    const find = async (text: string) => (await appObject(env, made.app).findPlayers("player", text)) as PlayersFound;
    expect(ids(await find("u_1"))).toEqual(["z"]);
    expect(ids(await find("u_10"))).toEqual(["u_10"]);
    expect(ids(await find("u_")).sort()).toEqual(["u_10", "u_11"]);
  });
});

describe("an app made for children", () => {
  const young = (made: Made, for_children: boolean) => saveProfile(env, made.actor, { ...made.app, room: { ...made.app.room, rows: 0 } }, profile.parse({ type: "game", name: "Nest", for_children }) as never);

  it("refuses an open and saves nothing of the call, and leaves a sign-in out", async () => {
    const made = await newApp("young");
    await young(made, true);
    expect(await tells(made, "ann", { opened: true, look: { hat: 1 } })).toMatchObject({ status: 409, body: { error: "not_for_children", features: ["opened"] } });
    expect((await listOf(made)).players).toEqual([]);
    expect((await tells(made, "ann", { look: { hat: 1 }, signed_in_with: "google" })).status).toBe(200);
    await plays(made, "bob", { guest: true });
    expect((await merges(made, "ann", "bob", { signed_in_with: "google" })).status).toBe(200);
    expect(await saidOf(made)).toEqual([]);
  });

  it("hides what was there at once, and the clean-up deletes it", async () => {
    const made = await newApp("grew young");
    await plays(made, "ann");
    await tells(made, "ann", { signed_in_with: "google" });
    await young(made, true);
    expect((await listOf(made)).counts).toMatchObject({ signed_in: 0, not_signed_in: 1 });
    expect((await listOf(made, "google")).players).toEqual([]);
    expect(await personOf(made, "ann")).not.toHaveProperty("said_sign_ins");
    expect(await inside(made, (store) => store.all("SELECT * FROM said_sign_in"))).toHaveLength(1);
    await inside(made, (store) => (store.all("UPDATE meta SET cleaned = NULL"), clean(store, store.now(), null, 1e6)));
    expect(await inside(made, (store) => store.all("SELECT * FROM said_sign_in"))).toEqual([]);
  });
});

it("works in an app from before, and loses nothing", async () => {
  const made = await newApp("from before");
  await v1(made, "POST", "/boards", { boards: [{ key: "daily", title: "Daily" }] });
  await v1(made, "POST", "/events", { player: "ann", occurred_at: NOON, scores: [{ board: "daily", score: 7 }], platform: "ios" });
  const dump = () => inside(made, (store) => [store.all("SELECT * FROM player"), store.all("SELECT * FROM entry"), store.all("SELECT * FROM player_source")]);
  const before = await dump();
  await runInDurableObject(appObject(env, made.app), (_, state) => {
    state.storage.sql.exec("DROP TABLE said_sign_in; DROP TABLE former_id");
    createTables(state.storage); // As at each start of the object.
  });
  expect(await dump()).toEqual(before);
  expect(await tells(made, "ann", { signed_in_with: "google", opened: true, platform: "ios" })).toEqual(OK);
  expect((await listOf(made, "google")).players).toMatchObject([{ player: "ann", signs_in_with: ["google"] }]);
});
