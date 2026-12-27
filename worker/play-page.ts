import { type Context, Hono } from "hono";
import { z } from "zod";
import { html } from "hono/html";
import type { AppObject } from "./app-object";
import { type App, faceOf, shut } from "./apps";
import { logoArt, spent } from "./embed";
import { isOver } from "./last-day";
import { LICENSE, showsName, showsNameNow } from "./license";
import { PLAY_SAID, PLAY_WORDS, type PlayWord } from "./play-words";
import { playerMailOf } from "./player-mail";
import { PLAY, cachedRead } from "./public";
import { appOfPublicKey } from "./public-keys";
import { type Reason, statusOf } from "./reasons";
import { signInSettings } from "./schemas";
import { signInIdsOf } from "./sign-in-ids";
import { onlyHttps } from "./v1";
import { SAFE, UNLISTED } from "./wire";
import { WEBSITE } from "./website";

/**
 * The page where players sign in outside a game: /play/<public key>, and /play/<public key>/delete to delete an account.
 * Google and Apple send the browser to /play/back, one address for the whole copy. Which game it was stands in the browser: public/play.js.
 * The page has no rights of its own. Its script makes the public calls that a game makes, and worker/public.ts lets this address make them.
 * No cookie, no frame, nothing of anybody else, and nothing of the address is ever written into it.
 */
export const play = new Hono<{ Bindings: Env }>();
play.use(onlyHttps);
// The page works at one address: its calls, and the return address at Google and Apple. A game in a store can still open one that the copy had before, and the browser takes what stands after the `#` along.
play.use(async (c, next) => {
  const { host, pathname, search } = new URL(c.req.url);
  return host === new URL(c.env.AUTH_ORIGIN).host ? next() : c.body(null, 302, { ...HEADERS, Location: `${new URL(c.env.AUTH_ORIGIN).origin}${pathname}${search}` });
});

type Settings = ReturnType<AppObject["playPage"]>;
type Ways = { google?: string; apple?: string; email?: true };
/** What the page knows of its app. Nothing of it is there for an address that belongs to none. */
type Game = { key: string; name: string; developer: string; test: boolean; logo: string | null; settings: Settings };

/** Google's mark, as its rules for the sign-in button ask for it: its four colours, never changed. */
const GOOGLE_G = html`<svg class="mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

/** The app's name between marks that keep a name in another direction from turning the sentence. */
const apart = (name: string) => `\u2068${name}\u2069`;
/** A right-to-left title turns the whole page. */
const TURNS = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

const HEADERS = {
  // Google and Apple are a change of the page and no call, so nothing here needs their addresses.
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cache-Control": "no-store",
  ...SAFE,
  ...UNLISTED,
};

type Drawn = { game?: Game; ways?: Ways; gone?: boolean; typed?: boolean; closed?: "closed" | "over" | "rest" | "page_off" | "nothing_open" | "too_many"; named: boolean };
const page = (c: Context, { status = 200, ...drawn }: Drawn & { status?: number }) => c.html(draw(drawn), status as 200, HEADERS);

/** One page for everything. The script shows one of its screens at a time. `closed`: the sentence that stands there instead. `typed`: whether the app takes a code from the game now. */
function draw({ game, ways = {}, gone = false, typed = true, closed, named }: Drawn) {
  const own = game?.settings.page?.words ?? {};
  const say = (word: PlayWord) => (own[word] ?? PLAY_WORDS[word]).replaceAll("{game}", () => apart(game?.name ?? "the game")).replaceAll("{developer}", () => apart(game?.developer ?? "the developer"));
  const look = game?.settings.page?.look ?? {};
  const theme = new URLSearchParams(Object.entries(look).flatMap(([name, value]) => (name === "logo" ? [] : [[name, String(value)]])));
  const contact = game?.settings.contact;
  const notice = game?.settings.privacy_url;
  const some = Object.keys(ways).length > 0;
  const text = (word: PlayWord, kind = "") => html`<p class="${kind}" dir="auto">${say(word)}</p>`;
  const wrong = (screen: string) => html`<p class="wrong" id="${screen}-wrong" role="alert" dir="auto"></p>`;
  const lost = () => text(contact ? "lost_game" : "lost_game_write", "quiet");
  const fromGame = () => (typed ? html`${button("typed", "with_code", "plain")}${text("with_code_why", "quiet")}` : text("delete_inside", "quiet"));
  const button = (does: string, word: PlayWord, kind = "") => html`<button type="button" class="${kind}" data-do="${does}">${does === "google" ? GOOGLE_G : ""}<span dir="auto">${say(word)}</span></button>`;
  const send = (word: PlayWord, kind = "main") => html`<button class="${kind}"><span dir="auto">${say(word)}</span></button>`;
  const head = (screen: string, word: PlayWord) => html`<h1 id="${screen}-title" tabindex="-1" dir="auto">${say(word)}</h1>`;
  const field = (screen: string, id: string, word: PlayWord, more: unknown) => html`<label for="${id}" dir="auto">${say(word)}</label><input id="${id}" name="${id}" aria-describedby="${screen}-wrong" ${more} spellcheck="false" required>${wrong(screen)}`;
  const LETTERS = html`type="text" dir="ltr" autocapitalize="characters" autocorrect="off" enterkeyhint="go" maxlength="40"`;
  const about = { key: game?.key, test: game?.test, gone, ways, said: Object.fromEntries((Object.keys(PLAY_SAID) as (keyof typeof PLAY_SAID)[]).map((word) => [word, say(word)])) };
  return html`<!doctype html>
<html${Object.keys(own).length ? "" : html` lang="en"`}${TURNS.test(own.title ?? "") ? html` dir="rtl"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${say(closed ? "closed_title" : gone ? "delete_title" : "title")}</title>
<link rel="stylesheet" href="/play.css">
<link rel="stylesheet" id="theme" href="/embed/theme.css?${theme.toString()}">
<script type="module" src="/play.js"></script>
</head>
<body>
${game ? html`<header>${game.logo ? logoArt(game.logo) : ""}<b dir="auto">${game.name}</b>${game.test ? html`<span class="test">TEST</span>` : ""}</header>` : ""}
<main id="play"${closed ? "" : html` data-play="${JSON.stringify(about)}"`}>
${
      closed
        ? html`<section>${head("closed", "closed_title")}${text(closed)}${game && !gone && closed !== "too_many" ? html`<a class="button" href="/play/${game.key}/delete"><span dir="auto">${say("account_delete")}</span></a>` : ""}</section>`
        : html`<noscript><p class="note" dir="auto">${say("no_script")}</p></noscript>
<section id="wait" hidden><h1 id="wait-title" tabindex="-1" role="status" dir="auto">${say("wait")}</h1><div class="bar"></div></section>
${
        game
          ? html`<section id="first" hidden>${head("first", gone ? "delete_title" : "title")}${gone ? text("delete_prove") : ""}${
            game?.test
              ? html`${text("test_note")}<form data-do="made" novalidate>${field("first", "made", "test_label", html`type="text" autocomplete="off" autocapitalize="none" enterkeyhint="go" maxlength="32"`)}${send("next")}</form>`
              : some
                ? html`<div class="ways">${Object.keys(ways).map((way) => button(way, `with_${way}` as PlayWord))}</div>${wrong("first")}${fromGame()}`
                : !typed
                  ? html`${text("delete_inside")}${lost()}`
                  : html`${text("inside")}<form data-do="enter-only" novalidate>${field("first", "only", "typed_label", html`${LETTERS} autocomplete="off"`)}${send("next")}</form>${lost()}`
          }${game?.test ? fromGame() : ""}</section>
<section id="email" hidden>${head("email", "email_title")}<form data-do="send" novalidate>${field("email", "address", "email_label", html`type="email" dir="ltr" inputmode="email" autocomplete="email" autocapitalize="none" enterkeyhint="send" maxlength="254"`)}${text("email_why", "quiet")}${send("email_send")}<div id="parts" hidden><p role="status" dir="auto">${say("code_making")}</p><progress id="part" max="8" value="0" aria-label="${say("code_making")}"></progress></div></form>${button("first", "back", "plain")}</section>
<section id="mailed" hidden>${head("mailed", "code_title")}<p id="sent" role="status" dir="auto">${say(gone ? "code_sent_delete" : "code_sent")}</p><form data-do="enter" novalidate>${field("mailed", "code", "code_label", html`${LETTERS} autocomplete="one-time-code"`)}${send("next")}</form><div class="row"><button type="button" class="plain" id="again" data-do="again"><span id="again-word" dir="auto">${say("code_again")}</span></button>${button("email", "code_other", "plain")}</div>${text("code_most", "quiet")}</section>
<section id="typed" hidden>${head("typed", "typed_title")}${text("typed_how")}<form data-do="enter-typed" novalidate>${field("typed", "typed-code", "typed_label", html`${LETTERS} autocomplete="off"`)}${send("next")}</form>${button("first", "back", "plain")}</section>
<section id="name" hidden>${head("name", "name_title")}<form data-do="save" novalidate>${field("name", "nickname", "name_label", html`type="text" autocomplete="off" autocapitalize="none" enterkeyhint="done" maxlength="64" dir="auto"`)}<div id="free" hidden>${text("name_free")}<div class="row" id="free-names"></div></div>${text("name_hint", "quiet")}<div class="pair">${send("name_save")}${button("skip", "name_skip")}</div></form></section>
<section id="done" hidden>${head("done", "done_title")}<a class="button main" id="go" data-do="go"><span id="go-word" dir="auto"></span></a>${text("done_how", "quiet")}${wrong("done")}${button("account", "account_open", "plain")}</section>
<section id="show" hidden>${head("show", "show_title")}${text("show_how")}<output id="shown" dir="ltr"></output>${text("show_warning", "note")}<p id="until" class="quiet" dir="auto"></p>${wrong("show")}${button("account", "account_open")}</section>
<section id="account" hidden>${head("account", "account_title")}<div class="facts"><p id="called" dir="auto"></p><p id="signs" dir="auto" hidden>${say("account_ways")} <b id="sign-names"></b></p></div>${wrong("account")}<div class="ways">${button("code", "account_code")}<button type="button" id="rename" data-do="rename" hidden><span dir="auto">${say("account_change")}</span></button>${button("leave", "account_delete")}</div>${text("account_close", "quiet")}</section>
<section id="sure" hidden>${head("sure", "delete_title")}${text("delete_what")}${text("delete_only")}${game.settings.buys ? text("delete_bought", "quiet") : ""}${text("delete_backups", "quiet")}${wrong("sure")}<div class="pair">${button("delete", "delete_sure")}${button("keep", "delete_keep")}</div></section>
<section id="deleted" hidden>${head("deleted", "deleted_title")}${text("deleted_what")}<div id="apple-too" hidden>${text("deleted_apple")}<a class="button" href="https://account.apple.com" target="_blank" rel="noopener noreferrer"><span dir="auto">${say("deleted_apple_link")}</span></a></div></section>`
          : ""
      }
<section id="failed" hidden>${head("failed", "failed_title")}${wrong("failed")}<button type="button" class="main" id="retry" data-do="start"><span dir="auto">${say("start_again")}</span></button><button type="button" id="to-account" data-do="account" hidden><span dir="auto">${say("account_open")}</span></button></section>`
    }
</main>
<footer>${notice ? html`<a href="${notice}" target="_blank" rel="noopener noreferrer"><span dir="auto">${say("privacy")}</span></a>` : ""}${
      contact ? html`<a href="${contact.startsWith("https://") ? contact : `mailto:${contact}`}" target="_blank" rel="noopener noreferrer"><span dir="auto">${contact.startsWith("https://") ? say("contact") : html`${say("contact")}: <bdi>${contact}</bdi>`}</span></a>` : ""
    }${named ? html`<a class="ours" href="${WEBSITE}" target="_blank" rel="noopener noreferrer">Made with ScoreRoost</a>` : ""}</footer>
</body>
</html>`;
}

/** What the preview in the settings sends: the form as it is now, saved or not, and which screen to show. */
export const previewed = z.strictObject({ contact: signInSettings.shape.contact, page: signInSettings.shape.page.unwrap().unwrap(), screen: z.enum(["first", "email", "name"]) });
/**
 * The same page for its developer, with the settings of the form. It is a picture: the settings show it in a frame that runs no script, so one screen is open and nothing in it works.
 * It shows every way that was picked, also one that still misses something. The page itself stays closed to frames.
 */
export async function previewOf(env: Env, app: App, developer: string, privacy_url: string | null, { contact, page: set, screen }: z.output<typeof previewed>) {
  const [{ logo }, named] = await Promise.all([faceOf(env, app), showsNameNow(env.DB)]);
  const settings = { privacy_url, contact: contact ?? undefined, page: set } as Settings;
  const ways: Ways = Object.fromEntries((set.ways ?? []).map((way) => [way, true]));
  const game: Game = { key: "", name: app.name, developer, test: app.test_of !== null, logo: set.look?.logo === false ? null : logo, settings };
  // Whatever a person wrote is escaped, so none of it can look like these tags.
  return String(await draw({ game, ways, named }))
    .replace(/<script.*?<\/script>|<noscript>.*?<\/noscript>/gs, "")
    .replace(`<section id="${screen}" hidden>`, `<section id="${screen}">`);
}

// Before the route of a key. It knows no game, so the script fetches the page of the one that the browser kept.
play.get("/back", async (c) => page(c, { named: await showsNameNow(c.env.DB) }));

/** What the page says for a reason, and the ways that show. */
const CLOSED: Partial<Record<Reason, "closed" | "over" | "rest">> = { service_ended: "over", over_budget: "rest" };

/** `gone`: the page that deletes. It opens whatever became of the app, the page and the switch of the emails, because to leave is a right. */
const pageOf = (gone: boolean) => async (c: Context<{ Bindings: Env }, "/:key">) => {
  const key = c.req.param("key");
  // LICENSE is a query of its own, so both fit one value.
  const found = await appOfPublicKey(c.env.DB, key, `json_array(workspace.name, ${LICENSE})`);
  if (!found) return page(c, { closed: "nothing_open", status: statusOf("bad_public_key"), named: await showsNameNow(c.env.DB) });
  const { app, intake, last_day, more } = found;
  const [developer, license] = JSON.parse(more!) as [string, string | null];
  const named = await showsName(license);
  const read = await cachedRead(c.req.raw, app, "view", { board: PLAY });
  if (!read.ok) return page(c, { closed: "too_many", status: statusOf("slow_down"), named });
  const settings = await read.json<Settings>();
  const { page: set, email } = settings;
  const { logo } = await faceOf(c.env, app);
  const game: Game = { key, name: app.name, developer, test: app.test_of !== null, logo: set?.look?.logo === false ? null : logo, settings };
  const no = isOver(last_day) ? "service_ended" : shut(app) || (intake === "off" && "closed_for_now") || spent(app);
  const why = !gone && (no || (!set && "page_off"));
  if (why) return page(c, { game, closed: why === "page_off" ? why : (CLOSED[why] ?? "closed"), status: statusOf(why), named });
  if (game.test) return page(c, { game, gone, typed: !no, named });
  const mails = (gone || (email && set!.ways!.includes("email"))) && (await playerMailOf(c.env, app.workspace)) === "ready";
  const has = set ?? settings.delete_with ?? {};
  const ids = has.google || has.apple ? await signInIdsOf(c.env.DB, app.workspace) : { google: [], apple: [] };
  const ways: Ways = {};
  // In the order that the developer chose. For a deletion also every other way that has its id: somebody may have signed in with it before.
  for (const way of new Set([...(set?.ways ?? []), ...(gone ? (["apple", "email", "google"] as const) : [])])) {
    if (way === "email") mails && (ways.email = true);
    else if (has[way] && ids[way].includes(has[way]!)) ways[way] = has[way]!;
  }
  return page(c, { game, ways, gone, typed: !no, named });
};
play.get("/:key/delete", (c) => pageOf(true)(c as never));
play.get("/:key", (c) => pageOf(false)(c as never));
