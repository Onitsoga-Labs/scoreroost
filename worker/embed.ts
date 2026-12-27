import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { html, raw } from "hono/html";
import { z } from "zod";
import { type AppObject, appObject } from "./app-object";
import { type App, appOfPage, faceOf, shut } from "./apps";
import { formatScore, many } from "./app-object/format";
import { ICON_ART, LOGO_ART, SIGNS, linesOf } from "./icon-art";
import { birdName } from "./bird-name";
import { periodName } from "./card";
import { goalKind, isQuest, ringOf } from "./goal-words";
import { pick, readable } from "./frame";
import { DEFAULT_ICONS, LOOKS, SHOWS, iconIn } from "./looks";
import { full } from "./guard";
import { cachedRead, playerIn } from "./public";
import { isOver } from "./last-day";
import { LICENSE, showsName, showsNameNow } from "./license";
import { appForRead, appOfPublicKey } from "./public-keys";
import { visitorOf } from "./limit";
import { type Reason, statusOf } from "./reasons";
import { boardKey, boardPart, frameLook, nameReport, utcOffset } from "./schemas";
import { onlyHttps } from "./v1";
import { SAFE, UNLISTED } from "./wire";
import { WEBSITE } from "./website";

/**
 * A public board inside somebody else's page: /embed/<public key>/<board>. The page arrives with its lines, so it needs no script to be read.
 * public/embed.js asks for the same address again and takes the new lines. A player token comes to it after `#`, and it sends it as a header.
 * Only the websites of the key may frame it. No cookie, no storage, and no player id of the developer's.
 * A player with a public name is shown by it, and a visitor can report one to the developer at /embed/<public key>/+report.
 * It tells the page around it how high it is, as a bare number, and only to the websites of the key.
 * With `teams=1` it shows the teams of the board in the same way, and the player's own team as theirs.
 * /embed/<public key>/+me is one player's own streaks, levels, achievements and quests. No board key can start with a `+`.
 */
export const embed = new Hono<{ Bindings: Env }>();
embed.use(onlyHttps);

/* ---- Colors ---- */

/** What a frame may name, never a font of its own: nothing here loads from another host. `ours` is in public/embed.css. */
const FONTS = {
  ours: "",
  system: "ui-sans-serif, system-ui, sans-serif",
  serif: 'ui-serif, Charter, Cambria, "Times New Roman", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
};
/** The look of every frame. The style sheet takes these and no others. */
const colors = frameLook.extend({ radius: z.coerce.number().int().min(0).max(24).default(6) });
/** What every frame takes. */
const shared = colors.extend({ logo: z.enum(["0", "1"]).default("0") });

const colorsOf = (given: Partial<z.output<typeof colors>>, look: keyof typeof LOOKS) =>
  Object.entries(readable(given, LOOKS[look])).map(([name, color]) => `--${name}:#${color};`).join("");

/** The style sheet of a look. With `auto` the browser chooses between the two, and no script of ours asks for the setting. */
export function theme({ radius, look = "dark", font = "ours", ...given }: z.output<typeof colors>) {
  const face = FONTS[font] ? `;--face:${FONTS[font]};--figures:${FONTS[font]}` : "";
  const light = look === "auto" ? `@media (prefers-color-scheme:light){:root{${colorsOf(given, "light")}}}\n` : "";
  return `:root{${colorsOf(given, look === "light" ? "light" : "dark")}--radius:${radius}px${face}}\n${light}`;
}

// A style sheet of our own, because the page may hold no style. The colors are checked, then written anew from their numbers.
embed.get("/theme.css", (c) => {
  const asked = colors.safeParse(c.req.query());
  return c.body(theme(asked.success ? asked.data : colors.parse({})), 200, {
    "Content-Type": "text/css; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
});

/* ---- The page ---- */

const query = shared.extend({
  rows: z.coerce.number().int().min(3).max(20).default(10),
  title: z.enum(["0", "1"]).default("1"),
  period: boardPart.shape.period,
  segment: boardPart.shape.segment,
  teams: z.enum(["0", "1"]).default("0"),
}).refine(({ teams, segment }) => teams === "0" || segment === undefined, { path: ["segment"], message: "A list of teams has no segments." });

/** The board's own page takes no look. Its lines are as many as the embed can have. */
const pageQuery = z.strictObject({ period: query.shape.period, segment: query.shape.segment });
const PAGE_ROWS = 20;
const moment = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });
/** What the page says of its time: the period, or the two moments of a board that runs once. */
const whenOf = ({ every, period, starts, ends }: Board) =>
  starts && ends ? `${moment.format(Date.parse(starts))} to ${moment.format(Date.parse(ends))} UTC` : period.map((one) => periodName(every, one)).join(", ") || "Not begun yet";

type Said = Awaited<ReturnType<AppObject["publicEmbed"]>>;
type Board = Exclude<Said, { refused: Reason }>;

/** The name that the developer sent, and its number where `label` has one. <bdi> keeps a right-to-left name from turning the number or the score beside it. */
const ownName = (name: string, label: string) => html`<bdi class="who">${name}</bdi>${label === name ? "" : html`<span class="tag">${label.slice(name.length)}</span>`}`;
/** Our directory shows the public board and asks for bird names only: no player's own name, and so nothing to report. */
const birdsOnly = (c: Context) => c.req.header("ScoreRoost-Bird-Names") !== undefined;

const number = new Intl.NumberFormat("en-US");

/** An egg that stands on the wire. Its light and shade are the gradient that each page carries once. */
const egg = (cx: string, ry: number) => html`<ellipse cx="${cx}" cy="${15 - ry}" rx="${(ry * 4) / 5}" ry="${ry}" fill="url(#egg)"></ellipse>`;
const wire = html`<line x1="0" x2="100%" y1="15" y2="15"></line>`;
/** Where a share of a wire is. The ends keep room for half an egg. */
const along = (share: number) => `${(3 + 94 * share).toFixed(1)}%`;

/** The lines as a table, each with an egg on a wire that shows where its score stands among the ones in view. */
function table({ title, icon, banner, order, shown, unchecked, of, list, near }: Board, rows: number, heading: boolean, birds: boolean, teams = false) {
  const lines = pick(list, near, rows);
  const scores = lines.map(({ line }) => line.score);
  const [low, high] = [Math.min(...scores), Math.max(...scores)];
  const cut = lines.findIndex(({ skips }) => skips);
  // The room where places are left out. With the player among the first, it stands at the end and is empty: the height stays.
  const skip = (marks: boolean) => html`<tr class="skip${marks ? " cut" : ""}" aria-hidden="true"><td colspan="3"></td></tr>`;
  // A unit breaks away from its number as a whole, and only there.
  const unit = shown.unit?.replaceAll(" ", "\u00a0") ?? null;
  const figures = lines.map(({ line }) => formatScore(line.score, { ...shown, unit }));
  // Ours stands in the page, as on the badges. One of the developer's is a picture, and so is a banner. Without a heading the page around has its own.
  const face = heading && icon ? iconIn(icon) : "";
  const mark = face.startsWith("/picture/") ? html`<img class="face" src="${face}" alt="" width="28" height="28"> ` : face ? html`<svg class="face" viewBox="0 0 256 256" aria-hidden="true" focusable="false">${raw(ICON_ART[face] ?? "")}</svg> ` : "";
  return html`${heading && banner ? html`<img class="banner" src="${iconIn(banner)}" alt="" width="1200" height="400">` : ""}<table${figures.some((figure) => figure.length > 9) ? html` class="long"` : ""}>
<caption class="${heading || unchecked ? "" : "sr"}">${mark}<span class="title${heading ? "" : " sr"}" dir="auto">${title}</span> <span class="of${heading ? "" : " sr"}">${number.format(of)} ${teams ? "team" : "player"}${of === 1 ? "" : "s"}</span>${
    // Also without a title: whoever reads the scores has to know this.
    unchecked ? html` <span class="unchecked">Not checked: the game sends these scores itself.</span>` : ""
  }</caption>
<thead><tr><th scope="col" class="place"><span aria-hidden="true">#</span><span class="sr">Place</span></th><th scope="col">${teams ? "Team" : "Player"}</th><th scope="col" class="score">Score</th></tr></thead>
<tbody>${
    lines.length
      ? lines.map(({ line, skips, look }, i) => {
          // Further right is better, also where less is more, such as for a time.
          const at = high === low ? 1 : (order === "low" ? high - line.score : line.score - low) / (high - low);
          // The player's own egg is larger, and so are those of the first three places. public/embed.css gives these lines more room.
          const large = line.me || look;
          return html`${skips ? skip(true) : ""}<tr class="${[line.me && "me", look].filter(Boolean).join(" ")}" data-who="${line.handle}">
<td class="place">${number.format(line.place)}</td>
<th scope="row"><span class="cell"><span class="name">${line.name === undefined || birds ? html`<span class="who">${birdName(line.handle)}</span>` : ownName(line.name, line.label)}${line.me ? html`<span class="you">${teams ? "Your team" : "You"}</span>` : ""}</span>
<svg class="wire" aria-hidden="true" focusable="false">${wire}${egg(along(at), large ? 7.5 : 6)}</svg></span></th>
<td class="score">${figures[i]!}</td>
</tr>${cut < 0 && i === lines.length - 1 && lines.some(({ line }) => line.me) ? skip(false) : ""}`;
        })
      : html`<tr><td class="none" colspan="3"><svg class="wire" aria-hidden="true" focusable="false">${wire}</svg>No scores yet.</td></tr>`
  }</tbody>
</table>`;
}

/** A page reads only, so rows written and stored data do not stop it. */
export const spent = (app: App, reads = false) => full(app, { writes: false, stranger: true, reads }) && "over_budget";

/** What a visitor reads instead of the board. The code under it is for the developer. */
const SAID: Partial<Record<Reason, string>> = {
  slow_down: "Too many reads right now. Try again in a minute.",
  closed_for_now: "This board takes a short break. Try again soon.",
  over_budget: "This board rests for today. It is back after midnight UTC.",
  service_ended: "This service has ended, so nothing shows here any more.",
  bad_player_token: "Your pass has ended. Reload the page to get a new one.",
};

/** An origin that says more than one website, or that would end the directive, stays out. */
const exact = (origins: string[]) => origins.filter((origin) => !/[*;,'"\s]/.test(origin));

/** The logo of the app, as a picture of ours or as one of our drawings in the accent. */
export function logoArt(address: string) {
  const logo = iconIn(address);
  return logo.startsWith("/picture/") ? html`<img src="${logo}" alt="" width="40" height="40">` : html`<svg viewBox="0 0 256 256" aria-hidden="true" focusable="false">${raw(LOGO_ART[logo] ?? "")}</svg>`;
}
/** The head of a frame that asked for the logo, or nothing when the app has none. */
async function logoHead(env: Env, app: App, asked: "0" | "1") {
  const logo = asked === "1" && (await faceOf(env, app)).logo;
  return logo && html`<header>${logoArt(logo)}</header>`;
}

/** What public/embed.js says about the page: its word for the numbers, and what a player with an ended pass no longer sees. */
const BOARD = { title: "Scores", what: "scores", own: "place", test: "TEST board" };
const MINE = { title: "Progress", what: "numbers", own: "progress", test: "TEST app" };

/** What stands around a board on its own page. */
type Alone = { app: string; logo: string | null; title: string; when: string };
/** The head of the page. It stands in #board, so that a new day comes with its lines. The title that the eye sees is over the table. */
const top = ({ app, logo, title, when }: Alone) => html`<h1 class="sr">${title}</h1>
<header>${logo ? logoArt(logo) : ""}<p><b dir="auto">${app}</b><span>${when}</span></p></header>`;

/** `named`: whether our name shows, which a license can end. Everything of ours that a player reads asks it. */
function page(c: Context<{ Bindings: Env }>, main: unknown, { status = 200, origins = [], test = false, cache = "no-store", kind = BOARD, pictures = false, own = false, alone, named, notice }: { status?: number; origins?: string[]; test?: boolean; cache?: string; kind?: typeof BOARD; pictures?: boolean; own?: boolean; alone?: Alone; named: boolean; notice?: string | null }) {
  // The look goes on to the style sheet as it came. The style sheet checks it.
  const look = new URLSearchParams();
  for (const name of Object.keys(colors.shape)) {
    const value = c.req.query(name);
    if (value !== undefined) look.set(name, value);
  }
  const reports = kind === BOARD && !birdsOnly(c);
  const ours = c.req.header("Sec-Fetch-Site") === "same-origin"; // Our own page, for its preview.
  // Who hears the height: whoever may frame it. The directory frames it too, and must not learn the websites of the key.
  const hears = own || birdsOnly(c) ? [] : [...(ours ? [new URL(c.req.url).origin] : []), ...exact(origins)];
  return c.html(
    html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${alone ? `${alone.title} · ${alone.app}` : `${kind.title}${named ? " · ScoreRoost" : ""}`}</title>
<link rel="stylesheet" href="/embed.css">
<link rel="stylesheet" href="/embed/theme.css?${look.toString()}">
<script src="/embed.js" defer></script>
</head>
<body${own ? html` class="alone"` : ""}${hears.length ? html` data-hears="${hears.join(" ")}"` : ""}>
<svg class="paint" aria-hidden="true" focusable="false"><radialGradient id="egg" cx="0.64" cy="0.2" r="1"><stop offset="0" class="lit"></stop><stop offset="0.46" class="mid"></stop><stop offset="1" class="dim"></stop></radialGradient></svg>
<main id="board" data-what="${kind.what}" data-own="${kind.own}">${alone ? top(alone) : ""}${main}</main>
<footer>${!named ? "" : own ? html`<a href="${WEBSITE}" rel="noreferrer">Made with ScoreRoost</a>` : html`<a href="${WEBSITE}" target="_blank" rel="noopener noreferrer">ScoreRoost</a>`}${notice ? html`<a href="${notice}" rel="noreferrer">Privacy notice</a>` : ""}${test ? html`<span class="test">${kind.test}</span>` : ""}<span id="note" role="status"></span>${reports ? html`<button id="report" type="button" hidden>Report a name</button>` : ""}</footer>${
      // Outside #board, which public/embed.js draws again while this is open. The names come from the lines that are there.
      reports
        ? html`
<dialog id="names" aria-labelledby="names-title"><h2 id="names-title">Report a name</h2><p class="ask">Which name do you want to report?</p><ul></ul><p role="status"></p><button class="close" type="button">Cancel</button></dialog>`
        : ""
    }
</body>
</html>`,
    status as 200,
    {
      "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; ${pictures || kind === MINE ? "img-src 'self'; " : ""}connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${(!own && [...(ours ? ["'self'"] : []), ...exact(origins)].join(" ")) || "'none'"}`,
      "Referrer-Policy": "strict-origin-when-cross-origin",
      ...SAFE,
      ...UNLISTED,
      "Cache-Control": cache,
      // Without this a browser could answer a request that has a token with the page it kept from one without, or our preview with one for another website.
      Vary: "Authorization, Sec-Fetch-Site",
    },
  );
}

const refused = (c: Context<{ Bindings: Env }>, reason: Reason, { said = SAID[reason] ?? "This board cannot be shown here.", ...more }: { origins?: string[]; test?: boolean; kind?: typeof BOARD; own?: boolean; said?: string; named: boolean }) =>
  page(c, html`<p class="refused">${said}</p><p class="code">${reason}</p>`, { status: statusOf(reason), ...more });

/** Which setting in the address is wrong, for the developer. Only names that we know, and never what was sent. */
function wrongIn({ issues }: z.ZodError) {
  const names = [...new Set(issues.flatMap(({ path }) => (path.length ? [String(path[0])] : [])))];
  if (names.includes("show")) return `In the address of this frame, show takes ${SHOWS.join(", ")}, with a comma between them.`;
  return names.length ? `The address of this frame has a wrong value for ${names.join(", ")}.` : "The address of this frame has a setting that it does not take.";
}

/* ---- One player's own progress ---- */

type Mine = Exclude<Awaited<ReturnType<AppObject["publicProgress"]>>, { refused: string }>;

/** A plain bar. An attribute, not a style, because the page may hold no style. */
const bar = (share: number) =>
  html`<svg class="bar" aria-hidden="true" focusable="false"><rect width="100%" height="100%"></rect><rect width="${(100 * Math.min(1, share)).toFixed(1)}%" height="100%"></rect></svg>`;

/** As many days of a run as fit a narrow frame. */
const DAYS = 14;

/**
 * The run on a line of time: one egg for each day, or week, that counted. We know how many and not which dates, so none is named.
 * The ring after them is today, or this week, while it is still to do.
 */
function runLine(run: number, open: boolean) {
  const shown = Math.min(run, DAYS);
  return html`<svg class="days" width="${(shown + (open ? 1 : 0)) * 14}" height="16" aria-hidden="true" focusable="false">${wire}${Array.from({ length: shown }, (_, i) => egg(String(i * 14 + 7), 7))}${
    open ? html`<circle cx="${shown * 14 + 7}" cy="11" r="3.5"></circle>` : ""
  }</svg>`;
}

const NOT_CHECKED = html`<span class="say">Not checked: the game sends this itself.</span>`;

function streakLine({ title, unchecked, every, run, best, freezes, state }: Mine["streaks"][number]) {
  const now = every === "day" ? "today" : "this week";
  const says = state === "done_today" ? `Done ${now}` : !best && !run ? "Not started" : state === "open" ? `Not yet ${now}` : "Ended";
  const more = [freezes && many(freezes, "freeze"), best > run && `Best ${many(best, every)}`, run > DAYS && `last ${DAYS} shown`].filter(Boolean);
  return html`<li data-key="streak ${title}"><span class="what" dir="auto">${title}</span><span class="value">${many(run, every)}</span>${
    run ? runLine(run, state === "open") : ""
  }<span class="say"><span class="${state === "done_today" ? "did" : ""}">${says}</span>${more.map((one) => ` · ${one}`)}</span>${unchecked ? NOT_CHECKED : ""}</li>`;
}

function levelLine({ title, balance, level, next_at }: Mine["currencies"][number]) {
  const at = along(next_at === null ? 1 : Math.max(0, Math.min(1, balance / next_at)));
  return html`<li data-key="level ${title}"><span class="what" dir="auto">${title}</span><span class="value">Level ${level}</span><svg class="way" aria-hidden="true" focusable="false">${wire}<line class="gone" x1="0" x2="${at}" y1="15" y2="15"></line>${egg(at, 7.5)}</svg><span class="say">${
    next_at === null ? `${number.format(balance)}, the last level` : `${number.format(balance)} of ${number.format(next_at)} · ${number.format(next_at - balance)} more for level ${level! + 1}`
  }</span></li>`;
}

/** The steps of one with several, each with the action that counts and how often. A finished step is an egg, an open one a ring. */
const stepsOf = (steps: Mine["goals"][number]["steps"]) =>
  html`<ul class="steps">${steps.map(({ on, count, of }) => {
    const did = count >= of;
    return html`<li class="${did ? "did" : ""}"><svg width="12" height="16" aria-hidden="true" focusable="false">${did ? egg("6", 7) : html`<circle cx="6" cy="10" r="3.5"></circle>`}</svg><span dir="auto">${on.replace(/[_.-]+/g, " ")}</span> <span class="count">${number.format(Math.min(count, of))} of ${number.format(of)}</span></li>`;
  })}</ul>`;

/** The badge of a goal, as src/badge.tsx draws it. The page asks for no drawing: each one that shows stands in it. When a picture fails, public/embed.js removes it, and the default behind it shows. */
function token({ icon: address, level, levels }: Mine["goals"][number]) {
  const icon = iconIn(address);
  const { all, lit, from } = ringOf(levels, level);
  const art = ICON_ART[icon] ?? ICON_ART[DEFAULT_ICONS.goal]!;
  const arc = (dashes: string, kind = "") => html`<circle class="arc${kind}" cx="32" cy="32" r="29.5" pathLength="${levels}" stroke-dasharray="${dashes}" stroke-dashoffset="${from}" transform="rotate(-90 32 32)"></circle>`;
  return html`<span class="token" aria-hidden="true"><svg viewBox="0 0 64 64" focusable="false"><circle class="disc" cx="32" cy="32" r="25"></circle>${arc(all)}${lit && arc(lit, " lit")}</svg>${
    icon.startsWith("/picture/") ? html`<img src="${icon}" alt="" loading="lazy">` : ""
  }<svg class="art" viewBox="0 0 256 256" focusable="false">${raw(level ? art : linesOf(art))}</svg></span>`;
}

const sign = (name: string) => html`<svg class="sign" viewBox="0 0 256 256" aria-hidden="true" focusable="false">${raw(SIGNS[name]!)}</svg>`;

const medium = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }); // One for all: making one is slow.

function goalLine(goal: Mine["goals"][number], offset: number) {
  const { title, unchecked, description, steps, level, levels, done, done_at, rare, starts, ends, resets } = goal;
  const day = (time: string) => medium.format(Date.parse(time) + offset * 60_000);
  const have = steps.reduce((sum, { count, of }) => sum + Math.min(count, of), 0);
  const need = steps.reduce((sum, { of }) => sum + of, 0);
  const far = steps.length > 1 ? `${steps.filter(({ count, of }) => count >= of).length} of ${steps.length} steps` : `${number.format(have)} of ${number.format(need)}`;
  const shared = goal.for === "everyone";
  const kind = goalKind(goal);
  const about = [kind[0]!.toUpperCase() + kind.slice(1), resets !== "never" && `new each ${resets}`, starts && `from ${day(starts)}`, ends && `until ${day(ends)}`].filter(Boolean).join(", ");
  const won = [
    levels > 1 ? `Level ${level} of ${levels}` : "",
    done_at && `Reached ${day(done_at)}`,
    shared ? "All players together" : `${rare < 2 ? "Nobody else has" : `${number.format(rare)} players have`} ${levels > 1 ? "this level" : "it"}`,
  ].filter(Boolean);
  return html`<li class="badge${level ? " has" : ""}" data-key="goal ${title}" data-level="${level}">${token(goal)}<div><span class="what" dir="auto">${title}</span><span class="value">${level ? "" : sign("lock-simple")}${done ? "Done" : far}</span>${
    description && html`<span class="about" dir="auto">${description}</span>`
  }${done ? "" : steps.length > 1 ? stepsOf(steps) : bar(have / need)}${level ? html`<span class="say">${won.join(" · ")}</span>` : levels > 1 ? html`<span class="say">${levels} levels</span>` : ""}${
    shared || isQuest(goal) ? html`<span class="say">${sign(shared ? "handshake" : "flag-banner")}${about}</span>` : ""
  }${unchecked ? NOT_CHECKED : ""}</div></li>`;
}

/** The streaks, the currencies that have levels, and the badges, those that the player has first. A kind that the app does not use takes no room. */
function progress({ handle, name, label, streaks, currencies, goals }: Mine, offset: number, who?: string) {
  const every = new Set(streaks.filter(({ run }) => run).map((one) => one.every));
  const quests = goals.filter(isQuest).length;
  // What one egg is stands beside the eggs.
  const parts = [
    ["flame", "Streaks", every.size ? `One egg is one ${[...every].join(" or ")}` : "", streaks.map(streakLine)],
    ["stairs", "Levels", "The egg is you", currencies.filter(({ level }) => level !== null).map(levelLine)],
    [
      quests && quests === goals.length ? "flag-banner" : "medal",
      !quests ? "Achievements" : quests === goals.length ? "Quests" : "Achievements & quests",
      goals.some(({ steps, done }) => !done && steps.length > 1 && steps.some(({ count, of }) => count >= of)) ? "One egg is one finished step" : "",
      [...goals].sort((a, b) => Number(b.level > 0) - Number(a.level > 0)).map((goal) => goalLine(goal, offset)),
    ],
  ] as const;
  return html`<h1 class="head"><span class="title">Your progress</span> <span class="of">${who ?? (name !== undefined ? ownName(name, label!) : handle === null ? "" : birdName(handle))}</span></h1>${
    parts.some(([, , , lines]) => lines.length)
      ? parts.map(([mark, name, key, lines]) => (lines.length ? html`<div class="part"><h2>${sign(mark)}${name}</h2>${key && html`<p>${key}</p>`}</div><ul class="mine">${lines}</ul>` : ""))
      : html`<p class="refused">Nothing to show yet.</p>`
  }`;
}

/** Made-up progress, for a page that has no player token yet. It reads nothing, and its head says what it is. */
function sampleOf(now: number): Mine {
  const plain = { description: null, icon: DEFAULT_ICONS.goal, banner: null };
  const goal = { ...plain, goal: "sample", secret: false, levels: 1, level: 0, done: false, done_at: null, rare: 0, starts: null, ends: null, resets: "never", for: "player" } as const;
  return {
    handle: null,
    streaks: [{ ...plain, streak: "sample", last: null, title: "Daily play", every: "day", run: 6, best: 9, freezes: 1, state: "open" }],
    currencies: [{ ...plain, currency: "sample", title: "Points", balance: 320, level: 4, next_at: 500 }],
    goals: [
      { ...goal, title: "First win", steps: [{ on: "win", count: 1, of: 1 }], level: 1, done: true, done_at: new Date(now - 3 * 86_400_000).toISOString(), rare: 128 },
      { ...goal, title: "Ten wins", steps: [{ on: "win", count: 7, of: 10 }] },
      { ...goal, title: "Play three times this week", icon: "flag-banner", steps: [{ on: "play", count: 2, of: 3 }], resets: "week" },
    ],
  };
}

// By UTC unless the page's author says how far from it: nothing is read from the device.
const mine = shared.extend({
  utc_offset: z.coerce.number().pipe(utcOffset).default(0),
  show: z.string().max(100).transform((text) => text.split(",")).pipe(z.array(z.enum(SHOWS))).default([...SHOWS]),
  sample: z.enum(["0", "1"]).default("0"),
});
/** What is left with the parts that the frame asked for. */
const onlyShown = (all: Mine, show: readonly (typeof SHOWS)[number][]): Mine => ({
  ...all,
  streaks: show.includes("streaks") ? all.streaks : [],
  currencies: show.includes("levels") ? all.currencies : [],
  // Of the daily draw only the quests of today, and one that the player finished before a change of the list.
  goals: all.goals.filter((goal) => (goal.drawn !== false || goal.level > 0) && show.includes(isQuest(goal) ? "quests" : "achievements")),
});

// Before the route of a board, which would take `+me` for a key. It is never cached, and without a token it asks the app's object nothing.
embed.get("/:key/+me", async (c) => {
  const found = await appOfPublicKey(c.env.DB, c.req.param("key"), LICENSE);
  if (!found) return refused(c, "bad_public_key", { kind: MINE, named: await showsNameNow(c.env.DB) });
  const { app, origins, last_day } = found;
  const known = { origins, test: app.test_of !== null, kind: MINE, named: await showsName(found.more) };
  const closed = isOver(last_day) ? "service_ended" : (shut(app) ?? spent(app, true));
  if (closed) return refused(c, closed, known);
  const asked = mine.safeParse(c.req.query());
  if (!asked.success) return refused(c, "bad_request", { ...known, said: wrongIn(asked.error) });
  const { utc_offset, show, sample, logo } = asked.data;
  const sent = c.req.header("Authorization");
  if (sent === undefined && sample === "1") return page(c, html`${await logoHead(c.env, app, logo)}${progress(onlyShown(sampleOf(Date.now()), show), utc_offset, "Sample, not a real player")}`, known);
  if (sent === undefined) return page(c, html`${await logoHead(c.env, app, logo)}<p class="refused quiet">Your progress shows here when you are signed in.</p>`, known);
  const who = await playerIn(c.env, app, c.req.raw);
  if ("no" in who) return refused(c, who.no, known);
  const has = await appObject(c.env, app).publicProgress(who.player, utc_offset, who.ended);
  if ("refused" in has) return refused(c, has.refused, known);
  return page(c, html`${await logoHead(c.env, app, logo)}${progress(onlyShown(has, show), utc_offset)}`, known);
});

/** The same for every report, whatever became of it, so it says nothing about a player. */
const heard = (c: Context) => c.body(null, 204);

// A report only marks a name, for the developer to look at: worker/app-object/player.ts. Before the route of a board, as `+me` is.
const report = (find: (db: D1Database, key: string) => Promise<{ app: App; intake: string; last_day: string | null } | null>) => async (c: Context<{ Bindings: Env }>) => {
  // Only from our own frame, or any website could make its visitors report a name. The address is counted for a minute, and never stored.
  if (c.req.header("Origin") !== new URL(c.req.url).origin || !(await c.env.LIMIT_OPEN.limit({ key: `report name ${visitorOf(c.req.raw)}` })).success) return heard(c);
  const found = await find(c.env.DB, c.req.param("key")!);
  const sent = nameReport.safeParse(await c.req.json().catch(() => null));
  // The switch that stops writes, and an app that is shut, stop this write too.
  if (found && sent.success && found.intake !== "off" && !isOver(found.last_day) && !shut(found.app) && !full(found.app, { writes: true, stranger: true })) await appObject(c.env, found.app).reportName(sent.data.handle, sent.data.name, found.app.room);
  return heard(c);
};
const reported = bodyLimit({ maxSize: 1024, onError: heard });
embed.post("/:key/+report", reported, report(appOfPublicKey));

// The key, the app and the board are checked as worker/public.ts does it. The websites of the key are kept by `frame-ancestors`.
embed.get("/:key/:board", async (c) => {
  const found = await (c.req.header("Authorization") === undefined ? appForRead : appOfPublicKey)(c.env.DB, c.req.param("key"), LICENSE);
  if (!found) return refused(c, "bad_public_key", { named: await showsNameNow(c.env.DB) });
  const { app, origins, last_day } = found;
  const known = { origins, test: app.test_of !== null, named: await showsName(found.more) };
  const closed = isOver(last_day) ? "service_ended" : (shut(app) ?? spent(app, true));
  if (closed) return refused(c, closed, known);
  const asked = query.safeParse(c.req.query());
  const board = boardKey.safeParse(c.req.param("board"));
  if (!asked.success || !board.success) return refused(c, "bad_request", { ...known, said: asked.error && wrongIn(asked.error) });
  const { rows, title, period, segment, logo } = asked.data;
  const teams = asked.data.teams === "1";

  const sent = c.req.header("Authorization");
  let said: Said;
  if (sent === undefined) {
    // The cached part counts the read, as for the public API.
    said = await (await cachedRead(c.req.raw, app, teams ? "embed-teams" : "embed", { board: board.data, period, segment, limit: rows })).json<Said>();
    if ("list" in said) said.list = said.list.slice(0, rows); // It can be a longer one.
  } else {
    const who = await playerIn(c.env, app, c.req.raw);
    if ("no" in who) return refused(c, who.no, known);
    said = await appObject(c.env, app).publicEmbed(board.data, { period, segment }, rows, who.player, { teams, ended: who.ended });
  }
  if ("refused" in said) return refused(c, said.refused, known);
  // Read for each answer, and not in the cached part: two frames of one board can differ in it.
  const head = await logoHead(c.env, app, logo);
  return page(c, html`${head}${table(said, rows, title === "1", birdsOnly(c), teams)}`, { ...known, pictures: !!(said.icon || said.banner || head), cache: sent === undefined ? "public, max-age=10" : "no-store" });
});

/* ---- A board on its own page ---- */

/**
 * One public board for whoever has its link: /b/<app>/<board>. The id of the app is random, so nobody finds one, or another app, by a guess.
 * It is the embed with a head: the same lines, names, script and refusals. It needs no public key and no website, and no page may frame it.
 * Closed until the developer sets `page` on the board. A page that is off, a private board, no board and no app all get the same answer.
 * An app that is stopped, over its limit or at its end says so for each address, before it is asked. So whoever has the id of an app learns that, and nothing about its boards.
 */
export const boardPage = new Hono<{ Bindings: Env }>();
boardPage.use(onlyHttps);

boardPage.post("/:key/+report", reported, report(async (db, id) => {
  const found = await appOfPage(db, id);
  return found && { app: found, intake: found.intake, last_day: found.last_day };
}));

boardPage.get("/:app/:board", async (c) => {
  const own = true;
  const asked = pageQuery.safeParse(c.req.query());
  const board = boardKey.safeParse(c.req.param("board"));
  // Before the app is looked up, so that this says nothing about it.
  if (!asked.success || !board.success) return refused(c, "bad_request", { own, named: await showsNameNow(c.env.DB) });
  const app = await appOfPage(c.env.DB, c.req.param("app"), LICENSE);
  const named = app ? await showsName(app.more) : await showsNameNow(c.env.DB);
  if (!app) return refused(c, "unknown_board", { own, named });
  const known = { own, test: app.test_of !== null, named };
  const closed = isOver(app.last_day) ? "service_ended" : (shut(app) ?? spent(app, true));
  if (closed) return refused(c, closed, known);
  const said = await (await cachedRead(c.req.raw, app, "page", { board: board.data, ...asked.data, limit: PAGE_ROWS })).json<Said>();
  if ("list" in said) said.list = said.list.slice(0, PAGE_ROWS); // It can be a longer one.
  if ("refused" in said) return refused(c, said.refused, said.refused === "unknown_board" ? { own, named } : known);
  const { logo } = await faceOf(c.env, app);
  const alone = { app: app.name, logo, title: said.title, when: whenOf(said) };
  return page(c, table(said, PAGE_ROWS, true, false), { ...known, alone, notice: said.privacy_url, pictures: true, cache: "public, max-age=10" });
});
