import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, inject, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { DAY, dateOf } from "../worker/app-object/day";
import { restorePart } from "../worker/app-object/export";
import { stepOf } from "../worker/app-object/schema";
import type { Store } from "../worker/app-object/store";
import type { Actor, App } from "../worker/apps";
import { APP_TABLES, D1_TABLES } from "../worker/end-dates";
import { runJob } from "../worker/jobs";
import { erasePlayer } from "../worker/players";
import { restoreRules } from "../worker/restore-rules";
import { type Provider, setup as setupSchema } from "../worker/schemas";
import { saveSteamKey } from "../worker/sign-in-ids";
import { Person, SITE, liveApp, secretFor, studioOf, worker } from "./agent";
import type { Loaded } from "./node";
import { appNow, room } from "./room";

/*
 * One app that uses everything, its copy of the night, and what is there after that copy was loaded back: docs/RESTORE.md.
 * Each table of an app has an answer in ANSWERS. A new table fails here until somebody says what a restore does with it. All people, ids and keys are made up.
 */

const NOW = Date.parse("2027-01-06T12:00:00Z"); // A Wednesday. The clock stands still, so no alarm runs in between.
const HOUR = 3_600_000;
const LOTS = room(1e9);
const STEAM = "https://partner.steam-api.com/";
const KEY = "0123456789abcdef0123456789ABCDEF"; // Made up.
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM verification").run(); // How many apps an owner made today is counted here.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) =>
    String(input) === inject("loader") ? real(input, init) : String(input).startsWith(`${STEAM}ISteamLeaderboards/GetLeaderboardsForGame/v2/?`) ? Response.json({ response: { result: 1, leaderboards: [{ id: 7001, name: "Best" }] } }) : new Response(null, { status: 503 }),
  );
});
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const said = async (res: Response) => ({ status: res.status, body: (await res.json()) as any });
const good = async (res: Promise<Response>) => {
  const { status, body } = await said(await res);
  expect([status, body.error, body.message]).toEqual([200, undefined, undefined]);
  return body;
};
const page = (who: Person, method: string, path: string, body?: object) => who.open(`${SITE}/api${path}`, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body && JSON.stringify(body) });
const v1 = (secret: string, method: string, path: string, body?: object) =>
  worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": randomBytes(8).toString("hex") }, body: body && JSON.stringify(body) });

/* ---- What is in an app, by the names of things and not by our numbers, which are others after a restore ---- */

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
/** The same text for the same row, in whatever order its settings were saved. */
const textOf = (row: Row) => JSON.stringify(row, (_, value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));
const sorted = (rows: Row[]) => [...rows].sort((a, b) => (textOf(a) < textOf(b) ? -1 : 1));
/** Which column of a table is the number of something. */
const NUMBERS: Record<string, Record<string, "player" | "board" | "rule" | "mechanic" | "extra" | "team">> = {
  player: { number: "player" }, entry: { player: "player", board: "board" }, recent: { player: "player", board: "board" }, waiting_score: { player: "player", board: "board" }, tally: { board: "board" }, tally_tie: { board: "board" }, event_key: { player: "player" },
  streak: { player: "player", rule: "rule" }, balance: { player: "player", rule: "rule" }, ledger: { player: "player", rule: "rule" }, flow: { rule: "rule" }, progress: { player: "player", rule: "rule" }, shared: { rule: "rule" }, rare: { rule: "rule" },
  counter: { player: "player", counter: "mechanic" }, ran: { player: "player", rule: "mechanic" }, trial: { rule: "mechanic" }, seat: { player: "player", league: "mechanic" }, rank: { player: "player", league: "mechanic" },
  segment_size: { segment: "extra" }, save: { player: "player" }, run: { player: "player", board: "board" }, move_code: { player: "player" }, player_code: { player: "player" }, bond: { player: "player", other: "player" }, joined_sign_in: { player: "player" },
  passkey: { player: "player" }, passkey_ask: { player: "player" }, steam_player: { player: "player" }, feedback: { player: "player" }, name_check: { number: "player" },
  team: { number: "team" }, team_member: { player: "player", team: "team" }, team_part: { player: "player", team: "team", board: "board" }, team_score: { team: "team", board: "board" }, team_goal: { team: "team", rule: "rule" },
};
const tablesOf = (app: App): Promise<Tables> =>
  runInDurableObject(appObject(env, app), ({ store }) => {
    const names = (query: string) => new Map(store.all<{ id: number; name: string }>(query).map(({ id, name }) => [id, name]));
    const of = {
      player: names("SELECT number AS id, external_id AS name FROM player"), team: names("SELECT number AS id, external_id AS name FROM team"), board: names("SELECT id, key AS name FROM board"),
      rule: names("SELECT id, kind || ' ' || key AS name FROM rule"), mechanic: names("SELECT id, kind || ' ' || key AS name FROM mechanic"), extra: names("SELECT id, kind || ' ' || key AS name FROM extra"),
    };
    const nameOf = (kind: keyof typeof of, id: number) => {
      const name = of[kind].get(Math.abs(id));
      if (name === undefined && id !== 0) throw new Error(`A row names a ${kind} that is not there: ${id}`);
      return (id < 0 ? "hidden " : "") + (name ?? "everyone");
    };
    const all: Tables = {};
    for (const { name: table } of store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'")) {
      all[table] = sorted(
        store.all(`SELECT * FROM ${table}`).map((row) => {
          const said: Row = {};
          for (const [column, value] of Object.entries(row)) {
            const kind = NUMBERS[table]?.[column];
            if (column === "id" && typeof value === "number") continue; // Our own number of a thing that has a key.
            said[column] = kind && value !== null ? nameOf(kind, value as number) : column.endsWith("_json") && value !== null ? JSON.parse(value as string) : value;
          }
          if (table === "timer") {
            const [id, rest] = (row.ref as string).split(":") as [string, string];
            said.ref = row.kind === "streak" ? `${nameOf("rule", Number(id))}:${nameOf("player", Number(rest))}` : row.kind === "window" ? nameOf("board", Number(id)) : `${nameOf("board", Number(id))}:${rest}`;
          }
          return said;
        }),
      );
    }
    return all;
  });

/* ---- The app that uses everything ---- */

const proofOf = (id: string, provider: Provider = "google", steam?: string) => ({ id: `pl_${id.padEnd(32, "x")}`, provider, nonce: randomBytes(8).toString("hex"), ends: Date.now() + HOUR, ...(steam && { steam }) });
const day = (ago: number) => dateOf(NOW - ago * DAY);
const WIDE = { opens_before: 10080, closes_after: 10080 };
const BOARDS = [
  { key: "best", mode: "best", public: true, page: true, unusual: 4, segment: true, steam: 7001, description: "The best of all time", icon: "trophy" },
  { key: "daily", mode: "first", period: "day", segment: true, ...WIDE },
  { key: "fastest", mode: "best", order: "low", period: "week", ties: "tiebreak", tiebreak_order: "high", ...WIDE },
  { key: "latest", mode: "latest", list_from: 10, buckets: true },
  { key: "row", mode: "latest", period: "day", one_period: true, ...WIDE },
  { key: "sum", mode: "total", period: "month", ties: "tiebreak", teams: true, prizes: [{ to: 3, currency: "coins", amount: 5 }], ...WIDE },
  { key: "season", mode: "total", order: "low", period: "season", season_start: day(20), season_days: 7, ...WIDE },
  { key: "once", mode: "best", period: "once", starts: new Date(NOW - DAY).toISOString(), ends: new Date(NOW + DAY).toISOString() },
  { key: "shut", mode: "best", public: true },
  { key: "arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true, signed: true, proof: true },
  { key: "hot", mode: "best", period: "last_24_hours", public: true, segment: true, ties: "tiebreak" },
  { key: "warm", mode: "total", period: "last_7_days", order: "low" },
];
/** Of the boards for the last hours or days: how long a slot is, and how many are back. */
const WINDOWS: Record<string, [size: number, back: number]> = { hot: [HOUR, 24], warm: [6 * HOUR, 28] };
const ofWindow = (row: Row) => (row.board as string).replace("hidden ", "") in WINDOWS;
const firstOf = (board: string) => Math.floor(Date.now() / WINDOWS[board]![0]) - WINDOWS[board]![1];
/** The entries that the slots make: the best one, or their sum with the rest of the newest. All results of a test fit in a number. */
const workedOut = (after: Tables) =>
  [...Map.groupBy(after.recent!, ({ board, player }) => `${board} ${player}`).values()].map((rows) => {
    const [first] = [...rows].sort((a, b) => (a.board === "hot" ? (b.score as number) - (a.score as number) || (b.tiebreak as number) - (a.tiebreak as number) : (b.occurred as number) - (a.occurred as number)));
    const { slot: _, ...row } = first!;
    const all = (name: string) => rows.reduce((n, one) => n + (one[name] as number), 0);
    return { ...row, period: "", version: null, board: pool(row.board as string, after.player!, row.player), ...(row.board === "warm" && { score: all("score"), tiebreak: all("tiebreak") }) };
  });
/** With these the players of a sign-in page that is off prove who they are, on the page that deletes. */
const DELETE_WITH = { apple: "com.example.game", google: "1234567890.apps.googleusercontent.com" };
const setupOf = (sister: string) => ({
  boards: BOARDS.map((one) => ({ title: `Board ${one.key}`, ...one })),
  currencies: [{ key: "coins", title: "Coins", earn: [{ on: "won", each: 5 }], levels: { first: 10, growth: 50 } }],
  streaks: [{ key: "days", title: "Days", on: "won", freezes: { start: 1, max: 3 }, warn_before: 60 }],
  goals: [
    { key: "wins", title: "Wins", steps: [{ on: "won", count: 10 }], levels: [1, 5, 10], gives: [{ currency: "coins", amount: 2 }], steam: ["WIN_1", "WIN_5", "WIN_10"] },
    { key: "together", title: "Together", steps: [{ on: "won", count: 1000 }], for: "everyone" },
    { key: "team", title: "Team", steps: [{ on: "won", count: 100 }], for: "team" },
    ...["one", "two", "three", "four"].map((key) => ({ key: `quest-${key}`, title: key, steps: [{ on: "won", count: 2 }], resets: "day", daily_draw: true })),
  ],
  counters: [{ key: "gems", title: "Gems", start: 3 }, { key: "all", title: "All", for: "everyone", public: true }, { key: "energy", title: "Energy", start: 5, least: 0, most: 10, refill: { amount: 1, every_seconds: 600 } }],
  rules: [
    { key: "gift", title: "Gift", on: "won", once: "ever", do: [{ add: "gems", amount: 4 }] },
    { key: "count", title: "Count", on: "won", do: [{ add: "all", amount: 1 }] },
    { key: "tried", title: "Tried", on: "won", trial: true, once: "day", do: [{ add: "gems", amount: 9 }] },
    { key: "send", title: "Send", on: "sent", do: [{ act: "won", amount: 1, app: sister }] },
  ],
  leagues: [{ key: "week", title: "Week", on: "won", tiers: ["Bronze", "Silver"], size: 10, up: 1, down: 1, public: true }],
  segments: [{ key: "rich", title: "Rich", when: ["balance.coins", ">=", 5] }, { key: "calm", title: "Calm", when: ["player.days_known", ">=", 0] }],
  config: [{ key: "speed", value: { x: 1 }, note: "How fast", for: [{ segment: "rich", value: { x: 2 } }] }, { key: "leaked", value: "not for long" }],
  guest_days: 60, daily_draw_size: 2, quiet_days: 700, feedback_days: 100, ledger_days: 300, log_days: 5,
  names: { from: "everyone", refuse: ["rude"] },
  show_platforms: true, feedback: true, friends: "open", online: true,
  privacy_url: "https://game.example/privacy", unique_visitors: true,
  sign_in: { email: true, contact: "help@game.example", delete_with: DELETE_WITH }, checks: { feedback: true, calls: true },
  check_config: { names: { refuse_from: 0.95 }, texts: { advert: "Sells something" } },
  saves: { from: "game" }, teams: { size: 5 }, studio_from: [sister],
});

let games = 0;
async function everything() {
  const owner = new Person("owner@scoreroost.test"); // Who has the desk.
  await owner.signIn();
  const actor: Actor = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(owner.email).first<string>("id"))!);
  const { app: made, secret, key } = await liveApp(actor, { name: `Everything ${++games}` });
  const sister = (await liveApp(actor, { name: `Sister ${games}` })).app;
  const kids = await liveApp(actor, { name: `Kids ${games}` });
  const app = await appNow(made.id);
  await env.DB.prepare("UPDATE workspace SET player_mail = 1 WHERE id = ?").bind(actor.workspace).run(); // It may send codes to players.
  await env.DB.prepare("DELETE FROM steam_app").run(); // One Steam app for one of ours.
  expect(await saveSteamKey(env, actor, 480, KEY)).toBeNull();
  await good(page(owner, "PUT", `/apps/${app.id}/steam`, { app_id: 480 }));
  await good(page(owner, "PUT", `/apps/${app.id}/limits`, { limits: { rows_written: 900_000 } }));
  await good(v1(secret, "POST", "/setup", setupOf(sister.id)));
  await good(v1(kids.secret, "PUT", "/profile", { type: "game", name: "Nest", for_children: true }));
  return { owner, actor, app, secret, key, kids, sister };
}
type Everything = Awaited<ReturnType<typeof everything>>;

/** A call to the app's object that has to go well. */
const well = async (call: Promise<unknown>) => {
  const answer = (await call) as any;
  expect(answer?.refused).toBeUndefined();
  return answer;
};
const inside = <T>(app: App, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));
const plays = (app: App, player: string, won: number, more: object = {}) =>
  well(appObject(env, app).record({
    player, key: `${player}:${Date.now()}:${won}`, at: Date.now(), look: { avatar: won },
    scores: BOARDS.filter(({ key }) => key !== "arcade").map(({ key }) => ({ board: key, score: 100 + won, tiebreak: won, version: won, show: { hat: won } })),
    actions: [{ name: "won", amount: won }], ...more,
  } as never, LOTS));
const HOOK = { url: "https://game.example/hook", events: ["player.deleted", "goal.done"] as never, off: false };

/** What is there when the copy of the night is made. */
async function fill({ app, secret, actor }: Everything) {
  const object = appObject(env, app);
  // Of some days, so that a streak, a ledger and the numbers of a month have more than one line.
  vi.setSystemTime(NOW - 2 * DAY);
  await well(object.saveWebhook(HOOK, LOTS));
  await well(object.saveWebhook({ ...HOOK, url: "https://game.example/old" }, LOTS));
  for (const [i, id] of ["ann", "bob", "cat"].entries()) await plays(app, id, i + 1);
  vi.setSystemTime(NOW);
  const all = "ann bob cat dan eve fay gus hal ivy joe kim lea moe nan oli pam quin rex vic xia".split(" ");
  for (const [i, id] of all.entries()) await plays(app, id, i % 8 + 1, { segment: i % 2 ? "PT" : "ES", ...(i % 5 === 0 && { guest: true }) });
  for (const [id, name] of [["ann", "Annie"], ["bob", "Bobby"], ["nan", "Nanny"], ["dan", "Danny"]] as const) await well(object.look(id, undefined, Date.now(), LOTS, name));
  await well(object.decideName("dan", "refuse", LOTS, "Danny"));
  await well(object.decideName("hal", "stop", LOTS));
  await well(object.saveSetup(setupSchema.parse({ checks: { names: true } }), LOTS));
  await well(object.look("cat", undefined, Date.now(), LOTS, "Catty")); // Nobody has looked at this one yet.

  for (const team of ["owls", "bats"]) await well(object.saveTeam(team, `The ${team}`, LOTS));
  for (const [team, id] of [["owls", "ann"], ["owls", "bob"], ["bats", "joe"], ["bats", "fay"], ["bats", "kim"]] as const) await well(object.joinTeam(team, id, id === "ann" ? "leader" : undefined, LOTS));
  later(1000);
  for (const id of ["ann", "bob", "joe", "fay", "kim"]) await plays(app, id, 2);

  await well(object.points("ann", { currency: "coins", amount: -1, to_zero: false, reason: "shop" }, "spent", LOTS));
  await well(object.counter("ann", { counter: "energy", add: -2 }, "energy", LOTS));
  await well(object.studio("ann", true, LOTS));
  await well(object.record({ player: "ann", key: "sent", at: Date.now(), actions: [{ name: "sent", amount: 1 }] }, LOTS));

  for (const id of ["ann", "joe", "pam"]) {
    await well(object.putSave({ id }, "one", { base: 0, data: `the save of ${id}` }, LOTS, Date.now()));
    await well(object.feedback(id, { kind: "idea", text: `Words of ${id}`, occurred_at: Date.now() }, `words-${id}`, LOTS));
  }
  // Friends, one request, one block, and switches.
  for (const id of ["cat", "rex", "quin"]) await well(object.setSwitches({ id }, { takes_requests: true, takes_followers: true, show_online: true }, LOTS));
  for (const id of ["bob", "joe", "pam", "quin"]) await well(object.relate({ id: "ann" }, { id }, { as: "friend", agreed: true }, LOTS));
  await well(object.relate({ id: "bob" }, { id: "cat" }, { as: "friend" }, LOTS));
  await well(object.relate({ id: "ann" }, { id: "rex" }, { as: "follow" }, LOTS));
  await well(object.relate({ id: "bob" }, { id: "eve" }, { as: "block" }, LOTS));
  await well(object.friendCode({ id: "ann" }, LOTS));

  // Sign-ins, one by email, a guest of the game, passkeys and codes.
  await well(object.signIn({ ...proofOf("tom"), server: false }, LOTS));
  await well(object.serverJoin("ann", proofOf("ann-google"), { add: false }, LOTS));
  await inside(app, (store) => store.change(store.now(), () => {
    const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", proofOf("tom").id) as [{ number: number }];
    for (const [i, [id, provider]] of ([["tom", "google"], ["tom-apple", "apple"], ["tom-mail", "email"]] as const).entries()) store.all("INSERT INTO joined_sign_in (id, player, provider, added) VALUES (?, ?, ?, ?)", proofOf(id).id, number, provider, Date.now() + i);
    store.all("INSERT INTO unusual (board, player, period, score, tenths, at) SELECT id, ?, '', 9000, 50, ? FROM board WHERE key = 'best'", number, Date.now());
    store.all("INSERT INTO waiting_score (id, player, board, period, score, at, ends, bytes, proof) SELECT 'AAAAAAAAAAAAAAAA', ?1, id, '', 9, ?2, ?2 + 604800000, 4, 'seed' FROM board WHERE key = 'arcade'", number, Date.now());
    for (const id of ["ann", "xia"]) store.all("INSERT INTO passkey (id, player, domain, key, created, handle) SELECT ?1 || '-passkey', number, 'game.example', 'BBBB', ?2, handle FROM player WHERE external_id = ?1", id, Date.now());
  }));
  await well(object.signIn({ ...proofOf("uma", "email"), server: false }, LOTS));
  await object.setMailCode(proofOf("uma").id, "123456", false, true);
  for (const id of ["sam", "sue"]) await well(object.signIn({ ...proofOf(id, "steam", id === "sam" ? "76561197960287930" : "76561197960287931"), server: false }, LOTS));
  for (const id of ["sam", "sue"]) await plays(app, proofOf(id).id, 3);
  await inside(app, (store) => store.change(store.now(), () => store.all("UPDATE steam_player SET sends = 2, sent_json = ?", JSON.stringify({ boards: { 7001: 103 }, goals: ["WIN_1"] }))));
  const guest = await well(object.startGuest(LOTS));
  await well(object.guestRun(guest.player, "arcade", LOTS));
  for (const kind of ["move", "recovery"] as const) await well(object.moveCode("ann", kind, LOTS));
  await well(object.passkeyOptions("ann", { site: "https://game.example" } as never, "Ann", LOTS));

  await well(object.hide("fay", "everyone", LOTS));
  await well(object.hide("gus", "public", LOTS, null, true));
  await well(object.chooseSegments("hal", false, LOTS));
  await well(object.restrict("dan", true, LOTS));
  expect((await v1(secret, "DELETE", `/players/ivy?occurred_at=${new Date().toISOString()}`)).status).toBe(200);

  await object.countOpen({ platform: "web", country: "PT", first: "month" }, LOTS);
  for (const kind of ["send", "read"] as const) await v1(await secretFor(actor, app, kind), "GET", "/boards").then((res) => res.text());
  for (const kind of ["reads", "writes"] as const) await object.countKey(dateOf(Date.now()), secret.slice(0, 12), kind as never, 3);
  await object.countSegments(null, LOTS);
  return guest.player;
}


/** What happens after the copy: new results, and all that somebody closed, took back or deleted. */
async function change({ app, secret, sister }: Everything) {
  const object = appObject(env, app);
  later(HOUR);
  await plays(app, "ann", 6);
  await plays(app, "yan", 3); // They come after the copy, and closed nothing.
  await plays(app, "zoe", 3); // So does this one, who then blocks somebody.
  expect((await v1(secret, "DELETE", `/players/joe?occurred_at=${new Date().toISOString()}`)).status).toBe(200);

  await well(object.hide("kim", "everyone", LOTS));
  await well(object.hide("lea", "public", LOTS, null, true));
  await well(object.chooseSegments("moe", false, LOTS));
  await well(object.decideName("nan", "stop", LOTS));
  await well(object.stopFeedback("pam", true, LOTS));
  await well(object.restrict("oli", true, LOTS));
  await well(object.endSecrets("vic"));
  await well(object.relate({ id: "pam" }, { id: "ann" }, { as: "block" }, LOTS));
  await well(object.relate({ id: "zoe" }, { id: "bob" }, { as: "block" }, LOTS));
  await well(object.unrelate({ id: "quin" }, { id: "ann" }, LOTS));
  await well(object.setSwitches({ id: "rex" }, { takes_followers: false }, LOTS));
  await well(object.serverUnlink(proofOf("tom").id, proofOf("tom-apple").id));
  await well(object.signIn({ ...proofOf("sue", "steam"), steam: null, server: false }, LOTS));
  await well(object.removePasskey("xia", "xia-passkey"));
  await well(object.deleteTeam("bats"));
  await well(object.deleteSave({ id: "ann" }, "one", Date.now()));

  const [, old] = await inside(app, (store) => store.all<{ id: string }>("SELECT id FROM endpoint ORDER BY url")) as [unknown, { id: string }];
  await object.removeWebhook(old.id);
  const { boards } = setupOf(sister.id);
  await good(v1(secret, "POST", "/setup", {
    boards: boards.filter(({ key }) => key === "shut").map((one) => ({ ...one, public: false })),
    counters: [{ key: "all", title: "All", for: "everyone", public: false }],
    segments: [{ key: "calm", title: "Calm", when: ["player.days_known", ">=", 0], off: true }],
    config: [{ key: "leaked", value: null }, { key: "speed", value: { x: 9 } }],
    show_platforms: false, studio_from: [], privacy_url: "https://game.example/new", quiet_days: 100, guest_days: 30, daily_draw_size: 5, teams: { size: 8 }, names: { change_days: 30 }, check_config: { names: null, messages: { mark_from: 0.7 } }, sign_in: { contact: "new@game.example" }, saves: { from: "game", room_mb: 300 },
  }));
}


/* ---- What a restore does with each table ---- */

type Answer = [says: string, rows: (copy: Row[], now: Row[], after: Tables) => Row[]];
const COPY: Answer = ["comes back the same", (copy) => copy];
const TODAY: Answer = ["stays as it is now", (_, now) => now];
const away = (why: string): Answer => [`stays away: ${why}`, () => []];
const changed = (says: string, change: (row: Row, now: Row | undefined) => Row, by = ["key"]): Answer => [says, (copy, now) => copy.map((row) => change(row, now.find((one) => by.every((name) => one[name] === row[name]))))];
const pick = (row: Row | undefined, ...names: string[]) => Object.fromEntries(names.map((name) => [name, row![name]]));
/** Counts of other rows are never copied. They have to be those of the rows that came back. */
const counted = (count: (after: Tables) => Row[]): Answer => ["is counted again", (_, __, after) => count(after)];
const sum = (rows: Row[], by: string[], add = "count") => [...Map.groupBy(rows, (row) => JSON.stringify(by.map((name) => row[name])))].map(([, all]) => ({ ...pick(all[0], ...by), [add]: all.reduce((n, row) => n + (row[add] as number), 0) }));
const settingsOf = (row: Row) => row.settings_json as Row;
const settings = (row: Row, more: Row): Row => ({ ...row, settings_json: { ...settingsOf(row), ...more } });
const steps = (after: Tables, ties: boolean) =>
  sum(
    after.entry!.flatMap(({ board, period, segment, score, tiebreak }) => {
      const of = settingsOf(after.board!.find(({ key }) => key === (board as string).replace("hidden ", ""))!);
      if (ties && of.ties !== "tiebreak") return [];
      const step = ties ? stepOf(tiebreak as number).step : stepOf(score as number, of.buckets as boolean).step;
      return ["", ...(segment ? [segment] : [])].map((segment) => ({ board, period, segment, ...(ties && { score }), step, count: 1 }));
    }),
    ["board", "period", "segment", ...(ties ? ["score"] : []), "step"],
  );

const NO_NAME = { name: null, name_at: null, name_reported: 0, name_key: null, name_tag: null, name_late: 0, name_changed: null, name_free: 0, name_was: null, name_was_tag: null, name_was_late: null, name_was_until: null, name_day: null, name_tries: 0, name_looks: 0 };
/** What a player or the developer said of a player, and may have said after the copy. */
const MARKS = ["hidden_dev", "hidden_self", "hidden", "no_name", "no_feedback", "no_segments", "restricted", "secrets_ended", "takes_requests", "takes_followers"];
const LOST = { ...NO_NAME, save_pace: 0, save_day: null, save_units: 0, studio: 0, show_online: 0 };

const ANSWERS: Record<string, Answer> = {
  meta: ["the settings that close something or say how long things stay are those of now, the others come from the copy", ([copy], [now], { save }) => [{
    ...now, ...pick(copy, "guest_days", "daily_draw_size", "team_size"), feedback_day: null, feedback_guests: 0,
    saves_bytes: save!.reduce((n, { bytes }) => n + (bytes as number), 0),
  }]],
  board: changed("is public only when it is public now", (row, now) => settings(row, { public: settingsOf(row).public && settingsOf(now!).public })),
  rule: COPY,
  mechanic: changed("a counter is public only when it is now, and a rule that sends to another app is on only when it does now", (row, now) => ("public" in settingsOf(row) ? settings(row, pick(settingsOf(now!), "public")) : row), ["kind", "key"]),
  extra: changed("a segment that was turned off stays off", (row, now) => settings(row, pick(settingsOf(now!), "off")), ["kind", "key"]),
  config: TODAY,
  endpoint: TODAY,
  player: ["marks and switches are those of now, no name comes back, and who closed something and is not in the copy comes back with that only", (copy, now) => [
    ...copy.map((row) => ({ ...row, ...LOST, ...pick(now.find(({ number }) => number === row.number), ...MARKS) })),
    ...now.filter(({ number }) => number === "zoe").map((row) => ({ ...row, ...LOST, look_json: null, look_at: null })),
  ]],
  entry: ["goes to the hidden pool with a player who is hidden from everyone now", (copy, _, after) => [...copy.filter((row) => !ofWindow(row)).map((row) => ({ ...row, board: pool(row.board as string, after.player!, row.player) })), ...workedOut(after)]],
  recent: ["comes back as far as it still counts", (copy) => copy.filter(({ board, slot }) => (slot as number) >= firstOf(board as string))],
  unusual: away("the next unusual score is marked again"),
  waiting_score: away("no copy has a proof, and the player can send another score"),
  tally: counted((after) => steps(after, false)),
  tally_tie: counted((after) => steps(after, true)),
  event_key: COPY,
  event_log: away("a page of the last events, for a week at most"),
  usage_day: ["the higher number of the copy and of now", (_, now, after) => now.map((row) => {
    const said = after.usage_day!.find(({ day }) => day === row.day)!;
    for (const name of OWN_WORK) expect(said[name]).toBeGreaterThanOrEqual(row[name] as number);
    return { ...row, ...pick(said, ...OWN_WORK) };
  })],
  key_day: TODAY,
  open_day: TODAY,
  visitor_day: TODAY,
  deleted: TODAY,
  streak: COPY,
  balance: changed("comes back the same. A top that is the amount is not written down", (row) => ({ ...row, top: row.top === row.amount ? null : row.top })),
  ledger: COPY,
  flow: COPY,
  progress: COPY,
  shared: COPY,
  rare: counted(({ progress }) => sum(progress!.flatMap(({ rule, level, best }) => Array.from({ length: (best ?? level) as number }, (_, i) => ({ rule, level: i + 1, count: 1 }))), ["rule", "level"])),
  timer: ["comes back, and one for each board with slots goes by the slots that are there", (copy, _, { recent }) => [
    ...copy.filter(({ kind }) => kind !== "window"),
    ...[...Map.groupBy(recent!, ({ board }) => board as string)].map(([ref, rows]) => ({ kind: "window", ref, due: (Math.min(...rows.map(({ slot }) => slot as number)) + WINDOWS[ref]![1] + 1) * WINDOWS[ref]![0], day: null })),
  ]],
  counter: COPY,
  ran: COPY,
  trial: COPY,
  seat: ["who is hidden from everyone now sits apart", (copy, _, { player }) => copy.map((row) => ({ ...row, grp: groupOf(row, player!) }))],
  rank: ["goes with the seat", (copy, _, { player }) => copy.map((row) => ({ ...row, grp: groupOf(row, player!) }))],
  segment_size: away("it is counted again when somebody asks"),
  outbox: ["the messages of the copy to webhooks of now, and the news of a deletion that still waits", (copy, now) => [
    ...copy.filter(({ endpoint, kind }) => kind === "studio" || now.some((one) => one.endpoint === endpoint)),
    ...now.filter((row) => row.kind === "player.deleted" && !copy.some(({ number }) => number === row.number)),
  ]],
  save: ["one that was deleted stays away", (copy, now) => copy.filter(({ player, slot }) => now.some((one) => one.player === player && one.slot === slot))],
  run: away("the player starts a new one"),
  move_code: away("a code opens an account, and no copy has one"),
  player_code: away("the player makes a new one"),
  sign_in_nonce: away("each ends by itself within the hour, and a code by email is asked for again"),
  passkey_ask: away("it lasts 10 minutes"),
  joined_sign_in: TODAY,
  passkey: COPY, // Also one that was removed since: docs/RESTORE.md says to remove it again.
  bond: ["friends and blocks are those of now, without requests", (_, now) => now.filter(({ kind, player, other }) => kind !== "asked" && ![player, other].includes("yan"))],
  steam_player: ["who said yes until now", (_, now, after) => now.map((row) => ({ ...row, due: after.steam_player![0]!.due }))], // It looks at everybody again.
  steam_gone: TODAY,
  steam_count: away("a count of one day"),
  steam_state: TODAY,
  feedback: ["the messages that are there now, and none of them waits for the AI check again", (_, now) => now.map((row) => ({ ...row, look: null, looks: 0 }))],
  team: changed("comes back, also one that was deleted, and without its name", (row) => ({ ...row, name: null, name_reported: 0, name_key: null, name_tag: null, name_late: 0 })),
  team_member: COPY,
  team_part: ["goes to the hidden pool as an entry does", (copy, _, { player }) => copy.map((row) => ({ ...row, board: pool(row.board as string, player!, row.player) }))],
  team_score: counted(({ team_part }) => sum(team_part!.filter(({ board }) => !(board as string).startsWith("hidden ")), ["team", "board", "period"], "score")),
  team_goal: COPY,
  name_check: away("it holds names, and no copy has one"),
};
const OWN_WORK = ["requests", "rows_read", "rows_written", "busy_ms"]; // The restore itself counts too.
const isHidden = (players: Row[], player: unknown) => players.find(({ number }) => number === player)?.hidden === 2;
const pool = (board: string, players: Row[], player: unknown) => (isHidden(players, player) ? "hidden " : "") + board.replace("hidden ", "");
/** Who sits with the others in the copy and is hidden from everyone now goes to the first group of the hidden, which has room here. */
const groupOf = ({ grp, player }: Row, players: Row[]) => (isHidden(players, player) && Math.floor((grp as number) / 1e9) % 2 === 0 ? Math.floor((grp as number) / 1e9) * 1e9 + 1e9 + 1 : grp);
const names = (row: Row, who: string) => ["player", "other", "number"].some((column) => row[column] === who) || (typeof row.ref === "string" && row.ref.endsWith(`:${who}`));

/** Each table against its answer. `gone`: the players who were deleted after the copy. */
function check(copy: Tables, now: Tables, after: Tables, gone = ["joe"], answers = ANSWERS) {
  expect(Object.keys(ANSWERS).sort(), "each table has an answer").toEqual(Object.keys(APP_TABLES).sort());
  const stays = (rows: Row[]) => rows.filter((row) => !gone.some((who) => names(row, who) && row.kind !== "player.deleted"));
  for (const [table, [says, rows]] of Object.entries(answers)) {
    expect(sorted(after[table]!), `${table} ${says}`).toEqual(sorted(rows(stays(copy[table]!), stays(now[table]!), after)));
  }
}

const restore = async ({ owner }: Everything, app: App) => said(await page(owner, "POST", `/ops/apps/${app.id}/restore`, { date: dateOf(Date.now()) }));
const statusOf = (app: App) => env.DB.prepare("SELECT status FROM app WHERE id = ?").bind(app.id).first("status");
/** The features of the app for children that sort people or let them reach others: worker/children.ts. */
const GROWN = { friends: "open", online: true, feedback: true, saves: { from: "server" }, segments: [{ key: "calm", title: "Calm", when: ["player.days_known", ">=", 0] }] };

it("brings back an app that uses everything, and nothing that somebody closed, took back or deleted since", async () => {
  const all = await everything();
  await fill(all);
  await well(appObject(env, all.kids.app).record({ player: "kid", key: "k", at: Date.now(), actions: [{ name: "won", amount: 1 }] } as never, LOTS));
  const copy = await tablesOf(all.app);
  expect(await runJob(env, "backup", Date.now())).toBe(true);
  // No SteamID, name or message of a player, and no code is in the file.
  const file = await (await env.BACKUPS.get(`apps/${all.app.id}/${dateOf(Date.now())}.jsonl`))!.text();
  for (const word of ["7656119", "Annie", "Danny", "Catty", "The owls", "Words of", ...copy.move_code!.map(({ hash }) => hash as string)]) expect(file).not.toContain(word);
  await change(all);
  const now = await tablesOf(all.app);
  const kids = await tablesOf(all.kids.app);
  const control = async () => {
    const of: Tables = {};
    for (const table of Object.keys(D1_TABLES)) of[table] = sorted((await env.DB.prepare(`SELECT * FROM "${table}"`).all<Row>()).results);
    return of;
  };
  const before = await control();
  for (const table of ["app", "api_key", "steam_app", "profile"]) expect(before[table]!.length, table).toBeGreaterThan(0);
  expect(before.app!.find(({ id }) => id === all.app.id)!.limits_json).toContain("900000");

  expect(await restore(all, all.app)).toEqual({ status: 200, body: { players: copy.player!.length - 1 } });
  const after = await tablesOf(all.app);
  expect(Object.keys(APP_TABLES).filter((table) => !copy[table]!.length && !now[table]!.length), "tables that this app leaves empty, so nothing is proved for them").toEqual([]);
  check(copy, now, after);
  expect(await statusOf(all.app)).toBe("live");
  // The app beside it, and all that is in the database: keys, people, the Steam key, the profile. The restore writes down what was used, who was deleted and who asked for it.
  expect(await tablesOf(all.kids.app)).toEqual(kids);
  const control2 = await control();
  expect(Object.keys(D1_TABLES).filter((table) => JSON.stringify(control2[table]) !== JSON.stringify(before[table])).filter((table) => !["usage_day", "spend_day", "ops_audit", "deleted_player"].includes(table))).toEqual([]);
  expect(control2.deleted_player!.filter(({ app }) => app === all.app.id)).toHaveLength(now.deleted!.length); // Two players and a save.

  // The same copy again changes nothing more, but for what the app did itself.
  later(60_000);
  expect((await restore(all, all.app)).status).toBe(200);
  const twice = await tablesOf(all.app);
  check(copy, after, twice);
  for (const table of Object.keys(APP_TABLES)) if (!["usage_day", "steam_player"].includes(table)) expect(twice[table], table).toEqual(after[table]);

  // It works: a key of each kind, and a new result.
  expect((await v1(all.secret, "GET", "/boards")).status).toBe(200);
  await plays(all.app, "ann", 1, { key: "after" });
});

it("brings a board for the last hours or days back as of now, also from an old copy", async () => {
  const all = await everything();
  await fill(all);
  const copy = await tablesOf(all.app);
  expect(new Set(copy.recent!.map(({ slot, board }) => (slot as number) >= firstOf(board as string)))).toEqual(new Set([true, false])); // Some were too old already, because no alarm runs here.
  expect(await runJob(env, "backup", Date.now())).toBe(true);
  const date = dateOf(Date.now());
  const back = async () => {
    await all.owner.signIn(); // The desk asks for a fresh one after some days.
    expect((await page(all.owner, "POST", `/ops/apps/${all.app.id}/restore`, { date })).status).toBe(200);
    const after = await tablesOf(all.app);
    for (const table of ["recent", "entry", "tally", "tally_tie", "timer"]) {
      const rows = (of: Tables) => of[table]!.filter((row) => table !== "timer" || row.kind === "window");
      expect(sorted(rows(after)), table).toEqual(sorted(ANSWERS[table]![1](copy[table]!, [], after).filter((row) => table !== "timer" || row.kind === "window")));
    }
    return Object.keys(WINDOWS).map((key) => new Set(after.recent!.filter(({ board }) => board === key).map(({ player }) => player)).size);
  };
  later(10 * HOUR);
  expect(await back()).toEqual([21, 21]); // 19 of the 20, because ivy was deleted, and sam and sue.
  later(2 * DAY);
  expect(await back()).toEqual([0, 21]);
  later(6 * DAY);
  expect(await back()).toEqual([0, 0]);
});

it("goes on by itself after a stop, with what happened in between", async () => {
  // Right after the app was emptied, with some of it loaded, and at the last piece.
  for (const stop of [1, 3, -1]) {
    await env.DB.prepare("DELETE FROM verification").run();
    const all = await everything();
    await fill(all);
    const copy = await tablesOf(all.app);
    expect(await runJob(env, "backup", Date.now())).toBe(true);
    await change(all);
    const now = await tablesOf(all.app);

    const load = AppObject.prototype.restorePart;
    let calls = 0;
    const spy = vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(function (this: AppObject, ...args) {
      if (stop < 0 ? args[0].includes('{"sweep":true}') : ++calls > stop) throw new Error("made up");
      return load.apply(this, args);
    });
    expect((await restore(all, all.app)).status, `stop ${stop}`).toBe(500);
    spy.mockRestore();
    expect(await statusOf(all.app)).toBe("restoring");
    expect((await v1(all.secret, "GET", "/boards")).status).not.toBe(200);
    // A deletion that came through the gate right before the app closed.
    later(11 * 60_000);
    expect(await erasePlayer(env, all.app, "moe", Date.now())).not.toHaveProperty("refused");
    expect(await runJob(env, "restores", Date.now())).toBe(true);
    expect(await statusOf(all.app)).toBe("live");
    const after = await tablesOf(all.app);
    expect(after.deleted).toHaveLength(now.deleted!.length + 1);
    const usage_day = now.usage_day!.map((row) => (row.day === dateOf(Date.now()) ? { ...row, events: (row.events as number) + 1 } : row)); // The deletion.
    check(copy, { ...now, deleted: after.deleted!, usage_day }, after, ["joe", "moe"]);
  }
});

it("brings nothing back that an app for children cannot have", async () => {
  const all = await everything();
  const { app, secret } = all.kids;
  await env.DB.prepare("DELETE FROM profile WHERE app = ?").bind(app.id).run();
  await good(v1(secret, "POST", "/setup", { ...GROWN, boards: [{ key: "best", title: "Best", mode: "best", unusual: 4 }] }));
  const object = appObject(env, app);
  for (const player of ["kid", "pal"]) await well(object.record({ player, key: player, at: Date.now(), scores: [{ board: "best", score: 5 }] } as never, LOTS));
  await well(object.relate({ id: "kid" }, { id: "pal" }, { as: "friend", agreed: true }, LOTS));
  expect(await runJob(env, "backup", Date.now())).toBe(true);
  await good(v1(secret, "POST", "/setup", { boards: [{ key: "best", title: "Best", mode: "best", unusual: null }], friends: null, online: false, feedback: false, saves: null, segments: GROWN.segments.map((one) => ({ ...one, off: true })) }));
  await good(v1(secret, "PUT", "/profile", { type: "game", name: "Nest", for_children: true }));
  expect(await restore(all, app)).toEqual({ status: 200, body: { players: 2 } });
  const { meta, bond, extra, entry, board } = await tablesOf(app);
  expect(meta).toMatchObject([{ friends: 0, online: 0, feedback: 0, saves: 0 }]);
  expect(board).toMatchObject([{ settings_json: { unusual: null } }]);
  expect([bond, extra!.map(({ settings_json }) => (settings_json as Row).off), entry!.length]).toEqual([[], [true], 2]);
});

/* ---- The faults that the tests above found, each by itself ---- */

it("seats a player who was hidden from everyone after the copy apart from the others", async () => {
  await runInDurableObject(appObject(env, { id: "restored seats", jurisdiction: "eu" }), ({ store }) => {
    const league = '{"league":{"key":"week","title":"Week","off":false,"on":"won","tiers":["Bronze"],"size":10,"up":1,"down":1,"public":true}}';
    const at = new Date(NOW).toISOString();
    const player = (id: string, more = {}) =>
      JSON.stringify({ player: id, handle: `h-${id}`, look: null, look_changed_at: null, first_event_at: at, last_day: null, ...more, ranks: [{ league: "week", tier: 1, week: "2027-01-04", group: 2e9 + 1 }], seats: [{ league: "week", week: "2027-01-04", group: 2e9 + 1, score: 5 }], entries: [] });
    const lines = [league, player("a"), player("b", { hidden: "everyone" }), player("c", { hidden: "public" })];
    for (const part of [lines, ['{"sweep":true}'], ['{"sweep":true}']]) restorePart(store, part, NOW); // Twice is once.
    const seats = (table: string) => store.all(`SELECT external_id AS id, grp FROM ${table} JOIN player ON number = player ORDER BY id`);
    for (const table of ["seat", "rank"]) expect(seats(table)).toEqual([{ id: "a", grp: 2e9 + 1 }, { id: "b", grp: 3e9 + 1 }, { id: "c", grp: 2e9 + 1 }]);
  });
});

it("keeps the news of a deletion that still waits, and no other message of now", () => {
  const rules = restoreRules();
  const message = (kind: string, state: string) => JSON.stringify({ message: { number: 1, endpoint: "e", kind, body: '{"data":{"player":"joe"}}', state, tries: 0, due: 1, status: null, ends: 2 } });
  expect(rules.again(message("player.deleted", "waiting"))).toEqual([message("player.deleted", "waiting")]);
  for (const [kind, state] of [["player.deleted", "sent"], ["player.deleted", "failed"], ["goal.done", "waiting"]] as const) expect(rules.again(message(kind, state))).toEqual([]);
});

/* ---- The file of a studio, in an app of another copy that has nothing yet ---- */

const loadedByDocs = async (text: string) => (await (await fetch(inject("loader"), { method: "POST", body: text })).json()) as Loaded;
const off = (says: string, more: (row: Row) => Row): Answer => changed(says, (row) => settings(row, more(row)));
/** Nobody there said yes to anything yet, so what is open or reaches others comes back closed. The rest is the same. */
const ELSEWHERE: Record<string, Answer> = {
  ...ANSWERS,
  meta: ["every switch that shows, sends or asks something is off, and the rest of the settings is there", ([copy]) => [{
    ...copy, names: 0, check_names: 0, check_feedback: 0, check_calls: 0, feedback: 0, online: 0, show_platforms: 0, unique_visitors: 0, sign_in_json: null, studio_from: "[]", saves: 0, saves_room: 200, saves_off: Date.now(),
  }]],
  board: off("is private, and one that a game writes to is archived", (row) => ({ public: false, steam: null, archived: !!settingsOf(row).unchecked })),
  rule: changed("unlocks nothing at Steam", (row) => { const { steam: _, ...rest } = settingsOf(row); return { ...row, settings_json: rest }; }),
  mechanic: off("is read by nobody, and sends to no other app", (row) => ({ ..."public" in settingsOf(row) && { public: false }, ...row.key === "send" && { off: true } })),
  extra: off("sorts nobody", () => ({ off: true })),
  endpoint: changed("sends nothing", (row) => ({ ...row, off: Date.now() })),
  outbox: changed("what waited for a webhook does not go", (row) => (row.kind === "studio" ? row : { ...row, state: "failed", due: null })),
  usage_day: COPY,
  deleted: away("the list belongs to the copy that made it"),
  steam_player: away("no file has a SteamID"),
  steam_state: away("the new copy has no Steam app"),
};

it("loads each app of the file of a studio into another copy", async () => {
  const all = await everything();
  await fill(all);
  const copy = await tablesOf(all.app);
  const file = await (await page(all.owner, "GET", `/studios/${all.actor.workspace}/export`)).text();
  const lines = file.trimEnd().split("\n");
  expect(JSON.parse(lines.at(-1)!)).toHaveProperty("complete");
  const from = lines.findIndex((line) => line.startsWith(`{"app":{"id":"${all.app.id}"`)) + 1;
  const own = lines.slice(from, lines.findIndex((line, i) => i >= from && /^\{"(app|complete)":/.test(line)));
  // What a new copy needs so that players can still delete their account.
  expect(JSON.parse(own.find((line) => line.startsWith('{"sign_in":'))!)).toEqual({ sign_in: { email: true, contact: "help@game.example", delete_with: DELETE_WITH } });

  const { app } = await liveApp(all.actor, { name: "The new one" });
  await env.BACKUPS.put(`apps/${app.id}/${dateOf(Date.now())}.jsonl`, own.join("\n"));
  expect(await restore(all, app)).toEqual({ status: 200, body: { players: copy.player!.length } });
  const after = await tablesOf(app);
  check(copy, copy, after, [], ELSEWHERE);
  // Its switches and webhooks stay off, and the Steam app and the studio's other apps are not there.
  const { failed, tables } = await loadedByDocs(file);
  expect(failed).toBeNull();
  expect(tables.players!.filter((row) => row.app === all.app.id)).toHaveLength(copy.player!.length);
  expect(tables.scores!.filter((row) => row.app === all.app.id)).toHaveLength(copy.entry!.length);
});
