import { type Context, Hono } from "hono";
import { html } from "hono/html";
import type { AppObject } from "./app-object";
import { appOfPage, faceOf, shut } from "./apps";
import { logoArt, spent } from "./embed";
import { isOver } from "./last-day";
import { LICENSE, showsName, showsNameNow } from "./license";
import { LINK_WORDS, type LinkWord } from "./link-words";
import { PLATFORMS } from "./listing-words";
import { iconIn } from "./looks";
import { profileOf } from "./profile";
import { LINK, cachedRead } from "./public";
import { type Reason, statusOf } from "./reasons";
import { typedCodeOf } from "./schemas";
import { onlyHttps } from "./v1";
import { SAFE, UNLISTED } from "./wire";
import { WEBSITE } from "./website";

/**
 * The page behind a link that a player shares: /i/<app>/<code>. It opens the game with the code, leads to the store, and shows the code to type.
 * A messenger reads it for its preview, so it names nobody and says nothing of what was sent with the link. It only reads, and has no script, no cookie and no address of ours elsewhere.
 * A wrong code, one that ended, links that are off and an app that is not there have one and the same page.
 */
export const links = new Hono<{ Bindings: Env }>();
links.use(onlyHttps);

const HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer", // The address has the code.
  "Cross-Origin-Opener-Policy": "same-origin",
  ...SAFE,
  ...UNLISTED,
};

type Read = Extract<ReturnType<AppObject["linkPage"]>, { privacy_url: unknown }> & { refused?: undefined };
type Button = { word: LinkWord; to: string; platform?: string; host?: string };
type Game = { name: string; logo: string | null; picture: string | null; headline: string | null; test: boolean; code: string; buttons: Button[]; typed_first: boolean; notice: string | null };

/** Marks around a name that is written in another direction keep it from turning the sentence. */
const apart = (name: string) => `\u2068${name}\u2069`;
const say = (word: LinkWord, { game = "", platform = "" } = {}) => LINK_WORDS[word].replace("{game}", () => apart(game)).replace("{platform}", () => platform);

/** Google Play hands what stands in `referrer` to the game at its first start. The other stores pass nothing on. */
function storeAddress(url: string, code: string) {
  const address = new URL(url);
  if (address.host === "play.google.com") address.searchParams.set("referrer", `invite=${code}`);
  return address.href;
}
/** Where a button leads, for one that opens a website: the page has the address of the copy, so people must see it. */
const hostOf = (to: string) => (to.startsWith("https:") ? new URL(to).host : undefined);

function draw({ game, closed, named }: { game?: Game; closed?: LinkWord; named: boolean }) {
  const title = game ? say("title", { game: game.name }) : say(closed === "gone" ? "gone_title" : "rest_title");
  const code = game && html`<section class="code"><h2>${say("code")}</h2><p class="letters" dir="ltr">${game.code}</p><p>${say("how")}</p></section>`;
  const about = game && (game.headline ?? say("invites", { game: game.name }));
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
${game ? html`<meta property="og:title" content="${title}">
<meta property="og:description" content="${about}">
${game.picture ? html`<meta property="og:image" content="${game.picture}">` : ""}` : ""}
<link rel="stylesheet" href="/embed/theme.css?look=auto">
<link rel="stylesheet" href="/link.css">
</head>
<body>
${game ? html`<header>${game.logo ? logoArt(game.logo) : ""}<b dir="auto">${game.name}</b>${game.test ? html`<span class="test">TEST</span>` : ""}</header>` : ""}
<main>
${
      game
        ? html`<h1>${say("invites", { game: game.name })}</h1>${game.headline ? html`<p class="headline" dir="auto">${game.headline}</p>` : ""}${game.typed_first ? code : ""}
<ul>${game.buttons.map(({ word, to, platform, host }, i) => html`<li><a class="button${i || game.typed_first ? "" : " main"}" href="${to}" rel="noreferrer">${say(word, { platform })}</a>${host ? html`<small dir="ltr">${host}</small>` : ""}</li>`)}</ul>${game.typed_first ? "" : code}`
        : html`<h1>${title}</h1><p>${say(closed!)}</p>`
    }
</main>
<footer>${game?.notice ? html`<a href="${game.notice}" rel="noreferrer">${say("privacy")}</a>` : ""}${named ? html`<a href="${WEBSITE}" rel="noreferrer">Made with ScoreRoost</a>` : ""}</footer>
</body>
</html>`;
}

/** What the page says while the app or the reader has to wait. Everything else is the page of a link that doesn't work. */
const CLOSED: Partial<Record<Reason, LinkWord>> = { service_ended: "over", over_budget: "closed", closed_for_now: "closed", slow_down: "too_many" };
const refuse = (c: Context, reason: Reason, named: boolean) =>
  c.html(draw({ closed: CLOSED[reason] ?? "gone", named }), (CLOSED[reason] ? statusOf(reason) : 404) as 404, { ...HEADERS, "Cache-Control": "no-store" });

links.get("/:app/:code", async (c) => {
  const code = typedCodeOf(8).safeParse(c.req.param("code"));
  // Before the app is looked up. The words at the foot are those of the copy, so that this page is the same for every cause.
  const named = await showsNameNow(c.env.DB);
  if (!code.success) return refuse(c, "wrong_invite_code", named);
  const app = await appOfPage(c.env.DB, c.req.param("app"), LICENSE);
  if (!app) return refuse(c, "wrong_invite_code", named);
  const closed = isOver(app.last_day) ? "service_ended" : shut(app) || spent(app);
  if (closed) return refuse(c, closed, named);
  const read = await cachedRead(c.req.raw, app, "view", { board: `${LINK}${code.data}` });
  const said = await read.json<Read | { refused: Reason }>();
  if (said.refused) return refuse(c, said.refused, named);

  const [{ logo, banner }, profile] = await Promise.all([faceOf(c.env, app), profileOf(c.env.DB, app.test_of ?? app.id)]);
  const stores = (profile?.platforms ?? []).flatMap(({ platform, url }) => (url ? [{ platform, url }] : []));
  const web = said.web ?? stores.find(({ platform }) => platform === "web")?.url;
  const buttons: Button[] = [
    ...(said.open ? [{ word: "open" as const, to: said.open, host: hostOf(said.open) }] : []),
    ...(web ? [{ word: "web" as const, to: web, host: hostOf(web) }] : []),
    ...stores.flatMap(({ platform, url }) => (platform === "web" ? [] : [{ word: "store" as const, to: storeAddress(url, code.data), platform: PLATFORMS[platform] }])),
  ];
  const picture = [banner, logo].find((one) => one && iconIn(one).startsWith("/picture/")) ?? null; // A messenger shows no drawing.
  const game: Game = { name: app.name, logo, picture, headline: profile?.headline ?? null, test: app.test_of !== null, code: code.data, buttons, typed_first: !said.open && !said.web, notice: said.privacy_url };
  return c.html(draw({ game, named: await showsName(app.more) }), 200, { ...HEADERS, "Cache-Control": "public, max-age=60" });
});
