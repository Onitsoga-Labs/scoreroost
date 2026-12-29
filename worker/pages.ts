import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { freshSignIn } from "./account";
import type { Pages } from "./api";
import { appObject } from "./app-object";
import { inWords } from "./app-object/board";
import { GAME_SHARES, SOCIAL_SHARE } from "./app-object/made";
import type { Refusal } from "./app-object/score";
import { dateOf, DAY } from "./app-object/store";
import { noVerdict } from "./calls/check";
import { readModuleRooms } from "./calls/module-rooms";
import { oneModule, putModule, readModule, removeModule } from "./calls/rules-module";
import { purchasesOfApp } from "./calls/purchases";
import { letter } from "./calls/messages";
import { pushOfApp } from "./calls/push";
import { cannotFix } from "./calls/crashes";
import { hasModel, tryWords } from "./clef";
import { ownWords, testTry } from "./clef-words";
import { type App, WHOLE_KEY, addKey, appsFor, changeApp, createApp, createTestApp, keysOf, opensUp, revokeKey, rotateKey, shut, trail, whyNoApp } from "./apps";
import { halfRestored, pieces } from "./backup";
import type { AppInfo, AppLimits, AppLine, Apps, CupOfPlayer, CupPage, CupRooms, Cups, CreationCounts, CreationList, CreationOpened, CrashInfo, Crashes, Experiments, FeedbackDone, FeedbackList, Found, GiftCodes, ItemLog, ItemOwners, ItemUse, ItemsPage, KeyUses, LeagueGroup, ListingPage, NameChecks, NewsList, PlaceLine, PlayerAccounts, PlayerCodes, PlayerExperiments, PlayerInfo, PlayerItems, PlayerList, PlayerProgress, PlayerSocial, ProfilePage, PublicKeyLine, PurchasesOfApp, PurchasesOfPlayer, PushPage, RefusedNames, RemovedMade, ReportedNames, Rewards, RoomList, RoomPage, Rooms, PlayersFound, Segments, SigningKeyLine, SigningKeys, SocialCounts, SourceStats, Stats, SteamLeaderboards, SteamSync, TeamInfo, TeamList, TeamTop, Top, Unusual, Waiting, WebhookLine, WordingTried, Webhooks, EventList } from "./contract";
import { file, sendLines } from "./copies";
import { noteChange } from "./changes";
import { deleteCreation } from "./creations";
import { countSegments } from "./count-segments";
import { actionLines, csvLines, eventLines, segmentLines } from "./csv";
import { deleteApp } from "./deletion";
import { askListing, listingOf, proveListing, removeListing, summarize } from "./directory";
import { asLimits, copyOf, full, limitsIn, limitsOfLevel, lowest, mostIn, numbersFor, saveLimits, tooHigh } from "./guard";
import { type Right, may, mayOf, whyNot } from "./gate";
import { endOf } from "./last-day";
import { maySaveLimits } from "./limit";
import { withMoves, withRecord } from "./live";
import { notify } from "./mail";
import { countJob } from "./meter";
import { SETUP_BYTES } from "./numbers";
import { closeOnline } from "./online";
import { appFor, isFrozen, lineOf, logoOf, placeIn, placesOf } from "./member";
import { SHOTS } from "./listing-words";
import { addPicture, addScreenshot, privatePicture, setBanner, setLogo, takeLogo, takeScreenshot, uploadLimit } from "./pictures";
import { deleteSave, erasePlayer, recordDeletion } from "./players";
import { playerAccounts } from "./player-mail";
import { previewOf, previewed } from "./play-page";
import { madeForChildren, profilePage, saveProfile, saveScreenshots } from "./profile";
import { PUBLIC_KEY, addPublicKey, changePublicKey, publicKeysOf, revokePublicKey } from "./public-keys";
import { actionDays, boardKey, boardPart, creationCode, creationDecision, creationQueue, creationStop, cupFix, cupReady, editionId, editionPart, crashId, crashList, crashMark, codeBatch, eventKey, feedbackAnswer, feedbackId, feedbackPart, partsPicked, forward, goalGift, goneSteamApp, hiddenFrom, itemChange, itemLogPart, leagueKey, madeBetween, moreCodes, messageId, messageSend, moveCode, newsInput, decisionOn, nothingSent, onlyNamesOff, origins, period, periodsPart, ofCreation, oneSigningKey, oneWebhook, play, playerId, points, pointsPart, profile, proofId, pushTest, replayChecks, restriction, ruleKey, screenshots, saveBoards, saveSlot, sendAgain, setup, simulate, statsPart, streakChange, takeOff, playersAsked, playersPage, teamsPage, totalSet, webhook, looks, wordingTry, roomAnswer, roomId, roomRecordPart, roomsPart } from "./schemas";
import { settings } from "./settings";
import { letGoOfSteam, steamAppFor, steamKeyOf, steamWaits } from "./sign-in-ids";
import { leaderboardsOf } from "./steam";
import { reachesOut } from "./studio";
import { SECRET_KINDS } from "./which-key";
import { answer, json, cursor, cursorText, object, read, refuse, small, under, upTo } from "./wire";

type Page = { Bindings: Env; Variables: Pages["Variables"] & { app: App & { logo: string | null; banner: string | null; away: number } } };

/** What the pages of an app call, under /api/apps. The gate in api.ts has run: the person is known. */
export const pages = new Hono<Page>();

const DAYS = 30;

/** Who may do this, from the one list in gate.ts. */
export const can =
  (right: Right): MiddlewareHandler<Pages> =>
  async (c, next) => {
    const why = whyNot(c.var.actor.role, right, c.var.place.state);
    return why ? refuse(c, why) : next();
  };
/** Whether this person may read what players wrote to the developer. A viewer only where the studio turned that on. */
const readsMessages = (c: Context<Page>) => mayOf(c.var.place.role, c.var.place.state, c.var.place).messages;
/** Before a file with every player, every player of one list, or the last events leaves. In a function, because account.ts imports from here too. */
const fresh: MiddlewareHandler = (c, next) => freshSignIn(c, next);
/** An app that is suspended, or that we restore, can still be read, exported and deleted, but not changed. */
const live: MiddlewareHandler<Page> = async (c, next) => {
  const closed = shut(c.var.app);
  return closed ? refuse(c, closed) : next();
};

/** For what a restore would lose or bring back: a mark, or something that was taken away. A suspended app keeps its status while it is restored, so the restore itself is asked. */
const whole: MiddlewareHandler<Page> = async (c, next) => {
  const { app } = c.var;
  return app.status === "restoring" || (app.status !== "live" && (await halfRestored(c.env, app))) ? refuse(c, "closed_for_now") : next();
};

/** The body, checked. A whole key anywhere in it is refused, so that none is ever stored or looked at. */
export async function body<Schema extends z.ZodType>(c: Context, schema: Schema) {
  const text = await c.req.text();
  if (WHOLE_KEY.test(text)) return { no: refuse(c, "whole_key") };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Broken JSON is one more way not to fit the description.
  }
  return read(c, schema, value);
}

const CSV = "text/csv; charset=utf-8";
const sum = (counts: Record<string, number>) => Object.values(counts).reduce((all, n) => all + n, 0);

export const name = z.string().trim().min(1).max(60);

pages.get("/", async (c) => {
  const { user } = c.var;
  // Each request wakes every app of the person, so it has a smaller count than the other reads: api.ts.
  if (!(await under(c.env.LIMIT_PLAYER, `apps ${user}`))) return refuse(c, "slow_down");
  const [places, all, { last_day }] = await Promise.all([placesOf(c.env.DB, user), appsFor(c.env.DB, user), settings(c.env.DB)]);
  const apps = await Promise.all(
    // Also an app whose limit is full: its page opens then too, and says what is wrong. The count above holds these calls.
    // One call for each app, all at once. A studio has room for 100 and their test apps, so the pages read a long list less often: `listEvery`.
    places.flatMap((place) => all.filter(({ workspace }) => workspace === place.id).map((app) => ({ app, place }))).map(async ({ app, place }): Promise<AppLine | null> => {
      const now = await appObject(c.env, app).status(app.room).catch(async (error) => {
        if (await appFor(c.env.DB, user, app.id)) throw error;
      });
      if (!now) return null; // It was deleted since we read the list.
      const { boards, today, last, rewards, ahead } = now;
      return {
        ...(app.test_of !== null && { test: true as const, test_of: app.test_of, ahead }),
        id: app.id,
        name: app.name,
        logo: logoOf(app.logo),
        workspace: app.workspace,
        status: place.frozen ? "suspended" : app.status, // The app's own page says why.
        boards: boards.length,
        keys: app.keys,
        events: today.events,
        used: today.used,
        players: today.players,
        refused: sum(today.refused),
        last_event_at: last,
        rewards,
      };
    }),
  );
  return c.json({ apps: apps.filter((app) => app !== null), workspaces: places.map(lineOf), ...(endOf(last_day) !== null && { last_day }) } satisfies Apps);
});

pages.post("/", small, async (c) => {
  const asked = await body(c, z.strictObject({ name, workspace: z.string().max(64) }));
  if ("no" in asked) return asked.no;
  const { user } = c.var;
  const place = await placeIn(c.env.DB, user, asked.ok.workspace);
  if (!place) return refuse(c, "no_workspace");
  if (place.frozen) return refuse(c, "studio_frozen");
  const why = whyNot(place.role, "manage", place.state);
  if (why) return refuse(c, why);
  const app = await createApp(c.env.DB, { user, workspace: place.id, role: place.role }, asked.ok.name);
  return app ? c.json({ id: app.id }) : refuse(c, await whyNoApp(c.env.DB));
});

const PASSES = /^(GET|HEAD|PATCH) \/api\/apps\/[^/]+$|^DELETE |\/(limits|delete|close|remove|remove-entry|remove-made|remove-goal|hidden|restricted|end-secrets|players\/links|players\/groups|revoke|signing-keys\/end|(public-)?keys)$|^POST .*\/setup$/; // Of a setup, only names off: its handler refuses the rest.
/** What a player has a right to. It passes a studio that we stopped, and not while its app is restored. The same on the API: `right` in which-key.ts. Its owner may still do it when we stopped them too: api.ts. */
export const RIGHTS = /^\/api\/apps\/[^/]+\/players\/(find|copy|delete|restricted|end-secrets)$/;
/** What still works while the app stands at an earlier minute: worker/backup.ts. The page of the app, its deletion, and what never asks its object. Everything else would show who was deleted since, or be lost on the way back. */
const WHILE_AWAY = /^\S+ \/api\/apps\/[^/]+(\/(limits|keys\/revoke|public-keys(\/revoke)?))?$|^DELETE \/api\/apps\/[^/]+\/(logo|banner|listing|profile\/screenshots\/[^/]+)$/;
/** The one gate to an app. An app of somebody else and one that does not exist get the same answer. From here on the actor has the role and the studio of this app. */
pages.use("/:app/*", async (c, next) => {
  const { user } = c.var;
  const found = await appFor(c.env.DB, user, c.req.param("app")!);
  if (!found) return refuse(c, "no_app");
  const { app, place } = found;
  const right = RIGHTS.test(c.req.path);
  if (place.frozen && (app.status === "restoring" || !right)) return refuse(c, "studio_frozen");
  // api.ts let a stopped person through to these. In a studio of somebody else they can do nothing.
  if (right && place.role !== "owner" && (await isFrozen(c.env.DB, user))) return refuse(c, "frozen");
  if (app.away && !WHILE_AWAY.test(`${c.req.method} ${c.req.path}`)) return refuse(c, "closed_for_now");
  c.set("app", app);
  c.set("place", place);
  c.set("actor", { user, workspace: place.id, role: place.role, ...(c.var.via && { via: c.var.via }) });
  // The page of the app and its limits open always, or nobody could help. So does what only takes away.
  const stop = PASSES.test(`${c.req.method} ${c.req.path}`) ? null : full(app, { writes: false, stranger: false });
  if (stop) return refuse(c, "over_budget", { product: stop.product, level: stop.level });
  await next();
});

/** Who made each key, by its first characters, while that person is in the studio. Only for who may manage it: they see these addresses under People too. */
const makersOf = async (db: D1Database, app: App, studio: string) =>
  new Map((await db.prepare("SELECT k.prefix, u.email FROM api_key k JOIN member m ON m.user = k.created_by AND m.workspace = ?2 JOIN user u ON u.id = m.user WHERE k.app = ?1").bind(app.id, studio).all<{ prefix: string; email: string }>()).results.map(({ prefix, email }) => [prefix, email]));

pages.get("/:app", can("read"), async (c) => {
  const { app, place } = c.var;
  const may = mayOf(place.role, place.state, place);
  const [{ boards, today, last, hooks, ahead, feedback, sells, crashes, ended_tests, creations }, used, keys, makers, other, reported, for_children] = await Promise.all([
    object(c).status(app.room),
    object(c).usage(DAYS + 1), // One more, so that a month of 31 days is whole.
    keysOf(c.env.DB, app),
    may.manage ? makersOf(c.env.DB, app, place.id) : undefined,
    // The other one of the two: the live app of a test app, or the test app of a live one.
    c.env.DB.prepare(`SELECT id, name FROM app WHERE ${app.test_of === null ? "test_of" : "id"} = ? AND status <> 'deleting'`)
      .bind(app.test_of ?? app.id)
      .first<{ id: string; name: string }>(),
    object(c).reportedNames(),
    madeForChildren(c.env.DB, app.id),
  ]);
  const now = Date.now();
  const month = dateOf(now).slice(0, 7);
  const stop = full(app, { writes: true, stranger: false });
  return c.json({
    id: app.id,
    name: app.name,
    logo: logoOf(app.logo),
    banner: app.banner && `/picture/${app.banner}`,
    workspace: { id: place.id, name: place.name },
    may,
    status: app.status,
    created: app.created,
    ...(stop && { full: { product: stop.product, level: stop.level } }),
    boards: boards.map((board) => ({ ...board, reads: inWords(board) })),
    keys: keys.map((key) => ({ ...key, ...(makers?.has(key.prefix) && { made_by: makers.get(key.prefix) }) })),
    today,
    month_players: used.filter(({ day }) => day.startsWith(month)).reduce((all, day) => all + day.month_players, 0),
    days: used
      .filter(({ day, events }) => events && day > dateOf(now - DAYS * DAY))
      .map(({ day, events, players, refused_json }) => ({ day, events, players, refused: sum(JSON.parse(refused_json)) })),
    last_event_at: last,
    hooks,
    ...(reported.of > 0 && { reported: reported.of }), // How many only: the names have a call of their own.
    ...(feedback?.new && { feedback: feedback.new }),
    ...(sells && { sells }),
    ...(crashes?.open && { crashes: crashes.open }),
    ...(ended_tests.length > 0 && { ended_tests }),
    ...(creations && { creations }),
    ...(app.test_of !== null ? { test_of: other ?? { id: app.test_of, name: "" }, ahead } : other && { test_app: other.id }),
    for_children,
  } satisfies AppInfo);
});

pages.patch("/:app", can("manage"), live, small, async (c) => {
  const app = c.var.app;
  const asked = await body(c, z.strictObject({ name }));
  if ("no" in asked) return asked.no;
  return (await changeApp(c.env.DB, c.var.actor, app, asked.ok.name)) ? c.json({ id: app.id, name: asked.ok.name }) : refuse(c, "name_taken");
});

/* The spending limits of this app: worker/guard.ts. They wake no app, so they open and save while everything is full. */

pages.get("/:app/limits", can("read"), async (c) => c.json(await appLimits(c)));
pages.put("/:app/limits", can("manage"), live, small, async (c) => {
  const { app } = c.var;
  const asked = await body(c, z.strictObject({ limits: numbersFor("app").nullable() }));
  if ("no" in asked) return asked.no;
  const row = await c.env.DB.prepare("SELECT own_limits, limits_json, (SELECT value FROM ops_setting WHERE name = 'limits') AS copy, (SELECT limits_json FROM app WHERE id = ?2) AS old FROM workspace WHERE id = ?1").bind(app.workspace, app.id).first<{ old: string | null; own_limits: string | null; limits_json: string | null; copy: string | null }>();
  const limits = asked.ok.limits && asLimits(asked.ok.limits, copyOf(row!.copy).plan, limitsIn(row!.old));
  const high = limits && tooHigh(limits, lowest(limitsIn(row!.own_limits), mostIn(row!.limits_json)));
  if (high) return refuse(c, "limit_too_high", high);
  if (!(await maySaveLimits(c.var.user))) return refuse(c, "too_many_limit_saves");
  await saveLimits(c.env.DB, { app: app.id }, limits, trail(c.env.DB, c.var.actor, limits && Object.keys(limits).length ? "app.limits" : "app.limits_off", app.id));
  return c.json(await appLimits(c));
});
const appLimits = async (c: Context<Page>): Promise<AppLimits> => {
  const { settings: _, ...said } = await limitsOfLevel(c.env.DB, { app: c.var.app.id });
  return { ...said, may: mayOf(c.var.place.role, c.var.place.state, c.var.place) };
};

pages.delete("/:app", can("own"), small, fresh, async (c) => {
  const asked = await body(c, takeOff.extend({ name: z.string().max(100) }));
  if ("no" in asked) return asked.no;
  if (asked.ok.name !== c.var.app.name) return refuse(c, "confirm_mismatch");
  if (asked.ok.take_off && (await steamWaits(c.env, c.var.app.workspace, c.var.app.id))) return refuse(c, "closed_for_now");
  // Before the deletion, which waits for it. A no ends a goodbye that runs already.
  if (asked.ok.take_off) await object(c).leaveSteam(null);
  else await c.env.DB.batch(letGoOfSteam(c.env.DB, c.var.app.id));
  // Written first: a deletion that stops half way is finished by the daily job.
  await trail(c.env.DB, c.var.actor, "app.delete", c.var.app.id, true).run();
  await countJob(c.env, (env) => deleteApp(env, c.var.app));
  return c.json({ deleted: true });
});

/* The logo. worker/pictures.ts has the rules. */

pages.post("/:app/logo", can("manage"), live, uploadLimit("logo"), (c) => setLogo(c, c.var.app));
// Also on a suspended app and in a studio that closes: it only takes away.
pages.delete("/:app/logo", can("clear"), (c) => takeLogo(c, c.var.app));

/* A picture for a thing of an app. A save of the setup then names it. */
for (const kind of ["icon", "banner"] as const) pages.post(`/:app/pictures/${kind}`, can("boards"), live, uploadLimit(kind), (c) => addPicture(c, c.var.app, kind));
/** The banner of the app itself. */
pages.put("/:app/banner", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ banner: looks.banner.unwrap() }));
  return "no" in asked ? asked.no : setBanner(c, c.var.app, asked.ok.banner);
});
pages.delete("/:app/banner", can("clear"), (c) => setBanner(c, c.var.app, null));

// Apart from the overview: it reads every player once an hour, so only who opens that page asks for it.
pages.get("/:app/stats", can("read"), async (c) => {
  const asked = read(c, statsPart, c.req.query());
  if ("no" in asked) return asked.no;
  const { days, source } = asked.ok;
  return c.json(source === undefined ? ((await object(c).stats(days)) satisfies Stats) : ((await object(c).sourceStats(days, source)) satisfies SourceStats));
});

/** How often each action was done on each day, as a file. Counts only, so every member may have it. */
pages.get("/:app/stats/csv", can("read"), async (c) => {
  const asked = read(c, actionDays, c.req.query());
  if ("no" in asked) return asked.no;
  const { days } = asked.ok;
  return c.body(actionLines(await object(c).actionDays(days)), 200, file(`actions-${days}-days-${dateOf(Date.now())}.csv`, CSV));
});

/* Boards. */

pages.post("/:app/boards", can("boards"), live, upTo(16 * 1024), async (c) => {
  const asked = await body(c, saveBoards);
  if ("no" in asked) return asked.no;
  if (!may(c.var.actor.role, "manage", c.var.place.state) && opensUp(asked.ok, { boards: await object(c).boards() })) return refuse(c, "not_allowed");
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).saveBoards(asked.ok.boards, asked.ok.check, c.var.app.room)));
});

/** A line without `show` and `look`, which the pages do not draw. */
const line = ({ place, player, handle, name, tag, label, score, tiebreak, period, hidden }: PlaceLine) => ({ place, player, handle, name, tag, label, score, tiebreak, period, hidden });
const given = (c: Context) => ({ ...c.req.query(), board: c.req.param("board") });

pages.get("/:app/boards/:board/top", can("read"), async (c) => {
  const asked = read(c, boardPart.extend({ from: cursor.optional() }), given(c));
  if ("no" in asked) return asked.no;
  const { board, from, ...part } = asked.ok;
  const said = await object(c).top(board, part, 100, from);
  if ("refused" in said) return answer(c, said);
  const { shown, unchecked, period = [], creation, creation_version, since, of, list, next } = said;
  return c.json({ board, shown, unchecked, period, creation, creation_version, since, of, list: list.map(line), next: cursorText(next) } satisfies Top);
});

// A POST, although it only reads: a player's id never goes into an address.
pages.post("/:app/boards/:board/find", can("read"), small, async (c) => {
  const asked = await body(c, boardPart.omit({ board: true }).extend({ player: playerId }));
  if ("no" in asked) return asked.no;
  const board = read(c, boardKey, c.req.param("board"));
  if ("no" in board) return board.no;
  const { player, ...part } = asked.ok;
  const said = await object(c).view(board.ok, part, player);
  if ("refused" in said) return answer(c, said);
  const { shown, unchecked, period = [], creation, creation_version, since, of, place, better, list } = said;
  return c.json({ board: board.ok, shown, unchecked, period, creation, creation_version, since, of, place, better, list: list.map(line) } satisfies Found);
});

pages.get("/:app/boards/:board/buckets", can("read"), async (c) => {
  const asked = read(c, boardPart, given(c));
  if ("no" in asked) return asked.no;
  const { board, ...part } = asked.ok;
  return answer(c, await object(c).buckets(board, part));
});

pages.get("/:app/boards/:board/periods", can("read"), async (c) => {
  const asked = read(c, periodsPart, given(c));
  if ("no" in asked) return asked.no;
  const { board, limit, from } = asked.ok;
  return answer(c, await object(c).periods(board, limit, from));
});

/** Scores that lie far from what is usual: app-object/unusual.ts. */
pages.get("/:app/boards/:board/unusual", can("read"), async (c) => {
  const board = read(c, boardKey, c.req.param("board"));
  if ("no" in board) return board.no;
  const said = await object(c).unusual(board.ok);
  if ("refused" in said) return answer(c, said);
  return c.json({ board: board.ok, list: said.list.map(({ player, handle, name, tag, label, place, period, score, hidden, hidden_by_you, times, at }) => ({ player, handle, name, tag, label, place, period, score, hidden, hidden_by_you, times, at })) } satisfies Unusual);
});
pages.post("/:app/boards/:board/unusual/fine", can("manage"), whole, small, async (c) => {
  const asked = await body(c, z.strictObject({ player: playerId, period: period.nullable().optional() }));
  if ("no" in asked) return asked.no;
  const board = read(c, boardKey, c.req.param("board"));
  if ("no" in board) return board.no;
  await noted(c, "player.fine");
  return answer(c, await object(c).markFine(asked.ok.player, board.ok, asked.ok.period ?? ""));
});

/** Scores that wait for a yes: app-object/waiting.ts. A person can answer too, for when the server is down. The proof is on no page. */
pages.get("/:app/boards/:board/waiting", can("read"), async (c) => {
  const board = read(c, boardKey, c.req.param("board"));
  if ("no" in board) return board.no;
  const said = await object(c).waiting(board.ok);
  return "refused" in said ? answer(c, said) : c.json({ board: board.ok, ...said } satisfies Waiting);
});
pages.post("/:app/waiting", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ id: proofId, ok: z.boolean() }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.proof");
  return answer(c, await object(c).answerProof(asked.ok.id, asked.ok.ok, c.var.app.room));
});

/** The whole list of one period for a spreadsheet, a piece at a time. It gives out every player on it, as the export does. */
pages.get("/:app/boards/:board/csv", can("clear"), fresh, async (c) => {
  const asked = read(c, boardPart, given(c));
  if ("no" in asked) return asked.no;
  const { board, ...sent } = asked.ok;
  // Asked first, so that a refusal is an answer and not a broken file. The period is fixed here: a file that is read over midnight stays one period.
  const [first, { names }] = await Promise.all([object(c).top(board, sent, 1), object(c).setup()]);
  if ("refused" in first) return answer(c, first);
  await trail(c.env.DB, c.var.actor, `board.file ${board}`, c.var.app.id, true).run();
  const days = first.period ?? []; // None on a board with a list for each creation.
  const part = { ...sent, ...(days[0] && { period: days }) };
  return sendLines(c, csvLines(c.env, c.var.app, board, part, !!names), { app: c.var.app.id }, file([board, sent.creation, ...days, sent.segment].filter(Boolean).join("-") + ".csv", CSV));
});

/* Teams: app-object/team.ts. The developer's server makes them. Here a member of the studio reads them, and answers for a name. */

pages.get("/:app/boards/:board/teams", can("read"), async (c) => {
  const asked = read(c, boardPart.omit({ segment: true }).extend({ from: cursor.optional() }), given(c));
  if ("no" in asked) return asked.no;
  const { board, from, ...part } = asked.ok;
  const said = await object(c).boardTeams(board, part, 100, from, false);
  if ("refused" in said) return answer(c, said);
  return c.json({ ...said, next: cursorText(said.next) } as TeamTop);
});

pages.get("/:app/teams", can("read"), async (c) => {
  const asked = read(c, teamsPage, c.req.query());
  return "no" in asked ? asked.no : c.json((await object(c).teams(asked.ok.limit, asked.ok.from)) satisfies TeamList);
});

const whichTeam = z.strictObject({ team: playerId });

pages.post("/:app/teams/find", can("read"), small, async (c) => {
  const asked = await body(c, whichTeam);
  if ("no" in asked) return asked.no;
  const found = await object(c).team(asked.ok.team);
  return found ? c.json(found satisfies TeamInfo) : refuse(c, "no_team");
});

pages.post("/:app/teams/name", can("manage"), live, small, async (c) => {
  const asked = await body(c, decisionOn(whichTeam.shape));
  if ("no" in asked) return asked.no;
  await noted(c, "team.name");
  return answer(c, await object(c).decideTeamName(asked.ok.team, asked.ok.decision, c.var.app.room, asked.ok.name));
});

/* Players. Every call is a POST, because it names a player. */

const who = z.strictObject({ player: playerId });

/** An id, or a public name with or without its number, or the beginning of one. Both are in the body, as every id is. No name has one of the characters that are left out, so an email address is refused. */
const idOrName = z.union([who, z.strictObject({ name: z.string().regex(/^[^@.:/\r\n]{1,40}$/u) })]);
const askedBy = (asked: z.output<typeof idOrName>) => ("name" in asked ? (["name", asked.name] as const) : (["player", asked.player] as const));

pages.get("/:app/players", can("read"), async (c) => {
  const asked = read(c, playersAsked, c.req.query());
  if ("no" in asked) return asked.no;
  const { played, limit, from, source, signed_in } = asked.ok;
  if (!played) return c.json((await inPieces<never>(limit, from, (limit, from) => object(c).players(limit, from, source, signed_in))) satisfies PlayerList);
  const said = await inPieces<never>(limit, from, (limit, from) => object(c).playersOfToday(limit, from));
  // The counts go by the real day, and the players of a test app by its own clock.
  return c.json({ ...said, ...(said.day && c.var.app.test_of !== null && { day: { ...said.day, players: null } }) } satisfies PlayerList);
});

const PIECES = 20; // shortcut: 100,000 players in one request. In a larger app, players who came long ago take some presses on "Show more" first. Then walk from the oldest too.
/** One page of a list that the app walks a piece at a time. What the first piece says beside the players stays. */
async function inPieces<No extends Refusal = never>(limit: number, from: number | undefined, piece: (limit: number, from?: number) => Promise<PlayerList | No>): Promise<PlayerList | No> {
  const page = await piece(limit, from);
  if ("refused" in page) return page;
  for (let read = 1; page.next !== null && page.players.length < limit && read < PIECES; read++) {
    const more = await piece(limit - page.players.length, Number(page.next));
    if ("refused" in more) return more;
    page.players.push(...more.players);
    page.next = more.next;
  }
  return page;
}

pages.post("/:app/players/find", can("read"), small, async (c) => {
  const asked = await body(c, idOrName);
  if ("no" in asked) return asked.no;
  const app = object(c);
  const found = "player" in asked.ok ? await app.places(asked.ok.player) : null;
  if (!found) {
    const [by, text] = askedBy(asked.ok);
    const some = await app.findPlayers(by, text);
    return "player" in asked.ok && !some.players.length ? refuse(c, "no_player") : c.json(some satisfies PlayersFound);
  }
  // The messages stand beside what the engine says of the player, for our page only.
  const wrote = readsMessages(c) ? await app.listFeedback({ id: found.player }) : null;
  return c.json({ ...found, ...(wrote && "feedback" in wrote && wrote.feedback.length > 0 && { feedback: wrote.feedback }) } satisfies PlayerInfo);
});

pages.post("/:app/players/copy", can("clear"), whole, small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  await noted(c, "player.copy");
  const copy = await object(c).player(asked.ok.player);
  return copy ? c.body(JSON.stringify(await withMoves(c.env, c.var.app, copy), null, 2), 200, file("player-copy.json", "application/json")) : refuse(c, "no_player");
});

pages.post("/:app/players/delete", can("clear"), small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  await noted(c, "player.delete");
  const said = await erasePlayer(c.env, c.var.app, asked.ok.player);
  if (!("refused" in said) || said.refused !== "match_not_told") return answer(c, said);
  // A person sends nothing again, and the app goes on telling the match by itself.
  const { refused: _, retry_after: __, ...done } = said;
  return c.json({ ...done, matches_pending: true });
});

pages.post("/:app/players/remove-entry", can("clear"), whole, small, async (c) => {
  // A board for all time has no period, and PlayerInfo says null.
  const asked = await body(c, z.strictObject({ player: playerId, board: boardKey, period: period.nullable().optional(), ...ofCreation }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.entry");
  return answer(c, await object(c).removeEntry(asked.ok.player, asked.ok.board, asked.ok.period ?? "", asked.ok.creation, asked.ok.creation_version));
});

pages.post("/:app/players/progress", can("read"), small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  const said = await object(c).playerProgress(asked.ok.player);
  return said ? c.json(said satisfies PlayerProgress) : refuse(c, "no_player");
});

/* Purchases: worker/calls/purchases.ts. Whoever may read the app may read these, and nobody can change one. */
pages.get("/:app/purchases", can("read"), async (c) => c.json((await purchasesOfApp(c.env, c.var.app)) satisfies PurchasesOfApp));

pages.post("/:app/players/purchases", can("read"), small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  const said = await object(c).purchases(asked.ok.player);
  return "refused" in said ? answer(c, said) : c.json(said satisfies PurchasesOfPlayer);
});

// The group of one league in which a player is this week: their progress has the line only.
pages.post("/:app/players/league", can("read"), small, async (c) => {
  const asked = await body(c, who.extend({ league: leagueKey }));
  if ("no" in asked) return asked.no;
  const said = await object(c).league(asked.ok.league, asked.ok.player);
  return "refused" in said ? answer(c, said) : c.json(said satisfies LeagueGroup);
});

pages.post("/:app/players/hidden", can("manage"), live, small, async (c) => {
  const asked = await body(c, who.extend(hiddenFrom.shape));
  if ("no" in asked) return asked.no;
  await noted(c, "player.hide");
  return answer(c, await object(c).hide(asked.ok.player, asked.ok.from, c.var.app.room));
});

// The code is in this one answer. We keep its hash only.
pages.post("/:app/players/move-code", can("manage"), live, small, async (c) => {
  const asked = await body(c, who.extend(moveCode.shape));
  if ("no" in asked) return asked.no;
  await noted(c, "player.new_device");
  return answer(c, await object(c).moveCode(asked.ok.player, asked.ok.kind, c.var.app.room));
});

// The developer only keeps a player while a question about them is open. A player has a right to it, so a stopped app takes it too.
// To lift it is a yes, which a stopped app refuses as the API does.
pages.post("/:app/players/restricted", can("clear"), whole, small, async (c) => {
  const asked = await body(c, who.extend(restriction.shape));
  if ("no" in asked) return asked.no;
  if (!asked.ok.on && c.var.place.frozen) return refuse(c, "studio_frozen");
  const closed = asked.ok.on ? null : shut(c.var.app);
  if (closed) return refuse(c, closed);
  await noted(c, "player.restrict");
  return answer(c, await object(c).restrict(asked.ok.player, asked.ok.on, c.var.app.room));
});

// For a player whose secret was stolen. Also on a suspended app: it only takes away.
pages.post("/:app/players/end-secrets", can("clear"), whole, small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  await noted(c, "player.end_secrets");
  return answer(c, await object(c).endSecrets(asked.ok.player));
});

/*
 * Support work on one player. The browser makes `key` for each change, so that a change that is sent again counts once.
 * Every call that copies, deletes, hides or changes one player has a line in the trail. It has the kind of change only, and never the player: before the app's object has read it, any word can stand where a currency should.
 * The line is written first, so that no change is without one. So it says that the change was asked for: we may have refused it, or counted it before.
 */
const change = who.extend({ key: eventKey });
const noted = (c: Context<Page>, what: string) => trail(c.env.DB, c.var.actor, `${what} (asked for)`, c.var.app.id, true).run();

pages.post("/:app/players/points", can("manage"), live, small, async (c) => {
  const asked = await body(c, change.extend(points.shape));
  if ("no" in asked) return asked.no;
  const { player, key, ...sent } = asked.ok;
  await noted(c, "player.points");
  return answer(c, await object(c).points(player, sent, key, c.var.app.room, "app"));
});

pages.post("/:app/players/counters", can("manage"), live, small, async (c) => {
  const asked = await body(c, change.extend({ counter: ruleKey, add: points.shape.amount }));
  if ("no" in asked) return asked.no;
  const { player, key, ...sent } = asked.ok;
  await noted(c, "player.counter");
  return answer(c, await object(c).counter(player, sent, key, c.var.app.room));
});

/* The AI check of names: app-object/name-check.ts. */
pages.get("/:app/names/check", can("read"), async (c) => c.json((await object(c).nameChecks()) satisfies NameChecks));

pages.post("/:app/names/check", can("manage"), live, small, async (c) => {
  const asked = await body(c, nothingSent);
  if ("no" in asked) return asked.no;
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).checkNames(c.var.app.room), "names.check"));
});

/* A wording of the AI checks is tried before it is saved, with a text that the person made up. Nothing of it is stored or logged. The neurons are those of this app. */
const OF_PART = { names: "name_checks", messages: "feedback_checks", texts: "sent_checks" } as const;
pages.post("/:app/checks/try", can("manage"), live, upTo(16 * 1024), async (c) => {
  const asked = await body(c, wordingTry);
  if ("no" in asked) return asked.no;
  const { part, text } = asked.ok;
  const country = asked.ok.part === "names" ? asked.ok.country : null;
  const { id, test_of } = c.var.app;
  const words = ownWords(part, asked.ok.words);
  if (test_of !== null) return c.json({ yours: testTry(part, text), ours: testTry(part, text) } satisfies WordingTried);
  if (await madeForChildren(c.env.DB, id)) return refuse(c, "not_for_children", { features: [OF_PART[part]] });
  if (!hasModel(c.env)) return refuse(c, "no_ai_checks");
  // Ours costs neurons too, so it is asked only when it is another question. The one about the country is none without a country.
  const other = words && (country !== null || Object.keys(words).some((field) => field !== "question_there"));
  const [yours, ours] = await Promise.all([tryWords(c.env, id, part, text, words, country), other && tryWords(c.env, id, part, text, null, country)]);
  if (typeof yours === "string") return yours === "odd" && words ? refuse(c, "wording_unanswered") : noVerdict(c, yours);
  if (typeof ours === "string") return noVerdict(c, ours);
  return c.json({ yours, ours: ours || yours } satisfies WordingTried);
});

/*
 * Player names. A visitor of a public board can report one, and here the developer answers it.
 */
pages.get("/:app/players/reported", can("read"), async (c) => c.json((await object(c).reportedNames()) satisfies ReportedNames));

pages.get("/:app/players/refused", can("read"), async (c) => c.json((await object(c).refusedNames()) satisfies RefusedNames));

pages.post("/:app/players/name", can("manage"), live, small, async (c) => {
  const asked = await body(c, decisionOn(who.shape));
  if ("no" in asked) return asked.no;
  await noted(c, "player.name");
  return answer(c, await object(c).decideName(asked.ok.player, asked.ok.decision, c.var.app.room, asked.ok.name));
});

pages.post("/:app/players/keep-name", can("manage"), live, small, async (c) => {
  const asked = await body(c, who.extend({ name: z.string().min(1).max(64), on: z.boolean() }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.keep_name");
  const { player, name, on } = asked.ok;
  return answer(c, await object(c).keepName(player, name, on, c.var.app.room));
});

/*
 * What players wrote to the developer: app-object/feedback.ts. A viewer sees on the page of the app how many are new, and reads them only where the studio turned that on. No agent reads one, and no log has a text.
 */
pages.get("/:app/feedback", can("read"), async (c) => {
  if (!readsMessages(c)) return refuse(c, whyNot(c.var.place.role, "messages", c.var.place.state) ?? "not_allowed");
  const asked = read(c, feedbackPart, c.req.query());
  return "no" in asked ? asked.no : c.json((await object(c).feedbackPage(asked.ok)) satisfies FeedbackList);
});

pages.post("/:app/feedback/done", can("boards"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ id: feedbackId, done: z.boolean() }));
  if ("no" in asked) return asked.no;
  const said = await object(c).finishFeedback(asked.ok.id, asked.ok.done, c.var.app.room);
  return "refused" in said ? answer(c, said) : c.json(said satisfies FeedbackDone);
});

pages.post("/:app/feedback/delete", can("clear"), whole, small, async (c) => {
  const asked = await body(c, z.union([z.strictObject({ id: feedbackId }), z.strictObject({ all: z.literal(true) }), z.strictObject({ empty_guests: z.literal(true) })]));
  if ("no" in asked) return asked.no;
  const said = await object(c).clearFeedback(asked.ok);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, said.removed ? "feedback.delete" : null)); // Not whose they were.
});

/** The one answer to a message. It goes into the player's inbox. The line in the trail does not say to whom. */
pages.post("/:app/feedback/answer", can("boards"), live, small, async (c) => {
  const asked = await body(c, feedbackAnswer.extend({ id: feedbackId }));
  if ("no" in asked) return asked.no;
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).answerFeedback(asked.ok.id, asked.ok.text, c.var.app.room), "feedback.answer"));
});

/*
 * News for all players: app-object/news.ts. No page shows the inbox of a player here: it is in the copy of their data.
 */
pages.get("/:app/messages", can("read"), async (c) => {
  const of = (share: number) => Math.floor((c.var.app.room.strangers * share) / 100);
  return c.json({ ...(await object(c).listNews()), gift_rows: { signed_in: of(SOCIAL_SHARE), everyone: of(GAME_SHARES.open_social) } } satisfies NewsList);
});

/** To a few players. The line in the trail does not say who they are. */
pages.post("/:app/messages", can("manage"), live, letter, async (c) => {
  const asked = await body(c, z.strictObject({ key: eventKey, send: messageSend }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.message");
  return answer(c, await object(c).sendMessages(asked.ok.send, asked.ok.key, c.var.app.room));
});

// A gift is worth what points are, and a push rings on every device. So who may not give points may write both in a draft only.
// Without `id` it makes one. What is published over a draft is live, and news that is live never becomes a draft again.
for (const [path, draft] of [["news", false], ["news/save", true]] as const)
  pages.post(`/:app/${path}`, can("boards"), live, letter, async (c) => {
    const asked = await body(c, z.strictObject({ id: messageId.optional(), news: newsInput }));
    if ("no" in asked) return asked.no;
    const why = whyNot(c.var.actor.role, "manage", c.var.place.state);
    if (why && !draft && asked.ok.news.message.gift) return refuse(c, why);
    const said = await object(c).saveNews(asked.ok.news, { id: asked.ok.id, draft, may_ring: !why }, c.var.app.room);
    return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, `news.${draft ? "save" : "publish"}`));
  });

pages.post("/:app/news/delete", can("boards"), whole, small, async (c) => {
  const asked = await body(c, z.strictObject({ id: messageId }));
  if ("no" in asked) return asked.no;
  const said = await object(c).endNews(asked.ok.id);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, said.removed ? "news.end" : null));
});

/* Push: app-object/push.ts. No page says who has a device. */
pages.get("/:app/push", can("read"), async (c) => c.json((await pushOfApp(c.env, c.var.app)) satisfies PushPage));

pages.get("/:app/push/reach", can("boards"), async (c) => c.json(await object(c).newsReach()));

/** It rings on the phone of a real person. The line in the trail does not say whose. */
pages.post("/:app/push/test", can("manage"), live, small, async (c) => {
  const asked = await body(c, pushTest);
  if ("no" in asked) return asked.no;
  await noted(c, "push.test");
  return answer(c, await object(c).testPush(asked.ok.player, asked.ok.device, c.var.app.room, asked.ok.group));
});

/* Crash reports and A/B tests: app-object/crash.ts and experiment.ts. Their settings go through the setup. A stranger can write what is in a report, so no agent gets one. */
pages.get("/:app/crashes", can("read"), async (c) => {
  const asked = read(c, crashList, c.req.query());
  return "no" in asked ? asked.no : c.json((await object(c).crashes(asked.ok.state)) satisfies Crashes);
});

pages.get("/:app/crashes/:crash", can("read"), async (c) => {
  const id = read(c, crashId, c.req.param("crash"));
  if ("no" in id) return id.no;
  const said = await object(c).crash(id.ok);
  return "refused" in said ? answer(c, said) : c.json(said satisfies CrashInfo);
});

pages.post("/:app/crashes/mark", can("boards"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ crash: crashId, as: crashMark }));
  if ("no" in asked) return asked.no;
  const { crash, as } = asked.ok;
  return cannotFix(c, crash, as) ?? answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).markCrash(crash, as, c.var.app.room), "crash.mark"));
});

pages.post("/:app/crashes/delete", can("clear"), whole, small, async (c) => {
  const asked = await body(c, z.union([z.strictObject({ crash: crashId }), z.strictObject({ all: z.literal(true) }), z.strictObject({ once: z.literal(true) })]));
  if ("no" in asked) return asked.no;
  const said = await object(c).clearCrashes(asked.ok);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, said.removed ? "crash.delete" : null));
});

pages.get("/:app/experiments", can("read"), async (c) => c.json((await object(c).experiments()) satisfies Experiments));

pages.post("/:app/players/experiments", can("read"), small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  const said = await object(c).playerExperiments(asked.ok.player);
  return "refused" in said ? answer(c, said) : c.json(said satisfies PlayerExperiments);
});

/* Game saves: app-object/saves.ts. The page shows which there are, and never what is in one. */

pages.post("/:app/players/saves/delete", can("clear"), whole, small, async (c) => {
  const asked = await body(c, who.extend({ slot: saveSlot }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.save");
  return answer(c, await deleteSave(c.env, c.var.app, { id: asked.ok.player }, asked.ok.slot));
});

pages.post("/:app/saves/delete", can("clear"), whole, small, async (c) => {
  // Before the first piece, and not after the last one: the first call decides, and then the clean-up of the night takes the rest, also when nobody asks again.
  if (await object(c).savesWait()) await trail(c.env.DB, c.var.actor, "saves.delete", c.var.app.id, true).run();
  return answer(c, await object(c).clearSaves());
});

/*
 * What players own, and gift codes: app-object/items.ts and app-object/gift-codes.ts. The items themselves are in the setup.
 * As for the setup, a member may do it while only the developer's server uses it. What games may use needs an owner or an admin, and so do codes, because whoever has one gets something.
 */
const mayManage = (c: Context<Page>) => may(c.var.actor.role, "manage", c.var.place.state);

pages.get("/:app/items", can("read"), async (c) => {
  const [{ items }, items_owned, setup] = await Promise.all([object(c).itemList(false), object(c).itemsOwned(), object(c).setup()]);
  return c.json({ items, items_owned, item_use: (setup as { item_use?: ItemUse }).item_use ?? null } satisfies ItemsPage);
});

pages.get("/:app/items/owners", can("read"), async (c) => c.json((await object(c).itemOwners()) satisfies ItemOwners));

pages.post("/:app/players/items", can("read"), small, async (c) => {
  const asked = await body(c, who);
  return "no" in asked ? asked.no : answer(c, (await object(c).itemsOf({ id: asked.ok.player })) satisfies PlayerItems | { refused: string });
});

pages.post("/:app/players/items/log", can("read"), small, async (c) => {
  const asked = await body(c, who.extend(itemLogPart.shape));
  if ("no" in asked) return asked.no;
  const { player, ...part } = asked.ok;
  return answer(c, (await object(c).itemLog(player, part)) satisfies ItemLog | { refused: string });
});

pages.post("/:app/players/items/change", can("boards"), live, small, async (c) => {
  const asked = await body(c, change.extend(itemChange.shape));
  if ("no" in asked) return asked.no;
  if (!mayManage(c) && (((await object(c).setup()) as { item_use?: ItemUse }).item_use?.from ?? "server") !== "server") return refuse(c, "not_allowed");
  const { player, key, ...sent } = asked.ok;
  await noted(c, "player.item");
  return answer(c, await object(c).changeItem(player, sent, key, c.var.app.room));
});

pages.get("/:app/gift-codes", can("read"), async (c) => c.json((await object(c).giftCodes()) satisfies GiftCodes));

pages.post("/:app/players/gift-codes", can("read"), small, async (c) => {
  const asked = await body(c, who);
  return "no" in asked ? asked.no : c.json((await object(c).codesOf(asked.ok.player)) satisfies PlayerCodes);
});

pages.put("/:app/gift-codes/:batch", can("boards"), live, small, async (c) => {
  const batch = read(c, ruleKey, c.req.param("batch"));
  if ("no" in batch) return batch.no;
  const asked = await body(c, codeBatch);
  if ("no" in asked) return asked.no;
  const old = (await object(c).giftCodes()).batches.find(({ key }) => key === batch.ok);
  if (!mayManage(c) && [asked.ok.from, old?.from ?? "server"].some((from) => from !== "server")) return refuse(c, "not_allowed");
  const said = await object(c).saveGiftCodes(batch.ok, asked.ok, c.var.app.room);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, "result" in said && said.result === "same" ? null : `gift_code.save ${batch.ok}`));
});

/** The codes are in this one answer. `key` is of the browser, so that a request that is sent again makes no more of them. */
pages.post("/:app/gift-codes/:batch/codes", can("manage"), live, small, async (c) => {
  const batch = read(c, ruleKey, c.req.param("batch"));
  if ("no" in batch) return batch.no;
  const asked = await body(c, moreCodes.extend({ key: eventKey }));
  if ("no" in asked) return asked.no;
  const said = await object(c).makeGiftCodes(batch.ok, asked.ok.count, asked.ok.key, c.var.app.room);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, `gift_code.make ${batch.ok}`));
});

pages.delete("/:app/gift-codes/:batch", can("clear"), whole, async (c) => {
  const batch = read(c, ruleKey, c.req.param("batch"));
  if ("no" in batch) return batch.no;
  const said = await object(c).deleteGiftCodes(batch.ok);
  return c.json(await noteChange(c.env.DB, c.var.actor, c.var.app, said, said.deleted ? `gift_code.delete ${batch.ok}` : null));
});

pages.post("/:app/players/feedback", can("manage"), live, small, async (c) => {
  const asked = await body(c, who.extend({ stop: z.boolean() }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.feedback");
  return answer(c, await object(c).stopFeedback(asked.ok.player, asked.ok.stop, c.var.app.room));
});

pages.get("/:app/social", can("read"), async (c) => c.json((await object(c).socialCounts()) satisfies SocialCounts));

pages.post("/:app/players/social", can("read"), small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  const said = await object(c).socialOf(asked.ok.player);
  return said ? c.json(said satisfies PlayerSocial) : refuse(c, "no_player");
});

pages.post("/:app/players/links", can("clear"), whole, small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  await noted(c, "player.links");
  const [app, one] = [object(c), { id: asked.ok.player }];
  const said = await app.inviteLinks(one);
  if ("refused" in said) return answer(c, said);
  for (const { code } of said.links) await app.removeInviteLink(one, code);
  return c.json({ ended: said.links.length });
});

/** Out of every group, and no more: a no to groups is the player's own word. */
pages.post("/:app/players/groups", can("clear"), whole, small, async (c) => {
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  await noted(c, "player.groups");
  const [app, one] = [object(c), { id: asked.ok.player }];
  const said = await app.groups(one);
  if ("refused" in said) return answer(c, said);
  const keys = Object.keys(said.groups);
  const now = keys.length ? await app.setGroups(one, { groups: Object.fromEntries(keys.map((key) => [key, null])) }, c.var.app.room) : said;
  return "refused" in now ? answer(c, now) : c.json({ left: keys.length });
});

/*
 * What players build and share: app-object/creations.ts. Its words need the same right as messages. A viewer without it sees the counts. No log has a title.
 */
const wordsOfPlayers: MiddlewareHandler<Page> = async (c, next) => (readsMessages(c) ? next() : refuse(c, whyNot(c.var.place.role, "messages", c.var.place.state) ?? "not_allowed"));
const whichCreation = z.strictObject({ code: creationCode });

pages.get("/:app/creations/counts", can("read"), async (c) => c.json((await object(c).creationCounts()) satisfies CreationCounts));

pages.get("/:app/creations", can("read"), wordsOfPlayers, async (c) => {
  const asked = read(c, creationQueue, c.req.query());
  if ("no" in asked) return asked.no;
  const said = await object(c).creationQueue(asked.ok);
  return "refused" in said ? answer(c, said) : c.json({ creations: said.creations, next: said.cursor ?? null } satisfies CreationList);
});

pages.get("/:app/creations/:code", can("read"), wordsOfPlayers, async (c) => {
  const code = read(c, creationCode, c.req.param("code"));
  if ("no" in code) return code.no;
  const said = await object(c).creation(code.ok);
  return "refused" in said ? answer(c, said) : c.json(said satisfies CreationOpened);
});

pages.post("/:app/creations/decide", can("boards"), live, small, async (c) => {
  const asked = await body(c, creationDecision.safeExtend(whichCreation.shape));
  if ("no" in asked) return asked.no;
  const { code, ...sent } = asked.ok;
  const said = await object(c).decideCreation(code, sent, c.var.app.room);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, sent.decision === "keep" ? `creation.keep ${code}` : `creation.take_down ${code} ${sent.reason}`));
});

pages.post("/:app/creations/delete", can("clear"), whole, small, async (c) => {
  const asked = await body(c, whichCreation);
  if ("no" in asked) return asked.no;
  const { code } = asked.ok;
  const player = await object(c).makerOfCreation(code);
  const said = player === null ? { deleted: false } : await deleteCreation(c.env, c.var.app, { id: player }, code);
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, said, "deleted" in said && said.deleted ? `creation.delete ${code}` : null));
});

pages.post("/:app/players/creations", can("manage"), live, small, async (c) => {
  const asked = await body(c, who.extend(creationStop.shape));
  if ("no" in asked) return asked.no;
  await noted(c, "player.creations");
  return answer(c, await object(c).stopCreations(asked.ok.player, asked.ok.stop, c.var.app.room));
});

/*
 * The clean-up after an attack: the guests that the game made in a stretch of time. With `check` they are only counted.
 * One part of them in a call, so that no call asks D1 too much: the page asks again while `more` is true. It only takes away, as one deletion does.
 */
pages.post("/:app/players/remove-made", can("clear"), whole, small, async (c) => {
  const asked = await body(c, madeBetween);
  if ("no" in asked) return asked.no;
  if (!asked.ok.check) await noted(c, "player.remove_made");
  const said = await object(c).removeGuests(asked.ok);
  if (!("deleted" in said)) return c.json(said satisfies RemovedMade);
  const { removed, more, deleted, at } = said;
  // The list in D1, as for one deletion. The app's own list has them already, so a restore keeps them out even when this fails.
  await Promise.all(deleted.map((hash) => recordDeletion(c.env, c.var.app, hash, at)));
  return c.json({ removed, more } satisfies RemovedMade);
});

// A player's ledger, a page at a time.
pages.post("/:app/players/history", can("read"), small, async (c) => {
  const asked = await body(c, who.extend(pointsPart.shape));
  if ("no" in asked) return asked.no;
  const { player, ...part } = asked.ok;
  return answer(c, await object(c).pointsLines(player, part));
});

pages.post("/:app/players/streaks", can("manage"), live, small, async (c) => {
  const asked = await body(c, streakChange.safeExtend({ player: playerId, key: eventKey }));
  if ("no" in asked) return asked.no;
  const { player, key, ...sent } = asked.ok;
  await noted(c, "player.streak");
  return answer(c, await object(c).streak(player, sent, key, c.var.app.room));
});

pages.post("/:app/players/give-goal", can("manage"), live, small, async (c) => {
  const asked = await body(c, change.extend({ goal: ruleKey, ...goalGift.shape }));
  if ("no" in asked) return asked.no;
  const { player, key, goal, level } = asked.ok;
  await noted(c, "player.goal_give");
  return answer(c, await object(c).giveGoal(player, goal, level, key, c.var.app.room));
});

pages.post("/:app/players/remove-goal", can("manage"), live, small, async (c) => {
  const asked = await body(c, who.extend({ goal: ruleKey }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.goal");
  return answer(c, await object(c).removeGoal(asked.ok.player, asked.ok.goal));
});

/* Streaks, currencies, goals, counters, rules, leagues and live config. Boards have their own calls above. */

// Not `satisfies`: over RPC a comparison loses that it has three places.
pages.get("/:app/setup", can("read"), async (c) => c.json((await object(c).rules()) as Rewards));

// What sign-in needs outside the setup: worker/player-mail.ts.
pages.get("/:app/player-accounts", can("clear"), async (c) => c.json((await playerAccounts(c.env, c.var.app, (await object(c).setup()).sign_in ?? {})) satisfies PlayerAccounts));
// The sign-in page with what the form holds now. Nothing is saved.
pages.post("/:app/player-accounts/preview", can("clear"), upTo(64 * 1024), async (c) => {
  const asked = await body(c, previewed);
  if ("no" in asked) return asked.no;
  return c.json({ html: await previewOf(c.env, c.var.app, c.var.place.name, (await object(c).setup()).privacy_url ?? null, asked.ok) });
});

/* The scores that go to Steam: app-object/steam.ts. The mapping is a part of the setup. */

async function steamOf(c: Context<Page>): Promise<SteamSync> {
  const { app } = c.var;
  const [{ results }, now] = await Promise.all([
    c.env.DB.prepare("SELECT steam_app, app FROM steam_app WHERE workspace = ? AND (closing IS NULL OR app IS NOT NULL) ORDER BY created, steam_app").bind(app.workspace).all<{ steam_app: number; app: string | null }>(),
    object(c).steam(),
  ]);
  return { app_id: results.find((one) => one.app === app.id)?.steam_app ?? null, choices: app.test_of ? [] : results.filter((one) => one.app === null || one.app === app.id).map(({ steam_app }) => steam_app), ...now };
}
pages.get("/:app/steam", can("read"), async (c) => c.json((await steamOf(c)) satisfies SteamSync));

pages.put("/:app/steam", can("manage"), live, small, async (c) => {
  const asked = await body(c, goneSteamApp);
  if ("no" in asked) return asked.no;
  if (c.var.app.test_of) return refuse(c, "steam_live_only");
  const said = await object(c).connectSteam(c.var.actor, asked.ok.app_id);
  return "refused" in said ? answer(c, said) : c.json((await steamOf(c)) satisfies SteamSync);
});
// It only takes away, so neither a closed app nor a limit stops it.
pages.delete("/:app/steam", can("clear"), small, async (c) => {
  const asked = read(c, takeOff, (await json(c)) ?? {});
  if ("no" in asked) return asked.no;
  if (asked.ok.take_off) {
    if (await steamWaits(c.env, c.var.app.workspace, c.var.app.id)) return refuse(c, "closed_for_now"); // The players are not back yet.
    await object(c).leaveSteam(c.var.actor);
  } else await object(c).disconnectSteam(c.var.actor);
  return c.json((await steamOf(c)) satisfies SteamSync);
});

pages.post("/:app/steam/again", can("manage"), live, async (c) => answer(c, await object(c).sendSteamAgain(c.var.app.room)));

pages.get("/:app/steam/leaderboards", can("manage"), async (c) => {
  const { id, workspace } = c.var.app;
  const connected = await steamAppFor(c.env.DB, id);
  const key = connected === null ? null : await steamKeyOf(c.env.DB, workspace, connected);
  if (connected === null || !key) return refuse(c, "steam_not_connected");
  const said = await leaderboardsOf(connected, key);
  return "no" in said ? refuse(c, said.no) : c.json(said satisfies SteamLeaderboards);
});

// Boards too, so that a template is saved whole. `complete` stays with the API. A replay only checks.
const asked = replayChecks(
  setup.pick({ boards: true, streaks: true, currencies: true, goals: true, counters: true, rules: true, leagues: true, segments: true, config: true, guest_days: true, daily_draw_size: true, quiet_days: true, feedback_days: true, ledger_days: true, log_days: true, names: true, checks: true, check_config: true, show_platforms: true, feedback: true, friends: true, online: true, privacy_url: true, unique_visitors: true, sign_in: true, saves: true, teams: true, studio_from: true, ...partsPicked, check: true, replay: true }),
);

pages.post("/:app/setup", can("boards"), live, upTo(SETUP_BYTES), async (c) => {
  const sent = await body(c, asked);
  if ("no" in sent) return sent.no;
  const stop = onlyNamesOff(sent.ok) ? null : full(c.var.app, { writes: false, stranger: false });
  if (stop) return refuse(c, "over_budget", { product: stop.product, level: stop.level });
  if (!may(c.var.actor.role, "manage", c.var.place.state)) {
    const saved = await object(c).setup();
    if (reachesOut(sent.ok, saved) || opensUp(sent.ok, saved)) return refuse(c, "not_allowed");
  }
  if (sent.ok.replay) return answer(c, await object(c).replay(sent.ok, c.var.app.room));
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).saveSetup(sent.ok, c.var.app.room)));
});

/* Player segments: app-object/segment.ts. Everybody in the studio may see how many players are in one. Who they are is for whoever may take data out. */

pages.get("/:app/segments", can("read"), async (c) => c.json((await object(c).segments()) satisfies Segments));

pages.post("/:app/segments/count", can("boards"), live, small, async (c) => {
  const asked = await body(c, nothingSent);
  return "no" in asked ? asked.no : answer(c, await countSegments(c.env, c.var.app));
});

pages.get("/:app/segments/:segment/players", can("clear"), async (c) => {
  const key = read(c, ruleKey, c.req.param("segment"));
  if ("no" in key) return key.no;
  const asked = read(c, playersPage, c.req.query());
  if ("no" in asked) return asked.no;
  const said = await inPieces(asked.ok.limit, asked.ok.from, (limit, from) => object(c).segmentPlayers(key.ok, limit, from, asked.ok.source, asked.ok.signed_in));
  return "refused" in said ? refuse(c, said.refused) : c.json(said satisfies PlayerList);
});

pages.post("/:app/segments/:segment/find", can("clear"), small, async (c) => {
  const key = read(c, ruleKey, c.req.param("segment"));
  if ("no" in key) return key.no;
  const asked = await body(c, idOrName);
  if ("no" in asked) return asked.no;
  const [by, text] = askedBy(asked.ok);
  const said = await object(c).findInSegment(key.ok, by, text);
  return "refused" in said ? refuse(c, said.refused) : c.json(said satisfies PlayersFound);
});

pages.get("/:app/segments/:segment/csv", can("clear"), fresh, async (c) => {
  const key = read(c, ruleKey, c.req.param("segment"));
  if ("no" in key) return key.no;
  // Asked first, so that a refusal is an answer and not a broken file.
  if (!(await object(c).segments()).segments.some(({ segment }) => segment === key.ok)) return refuse(c, "unknown_segment");
  await trail(c.env.DB, c.var.actor, `segment.file ${key.ok}`, c.var.app.id, true).run();
  return sendLines(c, segmentLines(c.env, c.var.app, key.ok), { app: c.var.app.id }, file(`segment-${key.ok}-${dateOf(Date.now())}.csv`, CSV));
});

/** Sets a counter that all players share. The line in the trail has its key and not the number. */
pages.post("/:app/counters", can("manage"), live, small, async (c) => {
  const asked = await body(c, totalSet);
  if ("no" in asked) return asked.no;
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).setTotal(asked.ok, c.var.app.room), `counter.set ${asked.ok.counter}`));
});

/** Made-up players over some days, on a test app. The setup is the test app's own. */
pages.post("/:app/simulate", can("boards"), live, upTo(SETUP_BYTES), async (c) => {
  const sent = await body(c, simulate.omit({ setup: true }));
  if ("no" in sent) return sent.no;
  return c.var.app.test_of === null ? refuse(c, "not_a_test_app") : answer(c, await object(c).simulate(sent.ok, c.var.app.room));
});

/** One made-up player does what the member presses, on the rewards as they are. Nothing is saved, so a live app takes it too. */
pages.post("/:app/play", can("boards"), live, small, async (c) => {
  const sent = await body(c, play);
  return "no" in sent ? sent.no : answer(c, await object(c).play(sent.ok, c.var.app.room));
});

/* Webhooks. A secret is in an answer of its own, for whoever may manage the app. */

pages.get("/:app/webhooks", can("read"), async (c) => {
  const { webhooks, messages } = await object(c).webhooks();
  // The rest of an address can hold a key of the developer's own.
  const whole = may(c.var.actor.role, "clear", c.var.place.state);
  return c.json({ webhooks: webhooks.map(({ secret: _, url, ...hook }) => ({ ...hook, url: whole ? url : `${new URL(url).origin}/…` })), messages } satisfies Webhooks);
});

pages.post("/:app/webhooks", can("manage"), live, small, async (c) => {
  const asked = await body(c, webhook);
  if ("no" in asked) return asked.no;
  const said = await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).saveWebhook(asked.ok, c.var.app.room), "webhook.save");
  if (!("secret" in said)) return answer(c, said);
  const { secret: _, moved, ...hook } = said;
  if (moved) c.executionCtx.waitUntil(notify(c.env, c.var.actor.user, "webhook"));
  return c.json(hook satisfies WebhookLine);
});

pages.post("/:app/webhooks/secret", can("clear"), small, async (c) => {
  const asked = await body(c, oneWebhook);
  if ("no" in asked) return asked.no;
  const found = (await object(c).webhooks()).webhooks.find(({ id }) => id === asked.ok.id);
  return found ? c.json(await noteChange(c.env.DB, c.var.actor, c.var.app, { secret: found.secret }, "webhook.secret")) : refuse(c, "no_webhook");
});

pages.post("/:app/webhooks/new-secret", can("manage"), live, small, async (c) => {
  const asked = await body(c, oneWebhook);
  return "no" in asked ? asked.no : answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).newSecret(asked.ok.id, c.var.app.room), "webhook.new_secret"));
});

// Also on a suspended app: it only takes away.
pages.post("/:app/webhooks/remove", can("clear"), small, async (c) => {
  const asked = await body(c, oneWebhook);
  return "no" in asked ? asked.no : answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).removeWebhook(asked.ok.id), "webhook.remove"));
});

// What a message says can name players, so it is for whoever may manage the app, as the whole address is. A POST, although it only reads.
pages.post("/:app/webhooks/message", can("clear"), small, async (c) => {
  const asked = await body(c, sendAgain);
  return "no" in asked ? asked.no : answer(c, await object(c).webhookMessage(asked.ok.number));
});

/* The module that judges matches in place of a webhook. Nobody gets its code back here. */

pages.get("/:app/rules-module", can("read"), async (c) => c.json(await readModule(c)));

pages.put("/:app/rules-module", can("manage"), live, oneModule, async (c) => answer(c, await putModule(c, c.var.actor, await c.req.arrayBuffer())));

// The rooms that it runs alone, as counts.
pages.get("/:app/module-rooms", can("read"), async (c) => c.json(await readModuleRooms(c)));

// Also on a suspended app: it only takes away.
pages.delete("/:app/rules-module", can("clear"), async (c) => c.json(await removeModule(c, c.var.actor)));

pages.post("/:app/webhooks/send-again", can("manage"), live, small, async (c) => {
  const asked = await body(c, sendAgain);
  return "no" in asked ? asked.no : answer(c, await object(c).sendAgain(asked.ok.number, c.var.app.room));
});

pages.post("/:app/webhooks/test", can("manage"), live, small, async (c) => {
  const asked = await body(c, oneWebhook);
  return "no" in asked ? asked.no : answer(c, await object(c).testWebhook(asked.ok.id, c.var.app.room));
});

/* The keys that a game signs its scores with. The list has versions only, and a key is in an answer of its own. No call of /v1 and no answer of a tool has one. An agent that may manage everything can have one written to a file, over the link of worker/agent-links.ts. */

pages.get("/:app/signing-keys", can("read"), async (c) => c.json({ keys: await object(c).signingKeys() } satisfies SigningKeys));

pages.post("/:app/signing-keys", can("manage"), live, small, async (c) => {
  const asked = await body(c, nothingSent);
  if ("no" in asked) return asked.no;
  const said: Refusal | SigningKeyLine = await object(c).addSigningKey(c.var.app.room);
  return answer(c, "refused" in said ? said : await noteChange(c.env.DB, c.var.actor, c.var.app, said, `signing_key.add ${said.version}`));
});

pages.post("/:app/signing-keys/show", can("clear"), small, async (c) => {
  const asked = await body(c, oneSigningKey);
  if ("no" in asked) return asked.no;
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).signingKey(asked.ok.version), `signing_key.show ${asked.ok.version}`));
});

// Also on a suspended app: it only takes away.
pages.post("/:app/signing-keys/end", can("clear"), whole, small, async (c) => {
  const asked = await body(c, oneSigningKey);
  if ("no" in asked) return asked.no;
  return answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).endSigningKey(asked.ok.version), `signing_key.end ${asked.ok.version}`));
});

/* The test app, and its clock. Each body names what it does, so that an empty call does nothing. */

pages.post("/:app/test", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ test: z.literal(true) }));
  if ("no" in asked) return asked.no;
  const made = await createTestApp(c.env, c.var.actor, c.var.app);
  if (made === null) return refuse(c, await whyNoApp(c.env.DB));
  if (made === "name_taken") return refuse(c, made);
  return "refused" in made ? answer(c, made) : c.json({ id: made.id });
});

pages.post("/:app/clock", can("boards"), live, small, async (c) => {
  const asked = await body(c, forward);
  if ("no" in asked) return asked.no;
  return c.var.app.test_of === null ? refuse(c, "not_a_test_app") : answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).forward(asked.ok.forward_minutes, c.var.app.room), "clock.forward"));
});

pages.post("/:app/clock/reset", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ reset: z.literal(true) }));
  if ("no" in asked) return asked.no;
  return c.var.app.test_of === null ? refuse(c, "not_a_test_app") : answer(c, await noteChange(c.env.DB, c.var.actor, c.var.app, await object(c).resetClock(c.var.app.room), "clock.reset"));
});

pages.get("/:app/events", can("read"), async (c) => {
  const { events, today } = await object(c).events();
  return c.json({ events, today: c.var.app.test_of === null ? today : null } satisfies EventList);
});

/** The same events as a file. It gives out player ids, as the file of a board does. */
pages.get("/:app/events/csv", can("clear"), fresh, async (c) => {
  const asked = read(c, z.strictObject({}), c.req.query());
  if ("no" in asked) return asked.no;
  const lines = eventLines(await object(c).eventsForFile());
  await trail(c.env.DB, c.var.actor, "event.file", c.var.app.id, true).run();
  return c.body(lines, 200, file(`events-last-7-days-${dateOf(Date.now())}.csv`, CSV));
});

/* Keys. A key is made in the browser, and only its name, prefix, hash and kind arrive here. */

const prefix = z.string().regex(/^sr_sk_[A-Za-z0-9_-]{6}$/, "Send only the first 12 characters of the key.");
export const hash = z.string().regex(/^[0-9a-f]{64}$/, "Send the SHA-256 hash in hex, 64 characters.");

/** How much each key did on each day: worker/key-use.ts. Counts only. */
pages.get("/:app/keys/use", can("read"), async (c) => c.json({ days: await object(c).keyUse() } satisfies KeyUses));

pages.post("/:app/keys", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ name, prefix, hash, kind: z.enum(SECRET_KINDS).default("full") }));
  if ("no" in asked) return asked.no;
  const added = await addKey(c.env.DB, c.var.actor, c.var.app, asked.ok);
  if (typeof added === "string") return refuse(c, added);
  const { fresh, ...key } = added;
  if (fresh) c.executionCtx.waitUntil(notify(c.env, c.var.actor.user, "key"));
  return c.json(key);
});

// The old key's first characters are `prefix`, as in revoke. The new key's are `new_prefix`.
pages.post("/:app/keys/rotate", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ name, prefix, new_prefix: prefix, hash, overlap: z.boolean() }));
  if ("no" in asked) return asked.no;
  const turned = await rotateKey(c.env.DB, c.var.actor, c.var.app, asked.ok);
  if (typeof turned === "string") return refuse(c, turned);
  const { fresh, ...key } = turned;
  if (fresh) c.executionCtx.waitUntil(notify(c.env, c.var.actor.user, "key_rotated"));
  return c.json(key);
});

// Also on a suspended app: it only takes away.
pages.post("/:app/keys/revoke", can("clear"), small, async (c) => {
  const asked = await body(c, z.strictObject({ name, prefix }));
  if ("no" in asked) return asked.no;
  if (!(await revokeKey(c.env.DB, c.var.actor, c.var.app, asked.ok))) return refuse(c, "no_key");
  c.executionCtx.waitUntil(notify(c.env, c.var.actor.user, "key_revoked"));
  return c.json({ revoked: true });
});

/* Public keys. They are no secret, so we make them and show them at any time. */

const publicKey = z.string().regex(PUBLIC_KEY, "Send the whole public key.");

pages.get("/:app/public-keys", can("read"), async (c) => c.json({ keys: await publicKeysOf(c.env.DB, c.var.app) }));

pages.post("/:app/public-keys", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ name, origins }));
  if ("no" in asked) return asked.no;
  const added = await addPublicKey(c.env.DB, c.var.actor, c.var.app, asked.ok);
  return typeof added === "string" ? refuse(c, added) : c.json(added satisfies PublicKeyLine);
});

pages.patch("/:app/public-keys", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ key: publicKey, name: name.optional(), origins: origins.optional() }));
  if ("no" in asked) return asked.no;
  const changed = await changePublicKey(c.env.DB, c.var.actor, c.var.app, asked.ok);
  if (changed && asked.ok.origins) await closeOnline(c.env, [c.var.app], changed.key); // A website that is off the list keeps none, and the others open one again.
  return changed ? c.json(changed satisfies PublicKeyLine) : refuse(c, "no_public_key");
});

// Also on a suspended app: it only takes away.
pages.post("/:app/public-keys/revoke", can("clear"), small, async (c) => {
  const asked = await body(c, z.strictObject({ key: publicKey }));
  if ("no" in asked) return asked.no;
  if (!(await revokePublicKey(c.env.DB, c.var.actor, c.var.app, asked.ok.key))) return refuse(c, "no_public_key");
  await closeOnline(c.env, [c.var.app], asked.ok.key);
  return c.json({ revoked: true });
});

/* The profile of the app. worker/profile.ts has the rules, and worker/pictures.ts those of its screenshots. */

pages.get("/:app/profile", can("read"), async (c) => c.json((await profilePage(c.env, c.var.app)) satisfies ProfilePage));
pages.put("/:app/profile", can("manage"), live, upTo(16 * 1024), async (c) => {
  const asked = await body(c, profile);
  return "no" in asked ? asked.no : answer(c, await saveProfile(c.env, c.var.actor, c.var.app, asked.ok));
});
for (const shape of Object.keys(SHOTS) as (keyof typeof SHOTS)[])
  pages.post(`/:app/profile/screenshots/${shape}`, can("manage"), live, uploadLimit(`screenshot_${shape}`), (c) => addScreenshot(c, c.var.app, shape));
pages.put("/:app/profile/screenshots", can("manage"), live, upTo(8 * 1024), async (c) => {
  const asked = await body(c, screenshots);
  return "no" in asked ? asked.no : answer(c, await saveScreenshots(c.env, c.var.actor, c.var.app, asked.ok));
});
// The studio sees each one, also before our yes. The app stands in the query, so one of another app is not found.
pages.get("/:app/profile/screenshots/:id", can("read"), async (c) => (await privatePicture(c.env, c.req.param("id"), c.var.app.id)) ?? refuse(c, "not_found"));
pages.delete("/:app/profile/screenshots/:id", can("clear"), (c) => takeScreenshot(c, c.var.app, c.req.param("id")));

/* Its public page, in the directory. worker/directory.ts has the rules. */

pages.get("/:app/listing", can("read"), async (c) => {
  const listing = await listingOf(c.env, c.var.app);
  return c.json({ ...listing, sets: listing.open ? summarize(await object(c).setup()).sets : "" } satisfies ListingPage);
});

pages.post("/:app/listing/prove", can("manage"), live, small, async (c) => answer(c, await proveListing(c.env, c.var.app)));

pages.post("/:app/listing/ask", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ may_use_pictures: z.boolean().default(false) }));
  return "no" in asked ? asked.no : answer(c, await askListing(c.env, c.var.actor, c.var.app, asked.ok.may_use_pictures));
});

// Also on a suspended app: it only takes away.
pages.delete("/:app/listing", can("clear"), small, async (c) => answer(c, await removeListing(c.env, c.var.actor, c.var.app)));

/* Live rooms and ratings: app-object/rooms.ts. Players stand in the body of a request, never in an address. */

pages.get("/:app/rooms", can("read"), async (c) => {
  const asked = read(c, roomsPart, c.req.query());
  if ("no" in asked) return asked.no;
  const { rooms: list, next } = await object(c).serverRooms(asked.ok);
  return c.json(asked.ok.state ? ({ list, next } satisfies RoomList) : ({ ...(await object(c).roomNumbers()), list, next } satisfies Rooms));
});
/** Everybody in the studio sees the seats. The moves of the players are for an owner or an admin only. */
pages.get("/:app/rooms/:room", can("read"), async (c) => {
  const asked = read(c, roomRecordPart.extend({ room: roomId }), { ...c.req.query(), room: c.req.param("room") });
  if ("no" in asked) return asked.no;
  const known = await object(c).roomFor(asked.ok.room);
  if ("refused" in known) return answer(c, known);
  return c.json((may(c.var.actor.role, "manage", c.var.place.state) ? await withRecord(c.env, c.var.app, known, asked.ok.from) : { ...known, settings: null, data: null, lines: null, next: null }) as RoomPage);
});
/** A person decides when the server is down. */
pages.post("/:app/rooms/:room/result", can("manage"), live, small, async (c) => {
  const room = read(c, roomId, c.req.param("room"));
  if ("no" in room) return room.no;
  const asked = await body(c, roomAnswer);
  if ("no" in asked) return asked.no;
  await noted(c, "room.answer");
  return answer(c, await object(c).answerRoom(room.ok, asked.ok.result ?? null, c.var.app.room));
});
pages.post("/:app/rooms/:room/close", can("clear"), whole, small, async (c) => {
  const room = read(c, roomId, c.req.param("room"));
  if ("no" in room) return room.no;
  await noted(c, "room.close");
  return answer(c, await object(c).closeRoom(room.ok));
});
pages.post("/:app/players/ratings", can("read"), small, async (c) => {
  const asked = await body(c, who);
  return "no" in asked ? asked.no : answer(c, await object(c).ratings({ id: asked.ok.player }));
});
/** Back to the start: 1,000. The number of matches stays. */
pages.post("/:app/players/rating", can("manage"), live, small, async (c) => {
  const asked = await body(c, z.strictObject({ player: playerId, ladder: ruleKey }));
  if ("no" in asked) return asked.no;
  await noted(c, "player.rating");
  return answer(c, await object(c).resetRating(asked.ok.player, asked.ok.ladder, c.var.app.room));
});

/* Tournaments: app-object/tournament.ts. Players stand in the body of a request, never in an address. Whoever may read sees all of it, and only an owner or an admin steps in. */

pages.get("/:app/tournaments", can("read"), async (c) => answer(c, (await object(c).listCups({ server: true })) satisfies Cups | Refusal));
pages.get("/:app/tournaments/:id", can("read"), async (c) => {
  const asked = read(c, editionPart.extend({ id: editionId }), { ...c.req.query(), id: c.req.param("id") });
  if ("no" in asked) return asked.no;
  const { id, ...part } = asked.ok;
  return answer(c, (await object(c).readCup(id, part, { server: true })) satisfies CupPage | Refusal);
});
pages.get("/:app/tournaments/:id/rooms", can("read"), async (c) => {
  const asked = read(c, cupReady.extend({ id: editionId }), { ...c.req.query(), id: c.req.param("id") });
  return "no" in asked ? asked.no : answer(c, (await object(c).roomsOfCup(asked.ok.id, asked.ok.match)) satisfies CupRooms | Refusal);
});
pages.post("/:app/tournaments/:id/cancel", can("clear"), whole, small, async (c) => {
  const id = read(c, editionId, c.req.param("id"));
  if ("no" in id) return id.no;
  await noted(c, "tournament.cancel");
  return answer(c, await object(c).stopCup(id.ok));
});
/** A person corrects who won, until the break after the round is over. */
pages.post("/:app/tournaments/:id/fix", can("manage"), live, small, async (c) => {
  const id = read(c, editionId, c.req.param("id"));
  if ("no" in id) return id.no;
  const asked = await body(c, cupFix);
  if ("no" in asked) return asked.no;
  await noted(c, `tournament.fix ${asked.ok.reason}`);
  return answer(c, await object(c).resultOfMatch(id.ok, asked.ok.match, { fix: asked.ok.winner }, c.var.app.room));
});
pages.post("/:app/tournaments/:id/remove", can("clear"), whole, small, async (c) => {
  const id = read(c, editionId, c.req.param("id"));
  if ("no" in id) return id.no;
  const asked = await body(c, who);
  if ("no" in asked) return asked.no;
  await noted(c, "tournament.remove");
  return answer(c, await object(c).leaveCup({ id: asked.ok.player }, id.ok));
});
pages.post("/:app/players/tournaments", can("read"), small, async (c) => {
  const asked = await body(c, who);
  return "no" in asked ? asked.no : answer(c, (await object(c).cupsOf(asked.ok.player)) satisfies { tournaments: CupOfPlayer[] } | Refusal);
});

/** Everything in the app, a piece at a time, so that a large app is never whole in memory. */
pages.get("/:app/export", can("clear"), fresh, async (c) => {
  if (c.req.query("check")) return c.json({ ok: true }); // The page asks first, because a download cannot show a refusal.
  await trail(c.env.DB, c.var.actor, "app.file", c.var.app.id, true).run();
  return sendLines(c, pieces(c.env, c.var.app), { app: c.var.app.id });
});
