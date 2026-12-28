/**
 * The website: the home page and the docs for everybody. It is a Worker of its own (site/wrangler.jsonc).
 * Our name on a frame, a card or a board page leads there, also in somebody's own copy: `/` of a copy is a sign-in page.
 * Every copy keeps the address that it was made with, so this one never changes once the code is public. site/wrangler.jsonc and public/_headers have it too, and tests hold them together.
 */
export const WEBSITE = "https://scoreroost.com";
/** The public repo of our code, such as https://github.com/<owner>/<repo>. Empty as long as there is none. Then the deploy button opens /deploy, which says that the code is not public yet. */
export const REPO: string = "https://github.com/Onitsoga-Labs/scoreroost";
/** The public board of our work, on KanbanMCP. Everybody can read it, so nothing private goes on it. `/p/` is the page and refuses a frame, `/embed/` is the same board for one. */
const ON_BOARD = "A8-I1A1kWK_Lq7ZMLRwKyU97NfY0qIRMiwVB3XUnXjk?layout=rows&empty=hide";
export const BOARD = { host: "https://kanbanmcp.com", page: `https://kanbanmcp.com/p/${ON_BOARD}`, frame: `https://kanbanmcp.com/embed/${ON_BOARD}` } as const;
/** Cloudflare's page that makes a copy of that repo and deploys it. The repo has to be public. */
export const BUTTON = REPO && `https://deploy.workers.cloudflare.com/?url=${REPO}`;
/** Pirsch counts the visits of the website, with their script (site/visit.ts). `code` names our site there. Every visitor can read it in the page, so it is no secret. */
export const PIRSCH = { code: "xkwQzs96tm7P4jBXowLo9ggOJUFAv9d8", host: "https://api.pirsch.io" } as const;
/** The form for a license on the website: where it goes, and how long each text may be. */
export const ASK = { at: "/license/ask", longest: { email: 254, company: 120, about: 2000 } } as const;
/** The form of /showcase, for somebody who uses ScoreRoost and wants to stand there. */
export const SHOWCASE = { at: "/showcase/ask", longest: { email: 254, game: 120, link: 300, about: 1000 } } as const;
/** The page /contact and its form. `kinds` is all that a message can be about, and its words are the subject of the mail. */
export const MESSAGE = {
  page: "/contact",
  at: "/contact/ask",
  longest: { kind: 10, email: 254, about: 2000 },
  kinds: { question: "A question", privacy: "My data and privacy", security: "A security problem", other: "Something else" } as Record<string, string>,
} as const;
/**
 * Cloudflare Turnstile, the check for bots of every form on the website. `key` is the public half of the widget.
 * It works on our own addresses only. So sign-in and the forms inside a copy keep our own puzzle (worker/puzzle.ts), and the secret half is a secret of the website's Worker.
 * `test` is Cloudflare's key for tests, which lets everybody pass. A page uses it on a developer's own machine.
 */
export const CHECK = { key: "0x4AAAAAAGBXbEw3dYMKKIsu", test: "1x00000000000000000000AA", host: "https://challenges.cloudflare.com" } as const;
/** Whether the website runs on a developer's own machine. No address on the internet has one of these names. */
export const onThisMachine = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1";
/**
 * Our mailing list. Closed until we can send letters: then the website has no form, and a copy made from this code asks nobody.
 * `join` and `check` answer a page at any address, and a copy keeps calling them for years. So they never move and never change their meaning: something new gets /list/v2/.
 * After the press, a page opens `check` in a frame, with its own origin after the `#`. The frame runs Turnstile and posts to that origin only: `{ list: "here" }` at once,
 * then `{ token }`, or `{ list }` with "closed", "robot" (it can't tell that this is a person) or "blocked" (Cloudflare's script did not load).
 * The page then sends a form, URL encoded: `email`, `game`, `link`, `updates`, `news` and `license` with "yes" for each tick, `from` ("copy" or "website"), `token`, and the empty `topic`.
 * The answer is `{ list }` with one of the words of `ListSaid`. A token works once, for 5 minutes, and for the list only.
 */
export const LIST = { open: false as boolean, at: "/list", join: "/list/v1/join", check: "/list/v1/check", longest: { email: 254, game: 120, link: 300 } };
export type ListSaid = "sent" | "check" | "robot" | "throwaway" | "full" | "closed";
