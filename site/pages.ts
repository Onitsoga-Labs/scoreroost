import { APP, EXAMPLE_NOW } from "../worker/reference";

/*
 * What the build does with the HTML of a docs page after React wrote it: parts that the rail can name, code in colours, and curl beside JavaScript.
 * It reads what React writes, and no other HTML. No word of a page changes here.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'" };
/** The characters that React escapes, back as they were. */
export const decode = (html: string) => html.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name: string) => ENTITIES[name]!);
const safe = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
/** The words of a piece of HTML, on one line. */
export const plain = (html: string) => decode(html.replace(/<\/?(?:a|b|code)\b[^>]*>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/* ---- Code ---- */

const TOKEN = /((?<=^|\s)\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|`[^`]*`)(\s*:)?|\b(await|async|const|return|import|from|export|default|function|for|of|if|new|throw|try|catch)\b|\b(true|false|null|\d+(?:\.\d+)?)\b/gm;
/** Colours for JSON, JavaScript and a terminal. Only JavaScript has words of a language, because the others hold sentences too. */
export function paint(code: string) {
  const script = /\b(await|const|function) /.test(code);
  let done = "";
  let at = 0;
  for (const found of code.matchAll(TOKEN)) {
    const [all, note, text, colon, word, value] = found;
    if (word && !script) continue;
    const mark = (kind: string, words: string) => `<span class="${kind}">${safe(words)}</span>`;
    done += safe(code.slice(at, found.index));
    done += note ? mark("c", note) : text ? `${mark(colon ? "k" : "s", text)}${colon ?? ""}` : word ? mark("w", word) : mark("n", value!);
    at = found.index + all.length;
  }
  return done + safe(code.slice(at));
}

/** JSON with short objects on one line, as a person would write it. */
export function pretty(value: unknown, indent = ""): string {
  if (!value || typeof value !== "object") return JSON.stringify(value);
  const inner = `${indent}  `;
  const list = Array.isArray(value);
  const parts = list ? value.map((item) => pretty(item, inner)) : Object.entries(value).map(([name, item]) => `${JSON.stringify(name)}: ${pretty(item, inner)}`);
  const [open, close] = list ? ["[", "]"] : ["{", "}"];
  if (!parts.length) return open + close;
  const line = list ? `[${parts.join(", ")}]` : `{ ${parts.join(", ")} }`;
  return indent.length + line.length <= 72 && !line.includes("\n") ? line : `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${indent}${close}`;
}

export type Request = { method: string; url: string; headers: string[]; body?: unknown; file?: string };
/** What the shell puts in place of a time and a day of an example. A result older than 7 days is refused, so a fixed one would stop working. */
export const TIME_OF_NOW = "$(date -u +%Y-%m-%dT%H:%M:%SZ)";
const DAY_OF_NOW = "$(date -u +%Y-%m-%d)";
const TODAY = EXAMPLE_NOW.slice(0, 10);
/** A request for a terminal. What happened on the day of the examples happens today: an event would be refused, and a deletion would miss who played since. */
export function terminal({ method, url, headers, body, file }: Request) {
  const how = method === "GET" || (method === "POST" && body) ? "" : `-X ${method} `;
  const address = url.replace(/(?<=[?&]occurred_at=)[^&]+/, TIME_OF_NOW);
  const text = body && pretty(body).replace(new RegExp(`(?<="(?:occurred_at|period)": ")${TODAY}(T[^"]*)?`, "g"), (_, time) => `'"${time ? TIME_OF_NOW : DAY_OF_NOW}"'`);
  return [`curl ${how}"${address}"`, ...headers.map((header) => `-H "${header}"`), ...(text ? [`-d '${text}'`] : []), ...(file ? [`--data-binary @${file}`] : [])].join(" \\\n  ");
}

const NOW = new Date(EXAMPLE_NOW);
/** What a sample takes from the game, with the made-up player of the reference. */
const GAME = {
  process: { env: { SCOREROOST_KEY: "$SCOREROOST_KEY" } },
  Date: class extends Date {
    constructor() {
      super(NOW);
    }
  },
  user: { id: "u_1001", utcOffset: 60, nickname: "Nightjar" },
  guest: { id: "guest_77" },
  result: { id: "run-5532", player: "u_1001", finishedAt: NOW, score: 1500 },
  waiting: [{ id: "run-5532", player: "u_1001", finishedAt: NOW, score: 1500 }],
  attempt: { id: "level-7-try-3" },
  order: { id: "order-81" },
  match: { id: "match-204" },
  session: { player: "u_1001" },
  typed: "K7QM2XHD",
  run: "RUN_CODE",
};
/**
 * The one call that a JavaScript sample makes, for a terminal. The sample itself runs, up to its call, so the two cannot differ.
 * Null when it makes several calls, or takes something that only a program has: then a terminal is no place for it.
 */
export function curlOf(code: string) {
  if (code.split("fetch(").length !== 2 || /^(for|if) /m.test(code)) return null;
  let sent: Request | null = null;
  const fetch = (url: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    sent = { method, url, headers: Object.entries(headers).map(([name, value]) => `${name}: ${value}`), body: body && JSON.parse(body.replaceAll(".000Z", "Z")) };
    return new Promise(() => {}); // The sample waits here for ever.
  };
  // It runs only samples of our own guide, when the site is built. A name that GAME does not have ends it.
  new Function("fetch", ...Object.keys(GAME), `return (async () => {\n${code}\n})()`)(fetch, ...Object.values(GAME)).catch(() => {});
  return sent && (sent as Request).url.startsWith(`${APP}/v1/`) ? terminal({ ...(sent as Request), url: (sent as Request).url.replaceAll("%3A", ":").replace(".000Z", "Z") }) : null;
}

/* ---- Parts ---- */

/** The elements on the top level of a piece of HTML. */
function tops(html: string) {
  const all: string[] = [];
  let depth = 0;
  let start = 0;
  for (const { 0: tag, 1: end, 2: rest, index } of html.matchAll(/<(\/?)[a-z0-9]+([^>]*)>/g)) {
    if (!end) depth += rest!.endsWith("/") ? 0 : 1;
    else if (--depth === 0) {
      all.push(html.slice(start, index + tag.length));
      start = index + tag.length;
    }
  }
  return all;
}

export const slug = (title: string) => title.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export type Part = { id: string; title: string; html: string };
/** What stands before the first `h2`, and then one part for each `h2`. A heading without an id gets one from its words, so that a link can go there. */
export function partsOf(body: string) {
  const ids = new Set([...body.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id));
  const parts: Part[] = [];
  let mast = "";
  for (const top of tops(body)) {
    // Some pages wrap a heading and its text in an element of their own, and others do not.
    const [, inside = top] = /^<(?:section|div)[^>]*>(<h2[\s\S]*)<\/(?:section|div)>$/.exec(top) ?? [];
    const heading = /^<h2(?: id="([^"]+)")?>(.*?)<\/h2>/.exec(inside);
    if (!heading) {
      if (parts.length) parts.at(-1)!.html += top;
      else mast += top;
      continue;
    }
    const title = plain(heading[2]!);
    let id = heading[1] ?? slug(title);
    while (!heading[1] && ids.has(id)) id += "-2";
    ids.add(id);
    parts.push({ id, title, html: `<h2 id="${id}"><a href="#${id}">${heading[2]}</a></h2>${inside.slice(heading[0].length)}` });
  }
  return { mast, parts };
}

const PRE = /(<pre[^>]*><code>)([\s\S]*?)(<\/code><\/pre>)/g;
/** The article of a page. `tools` goes under its heading and first sentence, and `first` before its first part. */
export function articleOf(body: string, tools = "", first = "") {
  const { mast, parts } = partsOf(body);
  const html = `<div class="part mast">${mast.replace(/<\/h1>(<p>.*?<\/p>)?/s, (top) => top + tools)}</div>${first}${parts.map(({ id, html }) => `<section class="part" aria-labelledby="${id}">${html}</section>`).join("")}`;
  return html.replace(PRE, (_, open: string, code: string, close: string) => `${open}${paint(decode(code))}${close}`);
}
