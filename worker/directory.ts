import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { html, raw } from "hono/html";
import { trimTrailingSlash } from "hono/trailing-slash";
import { appObject } from "./app-object";
import { DAY, HOUR, dateOf } from "./app-object/day";
import { formatScore } from "./app-object/format";
import { type Actor, type App, trail } from "./apps";
import { birdName } from "./bird-name";
import { isQuest } from "./goal-words";
import type { ListingInfo, ListingState, OpsDirectory, OpsListing, WholeProfile } from "./contract";
import { embed } from "./embed";
import { takeOne, visitorOf } from "./limit";
import { CATEGORY_WORDS, PLATFORMS, PLAY_MODES, PRICES, REFUSALS, REPORTS, SHOTS, STATUSES, TYPES, languageName, plain } from "./listing-words";
import { OWN, drawingAt } from "./looks";
import { SLUG, WHOLE, missingIn, profileOf, slugOf } from "./profile";
import { lookUp, proofPlaces, proofValue } from "./proof";
import type { Reason } from "./reasons";
import { alert } from "./alerts";
import { report } from "./report";
import { isOver } from "./last-day";
import { settings } from "./settings";
import { WEBSITE } from "./website";
import { SAFE, UNLISTED } from "./wire";

/**
 * The directory: a public list of the apps that asked to be in it, each with a page of its profile. It is off until the owner opens it on the desk (`ops_setting` `directory`).
 * A developer fills in the profile (worker/profile.ts), shows that the site is theirs, and asks. The owner says yes or no.
 * A yes copies the profile, with the ids of its pictures, to `shown_profile`. Everybody sees only that copy. The data is in D1, and the pages are made here, without a script of ours.
 */

export { REFUSALS, REPORTS };

/** Before a developer can ask, in the last 30 days. */
const NEED = { events: 50, players: 10 };
const USE_DAYS = 30;
/** After this many days without an event, an app is not shown. */
const QUIET_DAYS = 14;
const PROOF_TRIES = 10; // In an hour, for one app. Each try calls a stranger's address.
const A_PAGE = 60;
const CACHE_SECONDS = 300;

export const isOpen = async (db: D1Database) => {
  const { directory, last_day } = await settings(db);
  return directory === "on" && !isOver(last_day);
};

/* ---- The developer's side ---- */

type Row = {
  app: string; slug: string; url: string; state: ListingState; reason: keyof typeof REFUSALS | null; shown_url: string | null; shown_profile: string | null;
  pictures_confirmed: number | null; proved: number | null; how: "dns" | "file" | null; misses: number; reports: string; created: number; changed: number;
};
const rowOf = (db: D1Database, app: string) => db.prepare("SELECT * FROM listing WHERE app = ?").bind(app).first<Row>();
const hostOf = (url: string) => new URL(url).hostname;
const wholeOf = (json: string | null): WholeProfile | null => (json === null ? null : JSON.parse(json));

/** What the app has now. An older banner is unused, and stays while the page shows it. */
const HAS = "app.logo, app.banner, (SELECT json_group_array(id) FROM picture WHERE app = listing.app AND (unused IS NULL OR kind = 'banner')) AS files";
type Has = { shown_profile: string | null; logo: string | null; banner: string | null; files: string };
/** What got the yes, without the pictures that were taken away since: those are gone at once. What is new is not in it. */
function visible(row: Has): WholeProfile | null {
  const shown = wholeOf(row.shown_profile);
  if (!shown) return null;
  const files: string[] = JSON.parse(row.files);
  const there = (id: string | null) => (id !== null && files.includes(id) ? id : null);
  return {
    ...shown,
    logo: row.logo && (shown.logo?.startsWith("own:") ? shown.logo : there(shown.logo)),
    banner: row.banner && there(shown.banner),
    screenshots: shown.screenshots.filter(({ id }) => there(id)),
  };
}

/** A listing that everybody may see: it has the owner's yes, its app is live, and it had an event lately. `?1` is the last day that is too long ago. */
const SHOWN = `FROM listing JOIN app ON app.id = listing.app JOIN workspace w ON w.id = app.workspace
  WHERE shown_url IS NOT NULL AND app.status = 'live' AND w.frozen IS NULL AND EXISTS (SELECT 1 FROM usage_day u WHERE u.app = listing.app AND u.events > 0 AND u.day > ?1)`;
/** The board of a page is read with a live public key of its app, the oldest one. Without one there is no board. */
const KEY = "(SELECT key FROM public_key p WHERE p.app = listing.app AND p.revoked IS NULL ORDER BY p.created, p.key LIMIT 1)";
const tooLongAgo = () => dateOf(Date.now() - QUIET_DAYS * DAY);

/**
 * What the app used in the last 30 days, from the copy in D1. Players are counted low on purpose: the busiest day, or who played
 * first in a month within these days, whichever is more. Nobody is counted twice.
 */
const useOf = async (db: D1Database, app: string) =>
  (await db
    .prepare(
      `WITH days AS (SELECT day, events, players, month_players FROM usage_day WHERE app = ? AND day > ?)
       SELECT (SELECT ifnull(sum(events), 0) FROM days) AS events,
         max((SELECT ifnull(max(players), 0) FROM days), (SELECT ifnull(max(n), 0) FROM (SELECT sum(month_players) AS n FROM days GROUP BY substr(day, 1, 7)))) AS players`,
    )
    .bind(app, dateOf(Date.now() - USE_DAYS * DAY))
    .first<{ events: number; players: number }>())!;

export async function listingOf(env: Env, app: App): Promise<ListingInfo> {
  const [open, profile, row, use, seen] = await Promise.all([
    isOpen(env.DB),
    profileOf(env.DB, app.id),
    rowOf(env.DB, app.id),
    useOf(env.DB, app.id),
    env.DB.prepare(`SELECT 1 ${SHOWN} AND listing.app = ?2`).bind(tooLongAgo(), app.id).first(),
  ]);
  const host = profile?.url && hostOf(profile.url);
  return {
    open,
    listing: row && {
      state: row.state,
      reason: row.reason && { code: row.reason, says: REFUSALS[row.reason] },
      proved_at: row.proved === null ? null : new Date(row.proved).toISOString(),
      how: row.how,
      misses: row.misses,
      confirmed: row.pictures_confirmed !== null,
      shown: wholeOf(row.shown_profile),
      address: open && seen ? `${env.AUTH_ORIGIN}/apps/${row.slug}` : null,
    },
    missing: missingIn(profile),
    proof: host ? { host, value: proofValue(env, app.id, host), ...proofPlaces(host) } : null,
    use: { ...use, need_events: NEED.events, need_players: NEED.players },
  };
}

/** Why nobody can ask for a public page now, or null. */
const closed = async (env: Env, app: App): Promise<{ refused: Reason } | null> =>
  !(await isOpen(env.DB)) ? { refused: "directory_closed" } : app.test_of !== null ? { refused: "test_app_profile" } : null;

/** Asks the site of the profile for our code. The listing starts here. */
export async function proveListing(env: Env, app: App) {
  const no = await closed(env, app);
  if (no) return no;
  const profile = await profileOf(env.DB, app.id);
  if (!profile?.url) return { refused: "profile_incomplete" as const, missing: missingIn(profile) };
  if (!(await takeOne(`proof:${app.id}`, PROOF_TRIES, Date.now() + HOUR))) return { refused: "too_many_proofs" as const };
  const { url } = profile;
  const host = hostOf(url);
  const how = await lookUp(env, app.id, host);
  if (!how) return { refused: "proof_not_found" as const };
  // The weekly count is about the site that is shown. A proof of another one leaves it alone.
  const counts = "(shown_url IS NULL OR substr(shown_url, 1, length(?6)) = ?6)";
  await env.DB.prepare(
    // Only while the profile still names this site.
    `INSERT INTO listing (app, slug, title, url, created, changed, proved, how, checked)
     SELECT app, ${SLUG}, json_extract(words, '$.name'), ?3, ?4, ?4, ?4, ?5, ?4 FROM profile WHERE app = ?1 AND json_extract(words, '$.url') = ?3
     ON CONFLICT (app) DO UPDATE SET proved = excluded.proved, how = excluded.how, checked = iif(${counts}, excluded.checked, checked), misses = iif(${counts}, 0, misses)`,
  )
    .bind(app.id, slugOf(profile.name), url, Date.now(), how, `https://${host}/`)
    .run();
  return listingOf(env, app);
}

/** Puts the profile into the owner's queue. They say once that they may use the pictures, also those that come later. */
export async function askListing(env: Env, actor: Actor, app: App, confirmed: boolean) {
  const no = await closed(env, app);
  if (no) return no;
  const [row, profile] = await Promise.all([rowOf(env.DB, app.id), profileOf(env.DB, app.id)]);
  const missing = missingIn(profile);
  if (missing.length) return { refused: "profile_incomplete" as const, missing };
  if (!row || row.proved === null) return { refused: "not_proven" as const };
  if (row.pictures_confirmed === null && !confirmed) return { refused: "pictures_not_confirmed" as const };
  const use = await useOf(env.DB, app.id);
  if (use.events < NEED.events || use.players < NEED.players) return { refused: "too_little_use" as const };
  const [asked] = await env.DB.batch([
    // `changed` as we read it, so that a change on its way is not asked for unseen.
    env.DB.prepare("UPDATE listing SET state = 'waiting', reason = NULL, pictures_confirmed = ifnull(pictures_confirmed, ?2) WHERE app = ?1 AND state NOT IN ('shown', 'waiting') AND proved IS NOT NULL AND changed = ?3").bind(app.id, Date.now(), row.changed),
    trail(env.DB, actor, "listing.ask", app.id),
  ]);
  if (!asked!.meta.changes && row.state !== "shown" && row.state !== "waiting") return { refused: "listing_changed" as const };
  return listingOf(env, app);
}

/** Takes the public page away, at once. Also while the directory is off. The profile stays, and is private again. */
export async function removeListing(env: Env, actor: Actor, app: App) {
  const [removed] = await env.DB.batch([env.DB.prepare("DELETE FROM listing WHERE app = ?").bind(app.id), trail(env.DB, actor, "listing.remove", app.id)]);
  return removed!.meta.changes ? { removed: true } : { refused: "no_listing" as const };
}

/* ---- The owner's desk ---- */

const MOST_AT_THE_DESK = 200;

export async function deskListings(env: Env): Promise<OpsDirectory> {
  // shortcut: 200 of each at most. With more waiting or shown, give the desk pages.
  const list = async (where: string, order: string) => {
    const { results } = await env.DB.prepare(`SELECT listing.*, app.name, app.workspace, ${WHOLE} AS now, ${HAS} FROM listing JOIN app ON app.id = listing.app WHERE ${where} ORDER BY ${order} LIMIT ${MOST_AT_THE_DESK}`).all<
      Row & Has & { name: string; workspace: string; now: string }
    >();
    return results.map((row): OpsListing => ({
      app: row.app,
      name: row.name,
      workspace: row.workspace,
      state: row.state,
      reason: row.reason,
      proved: row.proved,
      how: row.how,
      misses: row.misses,
      reports: JSON.parse(row.reports),
      now: wholeOf(row.now)!,
      shown: visible(row),
      created: row.created,
      changed: row.changed,
    }));
  };
  const [on, queue, shown] = await Promise.all([
    isOpen(env.DB),
    list("state = 'waiting' AND proved IS NOT NULL", "changed, listing.app"),
    list("shown_url IS NOT NULL", "(SELECT ifnull(sum(value), 0) FROM json_each(reports)) DESC, since DESC, listing.app"),
  ]);
  return { on, queue, shown };
}

export type Decision = { say: "yes"; changed: number } | { say: "no"; changed: number; reason: keyof typeof REFUSALS } | { say: "down" };

/** The owner's yes, no or take down, with its line in the audit. A yes and a no name the version that the owner read. */
export async function decide(env: Env, app: string, decision: Decision) {
  const now = Date.now();
  // In each, ?1 is the app and ?2 the version that was read. ?3 is the new state.
  const [to, where, set, more] =
    decision.say === "yes"
      ? (["shown", "state = 'waiting' AND proved IS NOT NULL AND changed = ?2", `shown_url = url, shown_profile = ${WHOLE}, since = ifnull(since, ?4), reason = NULL, misses = 0, reports = '{}'`, [now]] as const)
      : decision.say === "no"
        ? (["refused", "state = 'waiting' AND changed = ?2", "reason = ?4", [decision.reason]] as const)
        : (["down", "state <> 'down' AND ?2 IS NULL", "shown_url = NULL, shown_profile = NULL, reports = '{}'", []] as const);
  const version = decision.say === "down" ? null : decision.changed;
  const [, done] = await env.DB.batch([
    // Before the change, so that the old state is the true one.
    env.DB
      .prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT ?3, app, 'state ' || state || ' to ' || ?4, ?5 FROM listing WHERE app = ?1 AND ${where}`)
      .bind(app, version, `directory.${decision.say}`, to, now),
    env.DB.prepare(`UPDATE listing SET state = ?3, ${set} WHERE app = ?1 AND ${where}`).bind(app, version, to, ...more),
  ]);
  if (done!.meta.changes) return { state: to as ListingState };
  const row = await rowOf(env.DB, app);
  if (!row) return { refused: "no_listing" as const };
  if (decision.say === "down") return { state: row.state }; // A second click is fine.
  if (row.state !== "waiting") return { refused: "not_waiting" as const };
  return { refused: row.changed !== decision.changed ? ("listing_changed" as const) : ("not_proven" as const) };
}

/* ---- What the page says about an app ---- */

type SetUp = {
  boards: { key: string; title: string; public?: boolean; archived?: boolean; unchecked?: boolean }[];
  streaks: { every?: string; off?: boolean }[];
  currencies: { off?: boolean }[];
  goals: { off?: boolean; secret?: boolean; resets?: string; starts?: unknown; ends?: unknown }[];
  counters?: { off?: boolean; secret?: boolean }[];
  leagues?: { off?: boolean }[];
};
/** `sets` is the setup in our words. `boards` has the keys that a page may show. */
type Summary = { sets: string; boards: string[] };

const many = (n: number, one: string, more = `${one}s`) => (n ? `${n} ${n === 1 ? one : more}` : "");
const open = <Rule extends { off?: boolean; secret?: boolean }>(rules: Rule[] = []) => rules.filter(({ off, secret }) => !off && !secret);

/**
 * Only what a public read of the app tells anybody: public boards, and what a player's progress shows before they have any.
 * A board whose scores the game sends itself is left out: nothing checks them, and our page would stand behind them.
 */
export function summarize({ boards, streaks, currencies, goals, counters, leagues }: SetUp): Summary {
  const seen = boards.filter((board) => board.public && !board.unchecked);
  const runs = open(streaks);
  const quests = open(goals).filter(isQuest).length;
  const sets = [
    many(seen.filter((board) => !board.archived).length, "board"),
    runs.length === 1 ? `a ${runs[0]!.every === "week" ? "weekly" : "daily"} streak` : many(runs.length, "streak"),
    many(open(currencies).length, "currency", "currencies"),
    many(open(goals).length - quests, "achievement"),
    many(quests, "quest"),
    many(open(counters).length, "counter"),
    many(open(leagues).length, "league"),
  ];
  return { sets: sets.filter(Boolean).join(", "), boards: seen.filter((board) => plain(board.title)).map(({ key }) => key) };
}

type Place = Pick<App, "id" | "jurisdiction">;

/** From the app's object, and then kept for 5 minutes, so that many visitors wake it once. */
async function summaryOf(env: Env, app: Place): Promise<Summary> {
  const address = `https://directory.invalid/${app.id}`;
  const kept = await caches.default.match(address);
  if (kept) return kept.json();
  const summary = summarize(await appObject(env, app).setup());
  await caches.default.put(address, Response.json(summary, { headers: { "Cache-Control": `max-age=${CACHE_SECONDS}` } }));
  return summary;
}

/** How many players of a board the list draws. */
const ROWS = 10;
type Egg = { name: string; place: number; score: string; x: number };
type Wire = { title: string; eggs: Egg[] };

/**
 * The first players of a public board, as anybody reads them, each with the place of their egg on the wire: further right is better.
 * One read for each app, and then kept for 5 minutes, with a refusal too. Bird names only, never a player's own name: no handle and no id is kept.
 */
async function wireOf(env: Env, app: Place, board: string): Promise<Wire | null> {
  const address = `https://directory.invalid/${app.id}/wire/${board}`;
  const kept = await caches.default.match(address);
  if (kept) return kept.json();
  const said = await appObject(env, app).publicEmbed(board, {}, ROWS);
  let wire: Wire | null = null;
  // The title of the board may have changed since the listing was saved, and an empty board may have got the mark.
  if (!("refused" in said) && !said.unchecked && plain(said.title)) {
    const { list, order, shown } = said;
    const scores = list.map((line) => line.score);
    const [low, high] = [Math.min(...scores), Math.max(...scores)];
    const eggs = list.map((line, i): Egg => {
      const at = high === low ? 1 : (order === "low" ? high - line.score : line.score - low) / (high - low);
      // Equal scores stand behind each other, and none of them steps off the wire.
      const behind = scores.slice(0, i).filter((score) => score === line.score).length;
      const x = 3 + 94 * at + (at < 0.5 ? 2 : -2) * behind;
      return { name: birdName(line.handle), place: line.place, score: formatScore(line.score, shown), x: Math.round(x * 10) / 10 };
    });
    wire = { title: said.title, eggs };
  }
  await caches.default.put(address, Response.json(wire, { headers: { "Cache-Control": `max-age=${CACHE_SECONDS}` } }));
  return wire;
}

/** An egg that stands on 0,0: one player. */
const EGG = "M-7 -7.6A7 10.4 0 0 1 7 -7.6A7 7.6 0 0 1 -7 -7.6Z";

/** A board as a wire. The first one stands in front. A screen reader gets the title and who leads, as words. */
const drawn = ({ title, eggs }: Wire) => html`<div class="wired">
<p class="of">${title}</p>
<svg class="wire" width="100%" height="30" aria-hidden="true" focusable="false"><line x1="0" x2="100%" y1="24" y2="24"></line>${[...eggs].reverse().map(
  (egg) => html`<svg x="${egg.x}%" y="24" overflow="visible"><path class="egg" d="${EGG}" fill="url(#shell)"><title>${egg.name}, place ${egg.place}, ${egg.score}</title></path></svg>`,
)}</svg>
<p class="lead">${eggs.length ? html`1st <b>${eggs[0]!.name}</b> <span>${eggs[0]!.score}</span>` : "No scores yet."}</p>
</div>`;

/** The light on the eggs, written once for the page. */
const LIGHT = html`<svg class="light" width="0" height="0" aria-hidden="true" focusable="false"><radialGradient id="shell" cx="0.64" cy="0.2" r="0.95"><stop offset="0"></stop><stop offset="0.46"></stop><stop offset="1"></stop></radialGradient></svg>`;

/* ---- The pages ---- */

/** worker/app.ts sends every request under /apps here while the directory is on. While it is off, they are addresses that do not exist. */
export const directory = new Hono<{ Bindings: Env }>().basePath("/apps");
directory.use(trimTrailingSlash()); // One address for each page.
// Each view asks D1, so one visitor gets 60 a minute. The address is counted for that minute, and never stored. A report has its own, lower limit.
directory.get("*", async (c, next) =>
  (await c.env.LIMIT_PLAYER.limit({ key: `apps ${visitorOf(c.req.raw)}` })).success
    ? next()
    : page(
        c,
        {
          title: "Too many views · ScoreRoost",
          description: "Too many views right now.",
          top: html`<h1>Too many views right now</h1><p class="lede">Try again in a minute.</p>`,
          main: html`<p><a class="button main" href="">Try again</a></p>`,
        },
        429,
      ),
);

const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin", // A form of ours must still say where it comes from.
  ...SAFE,
  ...UNLISTED,
};

type Html = ReturnType<typeof html>;
type Content = { title: string; description: string; top: Html; main: Html };

function page(c: Context, { title, description, top, main }: Content, status: 200 | 404 | 429 = 200) {
  return c.html(
    html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#150f0c">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="icon" href="/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="/directory.css">
</head>
<body>
<a class="skip" href="#content">Go to the content</a>
<header class="sky">
<div class="wrap">
<nav class="bar" aria-label="Site"><a class="brand" href="${WEBSITE}"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M3 27h26M3 20.5h18M3 14h10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><ellipse cx="8" cy="7.2" rx="4" ry="5.2" fill="var(--egg)"/></svg>ScoreRoost</a><a href="/docs">Docs</a><a href="/signin">Sign in</a></nav>
${top}
</div>
</header>
<main id="content" class="wrap">
${main}
</main>
</body>
</html>`,
    status,
    { ...HEADERS, "Cache-Control": status === 200 && c.req.method !== "POST" ? `public, max-age=${CACHE_SECONDS}` : "no-store" },
  );
}

const gone = (c: Context) =>
  page(
    c,
    {
      title: "Not in the directory · ScoreRoost",
      description: "There is no app at this address.",
      top: html`<h1>Not in the directory</h1><p class="lede">There is no app at this address.</p>`,
      main: html`<p><a class="button" href="/apps">See all apps</a></p>`,
    },
    404,
  );

const listAddress = (type: string | undefined, number: number) => {
  const query = new URLSearchParams({ ...(type && { type }), ...(number > 1 && { page: String(number) }) }).toString();
  return `/apps${query && `?${query}`}`;
};

directory.get("/", async (c) => {
  const type = c.req.query("type");
  if (type !== undefined && !Object.hasOwn(TYPES, type)) return gone(c);
  const asked = c.req.query("page") ?? "";
  const number = /^[1-9]\d{0,3}$/.test(asked) ? Number(asked) : 1;
  // One address for each page.
  const url = new URL(c.req.url);
  if (url.pathname + url.search !== listAddress(type, number)) return c.redirect(listAddress(type, number), 301);
  const { results } = await c.env.DB.prepare(
    `SELECT app.id, app.jurisdiction, listing.slug, shown_profile, ${KEY} AS key
     ${SHOWN} AND (?2 IS NULL OR json_extract(shown_profile, '$.type') = ?2) ORDER BY since DESC, listing.slug LIMIT ${A_PAGE + 1} OFFSET ?3`,
  )
    .bind(tooLongAgo(), type ?? null, (number - 1) * A_PAGE)
    .all<Place & { slug: string; shown_profile: string; key: string | null }>();
  if (number > 1 && !results.length) return gone(c);
  // The board that the developer chose for the directory, while its key is live. A board that cannot be read leaves the words alone.
  const apps = await Promise.all(
    results.slice(0, A_PAGE).map(async (one) => {
      const profile = wholeOf(one.shown_profile)!;
      const wire =
        one.key && profile.board
          ? await wireOf(c.env, one, profile.board).catch((error: Error) => {
              report({ event: "directory_wire_failed", app: one.id, name: error.name, message: error.message });
              return null;
            })
          : null;
      return { slug: one.slug, profile, wire };
    }),
  );
  const link = (to: string | undefined, text: string) => html`<li><a href="${listAddress(to, 1)}"${to === type ? html` aria-current="page"` : ""}>${text}</a></li>`;
  return page(c, {
    title: "Games and apps on ScoreRoost",
    description: "Games, learning apps and more that use ScoreRoost. Each developer showed that the site is theirs.",
    top: html`<h1>Games and apps on ScoreRoost</h1><p class="lede">Each developer showed that the site is theirs. We read every page before it went up.</p>`,
    main: html`<nav aria-label="Types"><ul class="kinds">${link(undefined, "All")}${link("game", "Games")}${link("app", "Apps")}</ul></nav>
${apps.some(({ wire }) => wire?.eggs.length) ? html`${LIGHT}<p class="key">A wire is a board of that app. Each egg on it is a player, and the further right, the better.</p>` : ""}
${
  apps.length
    ? html`<ul class="apps">${apps.map(
        (one) => html`<li><a href="/apps/${one.slug}"><div class="about"><h2>${one.profile.name}</h2><p>${one.profile.headline}</p><span class="kind">${kindOf(one.profile)}</span></div>${one.wire ? drawn(one.wire) : ""}</a></li>`,
      )}</ul>`
    : type
      ? html`<div class="empty"><p>No app of this kind is listed yet.</p><a class="button" href="/apps">See all apps</a></div>`
      : html`<div class="empty"><p>No app is listed yet. Do you build with ScoreRoost? Add yours from the settings of your app.</p><a class="button main" href="/signin">Sign in</a></div>`
}
${
  number > 1 || results.length > A_PAGE
    ? html`<nav class="pages" aria-label="Pages">${number > 1 ? html`<a class="button" href="${listAddress(type, number - 1)}">Newer apps</a>` : ""}${
        results.length > A_PAGE ? html`<a class="button" href="${listAddress(type, number + 1)}">Older apps</a>` : ""
      }</nav>`
    : ""
}`,
  });
});

type Shown = Place & Has & { slug: string; key: string | null };

/** One listing that everybody may see, or null. It is asked for on every request, so that a page that was taken down is gone at once. */
async function shownAt(db: D1Database, slug: string) {
  if (!/^[a-z0-9-]{1,48}$/.test(slug)) return null;
  const row = await db
    .prepare(
      `SELECT app.id, app.jurisdiction, listing.slug, shown_profile, ${KEY} AS key, ${HAS} ${SHOWN} AND listing.slug = ?2`,
    )
    .bind(tooLongAgo(), slug)
    .first<Shown>();
  if (!row) return null;
  return { ...row, profile: visible(row)! };
}

const listed = (words: Record<string, string>, keys: string[]) => keys.map((key) => words[key] ?? key);
const kindOf = ({ type, categories }: WholeProfile) => [TYPES[type], ...listed(CATEGORY_WORDS, categories)].join(", ");
const logoAt = (origin: string, logo: string) => (logo.startsWith("own:") ? drawingAt(origin, OWN[Number(logo.slice(4))]!) : `${origin}/picture/${logo}`);
const PLAY = { alone: "SinglePlayer", together: "CoOp", versus: "MultiPlayer" };

/** The page for programs, in the words of schema.org. Only what the page itself shows. */
function linkedData(origin: string, { type, name, headline, description, categories, platforms, status, play_modes, price, languages, for_children, url, logo, screenshots }: WholeProfile) {
  const stores = platforms.flatMap((one) => one.url ?? []);
  const on = listed(PLATFORMS, platforms.map(({ platform }) => platform));
  const data = {
    "@context": "https://schema.org",
    "@type": type === "game" ? "VideoGame" : "SoftwareApplication",
    name,
    headline: headline ?? undefined,
    description: description ?? undefined,
    url,
    ...(type === "game" ? { genre: listed(CATEGORY_WORDS, categories), gamePlatform: on } : { applicationCategory: listed(CATEGORY_WORDS, categories).join(", "), operatingSystem: on.join(", ") }),
    ...(stores.length && { installUrl: stores }),
    ...(status && { creativeWorkStatus: STATUSES[status] }),
    ...(play_modes.length && { playMode: play_modes.map((mode) => `https://schema.org/${PLAY[mode]}`) }),
    ...(price && { isAccessibleForFree: price !== "paid" }),
    ...(languages.length && { inLanguage: languages }),
    ...(for_children && { audience: { "@type": "Audience", audienceType: "Children" } }),
    ...(logo && { image: logoAt(origin, logo) }),
    ...(screenshots.length && { screenshot: screenshots.map(({ id, shape, alt }) => ({ "@type": "ImageObject", contentUrl: `${origin}/picture/${id}`, caption: alt, ...SHOTS[shape] })) }),
  };
  // Without "<", no word of a stranger can end the element.
  return html`<script type="application/ld+json">${raw(JSON.stringify(data).replace(/</g, "\\u003c"))}</script>`;
}

const OUT = 'rel="nofollow ugc noopener"';

directory.get("/:slug", async (c) => {
  const found = await shownAt(c.env.DB, c.req.param("slug"));
  if (!found) return gone(c);
  const { slug, key, profile } = found;
  const { type, name, headline, description, platforms, status, play_modes, price, languages, for_children, board, logo, banner, screenshots } = profile;
  const url = profile.url!;
  const { sets, boards } = await summaryOf(c.env, found);
  const fact = (what: string, says: unknown) => html`<div><dt>${what}</dt><dd>${says}</dd></div>`;
  return page(c, {
    title: `${name} · ScoreRoost`,
    description: headline ?? name,
    top: html`${logo ? html`<img class="logo" src="${logoAt("", logo)}" alt="" width="256" height="256">` : ""}<h1>${name}</h1><p class="lede">${headline}</p><p><a class="button main" href="${url}" ${raw(OUT)}>Visit ${hostOf(url)}</a></p>`,
    main: html`<p class="back"><a href="/apps">All apps</a> <a href="${listAddress(type, 1)}">${type === "game" ? "Games" : "Apps"}</a></p>
${banner ? html`<img class="banner" src="/picture/${banner}" alt="" width="1200" height="400">` : ""}
${description ? html`<section><h2>About</h2><p class="text">${description}</p></section>` : ""}
${
  screenshots.length
    ? html`<section><h2>Screenshots</h2><ul class="shots">${screenshots.map(
        ({ id, shape, alt }) => html`<li class="${shape}"><img src="/picture/${id}" alt="${alt}" width="${SHOTS[shape].width}" height="${SHOTS[shape].height}" loading="lazy"></li>`,
      )}</ul></section>`
    : ""
}
<section><h2>Details</h2><dl>
${fact("Type", kindOf(profile))}
${platforms.length ? fact("Runs on", html`<ul class="row">${platforms.map((one) => html`<li>${one.url ? html`<a href="${one.url}" ${raw(OUT)}>${PLATFORMS[one.platform]}</a>` : PLATFORMS[one.platform]}</li>`)}</ul>`) : ""}
${status ? fact("State", STATUSES[status]) : ""}
${play_modes.length ? fact("Players", listed(PLAY_MODES, play_modes).join(", ")) : ""}
${price ? fact("Price", PRICES[price]) : ""}
${languages.length ? fact("Languages", languages.map(languageName).join(", ")) : ""}
${for_children ? fact("Made for children", "Yes") : ""}
</dl></section>
${sets ? html`<section><h2>What is set up</h2><p>${sets}</p></section>` : ""}
${key && board && boards.includes(board) ? html`<section><h2>Its board</h2><iframe class="board" src="/apps/${slug}/board" title="A board of ${name}" loading="lazy"></iframe></section>` : ""}
<details class="report"><summary>Report this app</summary>
<form method="post" action="/apps/${slug}/report">
<fieldset><legend>What is wrong with it?</legend>
${Object.entries(REPORTS).map(([reason, says]) => html`<button class="button" name="reason" value="${reason}">${says}</button>`)}
</fieldset>
</form>
</details>
${linkedData(c.env.AUTH_ORIGIN, profile)}`,
  });
});

/**
 * The public board in our own embed. The embed lets only the websites of the public key frame it, so the directory asks for it here,
 * and lets our own page do that. public/embed.js asks this address again for new lines.
 */
directory.get("/:slug/board", async (c) => {
  const found = await shownAt(c.env.DB, c.req.param("slug"));
  const board = found?.profile.board;
  if (!found?.key || !board || !(await summaryOf(c.env, found)).boards.includes(board)) return gone(c);
  const url = new URL(c.req.url);
  url.pathname = `/${found.key}/${board}`;
  url.search = "";
  // Our pages show bird names only, so the embed is told to draw no player's own name here. The address goes along for the count of each visitor.
  const res = await embed.request(url.href, { headers: { "ScoreRoost-Bird-Names": "1", "CF-Connecting-IP": c.req.header("CF-Connecting-IP") ?? "none" } }, c.env);
  const headers = new Headers(res.headers);
  headers.set("Content-Security-Policy", headers.get("Content-Security-Policy")!.replace(/frame-ancestors [^;]*/, "frame-ancestors 'self'"));
  return new Response(res.body, { status: res.status, headers });
});

/** The same for every report, whatever became of it. */
const thanks = (c: Context) =>
  page(c, {
    title: "Thank you · ScoreRoost",
    description: "Your report about an app in the directory.",
    top: html`<h1>Thank you for the report</h1>`,
    main: html`<p><a class="button" href="/apps">Back to all apps</a></p>`,
  });

directory.post("/:slug/report", bodyLimit({ maxSize: 1024, onError: thanks }), async (c) => {
  // The address of the sender is counted for a minute, and never stored.
  const sender = visitorOf(c.req.raw);
  // Only from our own page, or any website could make its visitors report an app.
  if (c.req.header("Origin") === new URL(c.req.url).origin && (await c.env.LIMIT_OPEN.limit({ key: `report ${sender}` })).success) {
    const { reason } = await c.req.parseBody();
    if (typeof reason === "string" && Object.hasOwn(REPORTS, reason)) {
      const app = await c.env.DB.prepare(
        `UPDATE listing SET reports = json_set(reports, '$.' || ?2, ifnull(json_extract(reports, '$.' || ?2), 0) + 1)
         WHERE app IN (SELECT listing.app ${SHOWN} AND listing.slug = ?3) RETURNING app`,
      )
        .bind(tooLongAgo(), reason, c.req.param("slug"))
        .first<string>("app");
      // One email a day, however many reports come.
      if (app) c.executionCtx.waitUntil(alert("people", "directory reports", DAY, "an app in the directory was reported", `App: ${app}\nOn the desk: ${c.env.AUTH_ORIGIN}/ops/directory`));
    }
  }
  return thanks(c);
});

directory.notFound(gone);
