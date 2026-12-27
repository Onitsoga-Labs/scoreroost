/* What the pages and the docs say about sign-in inside a game. The form of the ids: worker/schemas.ts checks them, and the page says it before the form is sent. It stands apart, because schemas.ts would bring Zod into the browser. */

import { PLAY_WORDS, type PlayWord } from "./play-words";

export const MOST_SIGN_IN_IDS = 10; // Of each provider.
/** Exact, so that a secret or an address is refused. */
export const SIGN_IN_ID = {
  google: { form: /^\d{6,20}(-[a-z0-9]{10,64})?\.apps\.googleusercontent\.com$/, says: "A client id of Google ends with .apps.googleusercontent.com." },
  apple: { form: /^(?=.{3,155}$)(?!.*googleusercontent)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/, says: "An id of Apple looks like com.example.game." },
};

/** The client secret that Play Games needs. The form keeps out an address or an id that was pasted by mistake. */
export const PLAY_SECRET = { form: /^[\w-]{20,100}$/, says: "A client secret of Google has 20 letters or more, and no dots or spaces. Most start with GOCSPX-." };

/** The publisher key that Steam needs. Valve's page shows one with 32 places and states no rule. */
export const STEAM_KEY = { form: /^[0-9A-Fa-f]{32}$/, says: "A publisher key of Steam has 32 characters: digits and the letters A to F." };
export const MOST_STEAM_APP = 4294967295;

/* The sign-in page, and the codes by email. */

export const MOST_RETURNS = 10;
export const OWN_WORDS = 200; // Letters in one sentence of the developer's own.
/** What a developer may say in their own words in the mail with a code to sign in. The rest of it always stands there: worker/player-mail.ts. */
export const MAIL_SAYS = {
  subject: "Your code for {game}",
  hello: "This is your code to sign in to {game}.",
  end: "If you did not ask for it, there is nothing to do.",
};
export const MAIL_WORDS = Object.keys(MAIL_SAYS) as (keyof typeof MAIL_SAYS)[];
/** The same for the sign-in page: every sentence of it. */
export const PAGE_WORDS = Object.keys(PLAY_WORDS) as PlayWord[];

/**
 * Whether the page may send a player back to this address. It is compared letter by letter later, so only the one plain way to write it passes.
 * Allowed: https, `http://127.0.0.1/<path>` for a game on a computer, and an app's own scheme with a dot and a path, such as com.example.game:/signed-in.
 */
export function mayReturn(text: string) {
  if (!/^[\w.~:/?[\]@!$&'()*+,;=%-]+$/.test(text) || !URL.canParse(text)) return false; // So no fragment, no space and no letter beyond ASCII.
  const url = new URL(text);
  if (url.href !== text || url.username || url.password) return false;
  if (["code", "state"].some((ours) => [...url.searchParams.keys()].some((name) => name.toLowerCase() === ours))) return false; // The page adds these two.
  const host = url.hostname;
  if (host !== host.toLowerCase() || host.endsWith(".") || /(^|\.)xn--/.test(host)) return false;
  if (url.protocol === "https:") return host.includes(".");
  if (url.protocol === "http:") return url.host === "127.0.0.1"; // Without a port: the game takes any free one.
  return /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+:$/.test(url.protocol) && url.pathname.length > 1 && url.pathname.startsWith("/");
}

/** Whether a player may go back to this address: one of the list, letter by letter. Only the port of http://127.0.0.1 is free, because a game on a computer takes the one that it gets. */
export function mayGoBack(returns: string[] = [], back: string) {
  const [, port, path] = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})(\/.*)$/.exec(back) ?? [];
  return returns.includes(port !== undefined && Number(port) < 65536 ? `http://127.0.0.1${path}` : back);
}

/** How long the secret of a player who signed in works. Then they sign in again. */
export const SIGNED_IN_DAYS = 90;
