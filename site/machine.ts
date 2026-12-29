import { z } from "zod";
import { REASONS, type Reason, statusOf } from "../worker/reasons";
import { ALL_CALLS, APP, type Call, MCP, ON_WEBSITE, ORIGINAL, SITE, alwaysOf, keyOfCall } from "../worker/reference";
import { BUTTON } from "../worker/website";
import type { Page } from "./layout";
import { decode } from "./pages";
import { BY, fieldsOf, groups, itemsOf, jsonOf, linesOf, needsToken } from "./reference";

/* What programs read: llms.txt, the Markdown copies of the docs, openapi.json, the sitemap and the rules for crawlers. */

type Listed = Pick<Page, "path" | "nav" | "description">;
/** `about` are the pages of the website that say what it is. The docs of a copy have none. */
export const llms = (pages: Listed[], about: Listed[] = []) => `# ScoreRoost

> A self-hosted backend for games and apps: leaderboards, multiplayer matches for 2 to 16 players with matchmaking and ratings, tournaments, achievements, quests, streaks, in-game currencies, XP, items, teams, weekly leagues and messages to players, with an MCP server for coding agents. It runs in your own Cloudflare account. You call it over plain HTTPS, with no package to install.

## Start here

${ON_WEBSITE ? `Every developer runs their own copy. ${BUTTON ? "" : "The code is not public yet, so nobody can deploy one today. "}Read ${SITE}/docs/your-own-copy.md first. In every sample, replace ${APP} with the address of that copy.\n\n` : ""}First question: does your game have a server, or one cloud function?

- With a server, in any language, you can use everything. Read ${SITE}/docs.md, then ${SITE}/docs/results.md. For coins, XP and a shop, read ${SITE}/docs/points.md. For the rest, read ${SITE}/docs/streaks.md, ${SITE}/docs/goals.md, ${SITE}/docs/leagues.md, ${SITE}/docs/teams.md, ${SITE}/docs/items.md and ${SITE}/docs/tournaments.md.
- Without a server, the game can send scores to boards that you allow it on, and those scores can be faked. It can also send you messages from players, and keep game saves and friends, show friends who is online, and let players share levels they built (${SITE}/docs/creations.md), if you turn those on. The same goes for an inbox, live matches, invites to play and crash reports. Players can choose a public name in the game: ${SITE}/docs/names.md. It can also send the actions of streaks and achievements that you allow it on, and those give no rewards. Points, rules, leagues and tournaments need a server or one small cloud function. Read ${SITE}/docs/no-server.md first.
- Complete code for a game without a server: ${SITE}/docs/web-game.md, ${SITE}/docs/unity.md and ${SITE}/docs/godot.md.
- Google, Apple, Game Center, Play Games or Steam sign-in inside a game: ${SITE}/docs/sign-in.md, after no-server.md.
- Online matches in rooms, live or over days, with matchmaking, ratings and a whole browser game: ${SITE}/docs/rooms.md. A tutorial that starts from nothing: ${SITE}/docs/multiplayer-web-game.md. For word games, card games and others with secrets, the game's own server can judge each move, and players can play against a team that somebody left behind: ${SITE}/docs/match-rules.md. For a match that one function of the developer's code runs from start to end: ${SITE}/docs/module-rooms.md. Nobody has tried rooms on a real phone or on Cloudflare's real network yet.
- A finished sign-in page for the players of a game, and a page where they delete their account: ${SITE}/docs/player-accounts.md.
- Items that players own, buy and wear, bundles and gift codes: ${SITE}/docs/items.md.
- Purchases at Apple and Google, checked on the server and given once: ${SITE}/docs/purchases.md. Nobody has tried it with a real purchase yet.
- An inbox in the game, with news, messages to players and gifts: ${SITE}/docs/messages.md.
- Push on phones, Macs and in browsers, after the player says yes: ${SITE}/docs/push.md. No real push has been sent with it yet.
- Tournaments with brackets, Swiss rounds or a score contest, entry fees in the game's own coins, and prizes: ${SITE}/docs/tournaments.md.
- Invites to play, invite links with a count of new players, boards inside a city or a school, and player cards: ${SITE}/docs/social.md.
- Crash reports, A/B tests on live config, and a check for old versions of the game: ${SITE}/docs/health.md.
- A leaderboard on a website: ${SITE}/docs/embed.md for an iframe, ${SITE}/docs/reading.md for your own layout.

Before you write code:

- Secret key \`sr_sk_...\`: on your server or in your terminal, never in a game. Send it as \`Authorization: Bearer sr_sk_...\` to ${APP}/v1.
- Public key \`sr_pk_...\`: safe to ship in the game. Its base URL is ${APP}/v1/public/PUBLIC_KEY.
- For calls from a browser, add the website to the public key, and localhost with its port too. Otherwise the call gets \`origin_not_allowed\`. You can add it in your copy under “Keys and webhooks”, or over MCP, but not through the API.
- Send each event with an \`Idempotency-Key\`. If no response arrives, send the same request again. It still counts once.
- Some features need a yes from players, or a line in your privacy notice. Read ${SITE}/docs/privacy.md before you turn one on or count opens.
- Try everything in a test app: ${SITE}/docs/test-app.md.
- Error codes: ${SITE}/docs/errors.md.
- MCP server for coding agents: every copy has its own, at ${MCP}. The docs of that copy explain how to connect a client: ${APP}/docs/mcp.md

## Docs

${pages.map(({ path, nav, description }) => `- [${nav}](${SITE}${path}.md): ${description}`).join("\n")}

## Calls

Each link is a Markdown file with every field, an example and the errors. All calls in one long file: ${SITE}/docs/reference.md.

${groups.map(({ path, title, calls }) => `- [${title}](${SITE}${path}.md)\n${calls.map(({ method, path, title, by }) => `  - \`${method} ${path}\`: ${title} (${by.map((kind) => BY[kind]).join(", ")})`).join("\n")}`).join("\n")}

${about.length ? `## About ScoreRoost\n\n${about.map(({ path, nav, description }) => `- [${nav}](${SITE}${path}): ${description}`).join("\n")}\n\n` : ""}## Optional

- [OpenAPI description](${SITE}/openapi.json)
`;

/* The Markdown copy of a docs page is made from its HTML, so that the two cannot differ. It reads what React writes, and no other HTML. */

type Element = { tag: string; attributes: string; children: (Element | string)[] };
type Node = Element["children"][number];

function tree(html: string) {
  const open: Element[] = [{ tag: "", attributes: "", children: [] }];
  for (const [, end, tag, attributes, text] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    const inside = open.at(-1)!;
    if (text) inside.children.push(decode(text));
    else if (end) open.pop();
    else {
      const element = { tag: tag!, attributes: attributes!, children: [] };
      inside.children.push(element);
      if (!attributes!.endsWith("/")) open.push(element);
    }
  }
  return open[0]!;
}

const raw = (node: Node): string => (typeof node === "string" ? node : node.children.map(raw).join(""));
const attribute = (node: Element, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(node.attributes)?.[1];
const elements = (node: Node) => (node as Element).children as Element[];

/** The HTML names no language, so the caption and the first characters tell it. A test holds them against the fences of the guide. */
function language(caption: string, code: string) {
  if (caption === "Your privacy notice") return "text"; // Its text can start with a square bracket.
  if (caption.endsWith("in SQL")) return "sql";
  if (caption.endsWith(".yml")) return "yaml";
  if (caption.endsWith(".mjs")) return "js";
  if (/^\[\w/.test(code)) return "toml";
  if (/^\{.*\}\n\{/.test(code)) return "jsonl";
  if (/^[[{]/.test(code)) return "json";
  if (code.startsWith("<")) return "html";
  if (/^(#!\/bin\/sh|(curl|claude|codex|gemini|read|node) )/.test(code)) return "sh";
  if (/Swift$/.test(caption)) return "swift";
  if (caption.endsWith("Kotlin")) return "kotlin";
  if (caption.endsWith("in C++")) return "cpp";
  if (/^(Steam|The puzzle|The signature), in C#$|^Unity, (\w+\.cs|in C#, with)/.test(caption)) return "csharp";
  if (caption.endsWith(".gd") || /^The (puzzle|signature), in GDScript$/.test(caption)) return "gdscript";
  return /^Your (server|web page|Worker|test script|game)/.test(caption) ? "js" : "text";
}

/** `at` is the path of the page, for a link to a place on it. */
function inline(node: Node, at: string): string {
  if (typeof node === "string") return node.replace(/\s+/g, " ");
  const inside = () => node.children.map((child) => inline(child, at)).join("");
  switch (node.tag) {
    case "code":
      return raw(node).includes("`") ? `\`\` ${raw(node)} \`\`` : `\`${raw(node)}\``;
    case "a": {
      const href = attribute(node, "href")!;
      const to = href.startsWith("#") ? `${at}${href}` : href;
      // A call is in the file of its group, under its title. Only the page of HTML has its id.
      const [, id] = /^\/docs\/reference#(.+)$/.exec(to) ?? [];
      for (const { path, calls } of groups) for (const call of calls) if (call.id === id) return `[${inside()}](${SITE}${path}.md#${call.title.toLowerCase().replace(/[^\w -]/g, "").replaceAll(" ", "-")})`;
      return `[${inside()}](${to.startsWith("/") ? `${SITE}${to}` : to})`;
    }
    case "b":
      return `**${inside()}**`;
    case "span":
      return inside();
    case "img": // A picture is its words.
      return attribute(node, "alt")!;
    default:
      // A new kind of element gets its line here, and nothing is left out without a word.
      throw new Error(`There is no Markdown for <${node.tag}>.`);
  }
}

const IN_A_LINE = ["a", "b", "code", "span"];
function blocks(node: Element, at: string) {
  const parts: string[] = [];
  let line = "";
  for (const child of [...node.children, null]) {
    if (child !== null && (typeof child === "string" || IN_A_LINE.includes(child.tag))) line += inline(child, at);
    else {
      parts.push(line.trim(), child ? block(child, at) : "");
      line = "";
    }
  }
  return parts.filter(Boolean).join("\n\n");
}

/** One item of a list. What follows its first line is indented, so that it stays inside. */
const item = (mark: string, text: string) => `${mark} ${text.replace(/\n(?!\n)/g, `\n${" ".repeat(mark.length + 1)}`)}`;

function block(node: Element, at: string): string {
  const words = () => node.children.map((child) => inline(child, at)).join("").trim();
  switch (node.tag) {
    case "h1":
    case "h2":
    case "h3":
    case "h4":
      return `${"#".repeat(Number(node.tag[1]))} ${words()}`;
    case "p":
      // An answer to the form of the license page shows only after somebody sent it.
      if (attribute(node, "class")?.startsWith("answer")) return "";
      return attribute(node, "class") === "says" ? `> ${words()}` : words();
    case "form":
      return `The form is on [the page itself](${SITE}${at}#buy).`;
    case "ul":
    case "ol":
      return elements(node).map((li, i) => item(node.tag === "ol" ? `${i + 1}.` : "-", blocks(li, at))).join("\n");
    // Names and what each means (.fields).
    case "dl":
      return elements(node)
        .map((pair) => {
          // A term is its names, and then in a span what kind it is.
          const [term, meaning] = elements(pair);
          const about = term!.children.find((child) => typeof child !== "string" && child.tag === "span");
          const name = term!.children.filter((child) => child !== about).map((child) => inline(child, at)).join("");
          return item("-", `${name}${about ? ` (${inline(about, at)})` : ""}: ${blocks(meaning!, at)}`);
        })
        .join("\n");
    // A head and a body (site/own-copy.tsx). No cell holds a "|".
    case "table": {
      const [head, ...rows] = elements(node).flatMap(elements).map((row) => `| ${elements(row).map((cell) => cell.children.map((child) => inline(child, at)).join("").trim()).join(" | ")} |`);
      return [head, head!.replace(/[^|]+/g, " --- "), ...rows].join("\n");
    }
    case "figure": {
      const [caption, pre] = elements(node).map(raw);
      const fence = "`".repeat(Math.max(3, ...[...pre!.matchAll(/`+/g)].map(([run]) => run.length + 1)));
      return `${caption}:\n\n${fence}${language(caption!, pre!)}\n${pre}\n${fence}`;
    }
    case "div":
    case "section":
    case "nav":
      return blocks(node, at);
    default:
      return inline(node, at);
  }
}

export const markdown = (html: string, at: string) => `${blocks(tree(html), at)}\n`;

type Schema = z.core.JSONSchema.BaseSchema;
/** A schema with the words of the reference on each field. */
function described(call: Call, schema: z.ZodType) {
  const json = jsonOf(schema);
  const words = new Map(fieldsOf(call, json).map(({ name, about }) => [name, about]));
  const add = (object: Schema, before: string) => {
    for (const [name, field] of Object.entries((object.properties ?? {}) as Record<string, Schema>)) {
      field.description = words.get(`${before}${name}`);
      const items = itemsOf(field);
      if (items) add(items, `${before}${name}.`);
    }
  };
  add(json, "");
  return json;
}

const parameters = (call: Call) =>
  (["path", "header", "query"] as const).flatMap((where) => {
    const schema = { path: call.params, header: call.headers, query: call.query }[where];
    return schema
      ? fieldsOf(call, described(call, schema)).map(({ name, schema: { description: _, ...field }, required, about }) => ({ name, in: where, required: where === "path" || required, description: about, schema: field }))
      : [];
  });

function operation(call: Call) {
  const refusals = new Map<number, Reason[]>();
  for (const reason of [...alwaysOf(call), ...call.reasons]) refusals.set(statusOf(reason), [...(refusals.get(statusOf(reason)) ?? []), reason]);
  const key = call.by.includes("public") ? [] : [call.by.includes("copy") ? { copyKey: [] } : call.by.includes("guest") ? { playerSecret: [] } : { secretKey: [] }];
  return {
    operationId: call.id,
    summary: call.title,
    description: call.by.includes("secret") ? `${call.does} Needs ${keyOfCall(call)}.` : call.does,
    security: call.socket ? [] : needsToken(call) ? [{ playerToken: [] }, ...(call.by.includes("guest") ? [{ playerSecret: [] }] : [])] : call.by.includes("player") ? [{}, { playerToken: [] }] : key,
    parameters: parameters(call),
    ...(call.file && { requestBody: { required: true, content: { "text/javascript": { schema: { type: "string" }, example: call.file } } } }),
    ...(call.body && { requestBody: { required: true, content: { "application/json": { schema: described(call, call.body), example: call.example.body } } } }),
    responses: {
      ...(call.socket ? { 101: { description: `The WebSocket is open. The first message on it: ${JSON.stringify(call.example.answer)}` } } : call.example.answer === null ? { 204: { description: "Done. The response has no body." } } : { 200: { description: "Done.", content: call.lines ? { "application/x-ndjson": { example: `${linesOf(call)}\n` } } : { "application/json": { example: call.example.answer } } } }),
      ...Object.fromEntries(
        [...refusals].map(([status, reasons]) => [status, { description: reasons.map((reason) => `${reason}: ${REASONS[reason]}`).join("\n"), content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }]),
      ),
    },
  };
}

export function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const call of ALL_CALLS) (paths[call.path.replace(/:(\w+)/g, "{$1}")] ??= {})[call.method.toLowerCase()] = operation(call);
  return JSON.stringify(
    {
      openapi: "3.1.0",
      info: { title: "ScoreRoost API", version: "1", description: "Leaderboards, multiplayer matches, matchmaking, tournaments, streaks, points, achievements, quests, items, counters, rules, weekly leagues and messages to players, for games and apps. Each developer runs a copy in their own Cloudflare account." },
      servers: [{ url: APP, description: "The address of your own copy of ScoreRoost." }],
      paths,
      components: {
        securitySchemes: {
          secretKey: { type: "http", scheme: "bearer", description: "A secret key, sr_sk_... It stays on your server. It is full, for sending or for reading, and each call says which one it needs." },
          copyKey: { type: "http", scheme: "bearer", description: "An export key, sr_ck_... It fetches everything in a studio and opens nothing else." },
          playerToken: { type: "http", scheme: "bearer", description: "A player token, sr_pt_... Your server makes it for one player." },
          playerSecret: { type: "http", scheme: "bearer", description: "The secret of a guest that a game without a server made, or of a player who signed in, sr_ps_..." },
        },
        schemas: { Error: { type: "object", required: ["error", "message"], properties: { error: { type: "string" }, message: { type: "string" } } } },
      },
    },
    null,
    2,
  );
}

/** Only where the pages are the originals. The docs of our app are the same pages as those of the website, and a second list would contradict that. */
export const sitemap = (pages: Pick<Page, "path">[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map(({ path }) => `  <url><loc>${SITE}${path}</loc></url>`).join("\n")}\n</urlset>\n`;

/** The website is open to every crawler. The docs of a copy are the same pages, so they stay closed. */
export const robots = () => `User-agent: *\n${ON_WEBSITE ? "Allow" : "Disallow"}: /\n${SITE === ORIGINAL ? `Sitemap: ${SITE}/sitemap.xml\n` : ""}`;
