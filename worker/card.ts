import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { App } from "./apps";
import { DAY } from "./app-object/day";
import { formatScore, nth } from "./app-object/format";
import { SIZES, type Size, brandOf, eggAt, round, standsAt, wideOf, wireOf } from "./card-shape";
import { CARD_DAYS } from "./end-dates";
import { full, guards, roomOf } from "./guard";
import { isOver } from "./last-day";
import { LICENSE, showsName, showsNameNow } from "./license";
import { visitorOf } from "./limit";
import { MARK } from "./mark";
import { NOTICE, cachedRead, roomFor } from "./public";
import { type Card, openCard } from "./public-keys";
import { LAST_DAY } from "./settings";
import { WEBSITE } from "./website";
import { SAFE, UNLISTED } from "./wire";

/**
 * The page of a score card: /card/<sealed text>. Everything on it is in the address, so we store nothing, and it never changes.
 * Anybody who has the address sees it. A search engine is told to leave it out. public/card.js saves it as a picture, in the browser.
 */
export const card = new Hono<{ Bindings: Env }>();

/* The colors of src/style.css as numbers, written into the shapes, because the picture is drawn from them. */
const DUSK = "#002830"; // --dusk
const LOW = "#0c4649"; // --low
const INK = "#f2eee7"; // --ink
const MIST = "#b8cccd"; // --rail-ink
const WIRE = "#928373"; // --wire
const WIRE_LIT = "#dccfbc"; // --wire-lit
const EGG = ["#cdf9f5", "#7adfda", "#2f969f"]; // --egg-lit, --egg, --egg-dim
const WARN = "#eec96c"; // --warn

const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The period in words, from its first day. A card of the last 24 hours or 7 days has the day when it was made. */
export function periodName(every: Card[3], period: string | null) {
  if (!period) return { last_24_hours: "Last 24 hours", last_7_days: "Last 7 days" }[every as string] ?? "All time";
  const day = date.format(Date.parse(period));
  if (every === "month") return day.replace(/^\d+ /, "");
  return { day, week: `Week of ${day}`, season: `Season from ${day}`, once: day, all: day, last_24_hours: `24 hours to ${day}`, last_7_days: `7 days to ${day}` }[every];
}

/** The longest start of the text that is at most so wide, with "…" when it is cut. */
function cut(text: string, most: number) {
  if (wideOf(text) <= most) return text;
  const letters = [...text];
  while (wideOf(letters.join("")) + 1 > most) letters.pop();
  return `${letters.join("").trimEnd()}…`;
}

/** A size at which the text fits its room, and a cut text when it would get too small. A number only gets smaller: it is never cut. */
function fit(text: string, size: number, room: number, whole = false) {
  const wide = wideOf(text);
  if (wide * size <= room) return { text, size };
  const smallest = size * 0.6;
  if (whole || wide * smallest <= room) return { text, size: Math.floor(room / wide) };
  return { text: cut(text, room / smallest), size: Math.floor(smallest) };
}

/** A title on one line, or on a few when it is long. A line breaks at a space where it has one, and the last one is cut. */
function lines(text: string, size: number, room: number, most: number): { size: number; lines: string[] } {
  if (wideOf(text) * size <= room) return { size, lines: [text] };
  const small = Math.floor(size * 0.84);
  const wide = room / small;
  const all: string[] = [];
  let rest = text;
  while (all.length < most - 1 && wideOf(rest) > wide) {
    let line = cut(rest, wide + 1).slice(0, -1);
    const space = line.lastIndexOf(" ");
    if (space > line.length / 3) line = line.slice(0, space);
    all.push(line.trimEnd());
    rest = rest.slice(line.length).trim();
  }
  return { size: small, lines: [...all, cut(rest, wide)] };
}

type Style = { size: number; room: number; color?: string; weight?: number; end?: boolean; whole?: boolean };
function words(x: number, y: number, value: string, { size, room, color = MIST, weight = 400, end = false, whole = false }: Style) {
  const fitted = fit(value, size, room, whole);
  return html`<text x="${x}" y="${y}" font-size="${fitted.size}" font-weight="${weight}" font-family="Atkinson Next, sans-serif" fill="${color}" text-anchor="${end ? "end" : "start"}" letter-spacing="${fitted.size < 80 ? 0 : round(-0.02 * fitted.size)}">${fitted.text}</text>`;
}

type Said = { title: string; period: string; place: number; of: number; score: string; name: string; test: boolean; label: string; named: boolean };

/**
 * One picture for all three sizes. The wire runs from the last place to the first, and the one egg on it is the player.
 * Every color and place is in the shapes, because public/card.js draws the same shapes onto a canvas.
 */
function picture(key: Size, { title, period, place, of, score, name, test, label, named }: Said) {
  const p = SIZES[key];
  const { w, h, pad } = p;
  const [low, , high] = p.wire;
  const end = (at: number, height: number) => html`<line x1="${at}" y1="${height - 14}" x2="${at}" y2="${height + 14}" stroke="${at > pad ? WIRE_LIT : WIRE}" stroke-width="4" stroke-linecap="round"></line>`;

  // TEST stands on the first line at the right, or left of our mark and name where those are at the top. A story has room for it above.
  const brand = brandOf(p);
  const ours = named && key === "wide" ? brand.room : 0;
  const [tagW, tagH] = [p.small * 3.6, p.small * 1.7];
  const tagX = w - pad - tagW - ours;
  const beside = ours + (test && key !== "tall" ? tagW + 32 : 0);
  const head = lines(title, p.title.size, w - 2 * pad - beside, p.title.most);
  const top = head.lines.length > 1 ? p.title.many : p.title.one;
  const tagY = key === "tall" ? 130 : round((key === "wide" ? p.brand[1] : top) - p.small * 0.36 - tagH / 2);
  const below = top + (head.lines.length - 1) * p.title.step + p.title.gap;
  const [placeY, placeSize, placeRoom] = p.place;
  const [ofY, ofSize] = p.of;
  const [, brandY, brandAt] = p.brand;

  return html`<svg class="card ${key}" data-size="${key}" data-file="${named ? "scoreroost-" : ""}card-${key}.png" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">
<defs>
<linearGradient id="${key}-sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${h}"><stop offset="0" stop-color="${DUSK}"></stop><stop offset="1" stop-color="${LOW}"></stop></linearGradient>
<linearGradient id="${key}-wire" gradientUnits="userSpaceOnUse" x1="${pad}" y1="0" x2="${w - pad}" y2="0"><stop offset="0" stop-color="${WIRE}"></stop><stop offset="1" stop-color="${WIRE_LIT}"></stop></linearGradient>
<radialGradient id="${key}-egg" gradientUnits="userSpaceOnUse" cx="${round(p.egg * 0.14)}" cy="${round(-p.egg * 1.04)}" r="${round(p.egg * 1.25)}"><stop offset="0" stop-color="${EGG[0]}"></stop><stop offset="0.46" stop-color="${EGG[1]}"></stop><stop offset="1" stop-color="${EGG[2]}"></stop></radialGradient>
</defs>
<rect x="0" y="0" width="${w}" height="${h}" fill="url(#${key}-sky)"></rect>
<path class="wire" d="${wireOf(p)}" fill="none" stroke="url(#${key}-wire)" stroke-width="4" stroke-linecap="round"></path>
${end(pad, low)}${end(w - pad, high)}
<path class="you" d="${eggAt(p.egg)}" transform="${standsAt(p, place, of)}" fill="url(#${key}-egg)"></path>
${of > 1 ? words(pad, low + p.under, "Last place", { size: p.small, room: 300 }) : ""}
${words(w - pad, high + p.under, "First place", { size: p.small, room: 300, end: true })}
${head.lines.map((line, i) => words(pad, top + i * p.title.step, line, { size: head.size, room: w - 2 * pad - beside, color: INK, weight: 700 }))}
${words(pad, below, period, { size: p.period, room: w - 2 * pad })}
${words(pad - Math.round(placeSize * 0.04), placeY, nth(place), { size: placeSize, room: placeRoom, color: INK, weight: 750, whole: true })}
${words(pad, ofY, `of ${number.format(of)} ${of === 1 ? "player" : "players"}`, { size: ofSize, room: placeRoom })}
${words(p.name.x, p.name.y, name, { size: p.name.size, room: p.name.room, color: INK, weight: 600, end: p.name.end })}
${words(p.score.x, p.score.y, score, { size: p.score.size, room: p.score.room, color: INK, weight: 650, end: p.score.end, whole: true })}
${words(p.label.x, p.label.y, "Score", { size: p.label.size, room: 300, end: p.label.end })}
${
  test
    ? html`<rect x="${tagX}" y="${tagY}" width="${tagW}" height="${tagH}" rx="6" fill="none" stroke="${WARN}" stroke-width="3"></rect>
<text x="${tagX + tagW / 2}" y="${round(tagY + tagH / 2 + p.small * 0.36)}" font-size="${p.small}" font-weight="750" font-family="Atkinson Next, sans-serif" fill="${WARN}" text-anchor="middle" letter-spacing="0">TEST</text>`
    : ""
}
${
  named
    ? html`<path d="${MARK.egg}" transform="${brand.mark}" fill="${EGG[1]}"></path><path d="${MARK.cup}" transform="${brand.mark}" fill="${INK}"></path>
<text x="${brand.x}" y="${brandY}" font-size="${p.small}" font-weight="700" font-family="Atkinson Next, sans-serif" fill="${INK}" text-anchor="${brandAt}" letter-spacing="0">ScoreRoost</text>`
    : ""
}
</svg>`;
}

/** The choice of the size, and the two ways to take the picture along. public/card.js shows the buttons. */
const take = html`<fieldset class="sizes">
<legend class="sr">Size of the picture</legend>
${(Object.keys(SIZES) as Size[]).map((key) => html`<label><input type="radio" name="size" value="${key}"${key === "wide" ? html` checked` : ""}><i class="${key}" aria-hidden="true"></i>${key[0]!.toUpperCase() + key.slice(1)}</label>`)}
</fieldset>
<div class="act" hidden>
<button type="button" class="button main" id="save"><svg class="tick" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 8.5l3.5 3.5 7.5-8" pathLength="1"></path></svg><span>Save as picture</span></button>
<button type="button" class="button" id="share" hidden>Share</button>
</div>
<p class="said" id="said" role="status"></p>`;

/** `named`: whether our name and our mark show, which a license can end. */
function page(c: Context, title: string, main: unknown, status: 200 | 404 | 410 | 429, named: boolean, notice?: string | null) {
  return c.html(
    html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#150f0c">
<title>${title}${named ? " · ScoreRoost" : ""}</title>
${named ? html`<link rel="icon" href="/mark.svg">
` : ""}<link rel="stylesheet" href="/card.css">
<script src="/card.js" defer></script>
</head>
<body>
<main>${main}</main>
${named || notice ? html`<footer>${named ? html`<a href="${WEBSITE}">ScoreRoost</a>` : ""}${notice ? html` <a href="${notice}">Privacy notice</a>` : ""}</footer>
` : ""}</body>
</html>`,
    status,
    {
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      ...SAFE,
      ...UNLISTED,
      "Cache-Control": status === 200 ? "public, max-age=10" : "no-store",
    },
  );
}

/** A card that cannot be shown: what happened, and the next step. */
const say = (c: Context, heading: string, more: string, status: 404 | 410 | 429, named: boolean) =>
  page(
    c,
    heading,
    html`<div class="gone"><h1>${heading}</h1><p>${more}</p>${
      status === 429 ? html`<p><a class="button main" href="">Try again</a></p>` : named ? html`<p><a class="button" href="${WEBSITE}">What is ScoreRoost</a></p>` : ""
    }</div>`,
    status,
    named,
  );
const ended = (c: Context, named: boolean) => say(c, "This card has ended.", `A score card stays for ${CARD_DAYS} days at most. Ask the player for a new one.`, 410, named);

card.get("/:sealed", async (c) => {
  const said = openCard(c.req.param("sealed"));
  if (!said) return say(c, "There is no card at this address.", "Check that the whole address was copied.", 404, await showsNameNow(c.env.DB));
  const [app, made, title, every, period, place, of, score, name, hash, shown] = said;
  const ends = made + CARD_DAYS * DAY;
  if (Date.now() >= ends) return ended(c, await showsNameNow(c.env.DB));
  if (!(await roomFor(c.env, app, visitorOf(c.req.raw)))) return say(c, "Too many reads right now.", "Try again in a minute.", 429, await showsNameNow(c.env.DB));
  // A card ends at the next request when its player was deleted after it was made, and when we suspended the app or it is deleted.
  const row = await c.env.DB.prepare(
    `SELECT iif(frozen IS NULL, status, 'suspended') AS status, jurisdiction, test_of, ${guards()}, EXISTS (SELECT 1 FROM deleted_player WHERE deleted_player.app = app.id AND hash = ?2 AND received >= ?3) AS gone, ${LAST_DAY}, ${LICENSE} AS license
     FROM app JOIN workspace ON workspace.id = app.workspace WHERE app.id = ?1`,
  )
    .bind(app, hash, made)
    .first<{ status: App["status"] | "deleting"; jurisdiction: App["jurisdiction"]; test_of: string | null; guards: string; gone: number; last_day: string | null; license: string | null }>();
  const named = row ? await showsName(row.license) : await showsNameNow(c.env.DB);
  if (isOver(row?.last_day)) return say(c, named ? "ScoreRoost has ended." : "This service has ended.", "So this card cannot be shown any more.", 410, named);
  if (!row || row.gone || row.status === "suspended" || row.status === "deleting") return ended(c, named);
  const test = row.test_of !== null;
  const when = periodName(every, period);
  const points = formatScore(score, shown);
  const summary = `${name}: place ${number.format(place)} of ${number.format(of)} on ${title}, score ${points}. ${when}.${test ? " This is a test." : ""}`;
  const moment = `${date.format(made)} at ${new Date(made).toISOString().slice(11, 16)} UTC`;
  const drawn = { title, period: when, place, of, score: points, name, test, label: summary, named };
  return page(
    c,
    `Place ${number.format(place)} of ${number.format(of)} on ${title}`,
    html`<h1 class="sr">Score card</h1>
<div class="stage">${(Object.keys(SIZES) as Size[]).map((key) => picture(key, drawn))}</div>
${take}
<div class="facts">
<p>This card shows how things stood on ${moment}. It does not change.</p>
<p class="quiet">Its page ends on ${date.format(ends)}.</p>
</div>`,
    200,
    named,
    // The app says where its notice is. A card shows without the link when that cannot be read now, or when strangers used up their part of a spending limit.
    full({ room: roomOf(row.guards), test_of: row.test_of }, { writes: false, stranger: true })
      ? null
      : await cachedRead(c.req.raw, { id: app, jurisdiction: row.jurisdiction }, "view", { board: NOTICE }).then((res) => res.json<{ privacy_url?: string | null }>()).then(({ privacy_url }) => privacy_url, () => null),
  );
});
