/**
 * Builds the public pages as plain HTML. React runs here and never in the reader's browser. There are two builds:
 *
 *   bun run site       the docs of the app, into public/, before `vite build`, which copies that folder as it is. `/` of an app is the app
 *   bun run website    the website, with the home page at `/` and the pages of site/market/, into dist/site/. It is a Worker of its own: site/wrangler.jsonc
 *
 * Each docs page also has a Markdown copy at its address with `.md`, and so has each group of calls of the reference.
 * The docs of an app show its own address. Those of the website show an example, because each developer runs a copy.
 * Everything that it writes is in .gitignore. A dead link, or a page without its title, description or one heading, fails the build.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import { STEPS } from "../site/demo";
import { guides } from "../site/guides";
import { howTo } from "../site/how-to";
import { HOME, Home } from "../site/home";
import type { Entry } from "../site/find";
import { FONT, Frame, type Groups, Missing, type Page } from "../site/layout";
import { llms, markdown, openapi, robots, sitemap } from "../site/machine";
import { fieldsOf, groups as callGroups, jsonOf, reference } from "../site/reference";
import { partsOf, plain } from "../site/pages";
import { doorOf, DOORS } from "../site/market/doors";
import { Shown } from "../site/market/frame";
import { SHOWS } from "../site/market/pages";
import { contact } from "../site/market/contact";
import { listPage } from "../site/list-page";
import { CONTACT, notice } from "../site/notice";
import { REASONS } from "../worker/reasons";
import { ALL_CALLS, FIELDS, APP, ON_WEBSITE, ORIGINAL, SITE } from "../worker/reference";
import { needLine } from "../worker/consent";
import { PLAYED } from "../site/streak";
import { setup } from "../worker/schemas";
import { BOARD, CHECK, LIST, PIRSCH, REPO, WEBSITE } from "../worker/website";

/** The menu. Each page stands in one group. */
const MENU: [title: string, paths: string[]][] = [
  ["Start", ["/docs", "/docs/your-own-copy", "/docs/cost", "/docs/mcp", "/docs/setup-file", "/docs/templates"]],
  ["Whole games", ["/docs/web-game", "/docs/unity", "/docs/godot"]],
  ["How to", ["/docs/claude-code-cursor", "/docs/streaks-time-zones", "/docs/firebase-supabase", "/docs/multiplayer-web-game"]],
  ["Boards", ["/docs/boards", "/docs/results", "/docs/no-server", "/docs/reading", "/docs/player-tokens", "/docs/embed"]],
  ["Progress", ["/docs/streaks", "/docs/points", "/docs/goals", "/docs/leagues", "/docs/rules", "/docs/items", "/docs/rooms", "/docs/match-rules", "/docs/module-rooms", "/docs/tournaments", "/docs/looks"]],
  ["Players", ["/docs/players", "/docs/guests", "/docs/names", "/docs/friends", "/docs/social", "/docs/online", "/docs/feedback", "/docs/messages", "/docs/push", "/docs/checks", "/docs/saves", "/docs/purchases", "/docs/creations", "/docs/sign-in", "/docs/player-accounts", "/docs/steam", "/docs/teams", "/docs/studio", "/docs/fair-play", "/docs/privacy"]],
  ["Test and run", ["/docs/test-app", "/docs/simulator", "/docs/webhooks", "/docs/stats", "/docs/health", "/docs/profile", "/docs/your-data"]],
  ["Look up", ["/docs/reference", "/docs/errors", "/docs/limits", "/docs/license"]],
];
const written = new Map([...guides, ...howTo, reference].map((page) => [page.path, page]));
const groups: Groups = MENU.map(([title, paths]) => [
  title,
  paths.map((path) => {
    const page = written.get(path);
    if (!page) throw new Error(`The menu has ${path}, and no such page is written.`);
    written.delete(path);
    return page;
  }),
]);
if (written.size) throw new Error(`Give ${[...written.keys()].join(" and ")} a place in MENU.`);

/** In the order of the menu. */
export const PAGES: Page[] = groups.flatMap(([, pages]) => pages);


/** For an address that has nothing: the assets of Cloudflare send this file with status 404 (wrangler.app.jsonc). */
const MISSING: Page = {
  path: "/404",
  nav: "Page not found",
  title: "Page not found | ScoreRoost",
  description: "There is no page at this address.",
  hidden: true,
  body: null,
};

/** The website besides its docs. The menu and the footer read DOORS, so both lists have the same pages. */
const START = { path: "/", nav: "Home page", ...HOME };
const wanted = DOORS.flatMap(([, doors]) => doors.map(({ path }) => path));
/** The privacy notice and the contact page are in no menu. Every footer links to both. */
const doors = wanted.map((path) => {
  const show = SHOWS.find((one) => one.path === path);
  if (!show) throw new Error(`The menu has ${path}, and no such page is written.`);
  return { ...show, nav: doorOf(path).nav };
});
if (doors.length !== SHOWS.length) throw new Error("A page of site/market/ has no place in DOORS.");
const shows = [...doors, { ...notice, nav: notice.nav! }, { ...contact, nav: contact.nav! }, { ...listPage, nav: listPage.nav! }];
const WEBSITE_PAGES = [START, ...shows];
/** What the sitemap and llms.txt name: a mailing list that is closed is in neither. */
const NAMED = WEBSITE_PAGES.filter(({ path }) => LIST.open || path !== LIST.at);

/** Where a page is written. The assets of Cloudflare serve `docs/boards.html` as `/docs/boards`. */
export const fileOf = (path: string) => (path === "/" ? "index.html" : `${path.slice(1)}.html`);

/** The logo as pictures, for browsers, phones and search engines that want no SVG. Made from public/mark.svg. A copy has none: a browser asks for /favicon.ico by itself, also on a page that must not show our logo. */
const ICONS = ["favicon.ico", "apple-touch-icon.png", "logo.png"];

/** What the pages may link to besides each other: files of public/ and of this script, pages of the app (src/main.tsx), and the public repo once there is one. */
const ELSEWHERE = ["/mark.svg", ...ICONS.map((file) => `/${file}`), "/push-worker.js", "/form.js", "/site.css", "/home.css", "/play.js", "/visit.js", ...shows.flatMap(({ files = [] }) => files.map((file) => `/${file}`)), "/docs/docs.css", "/docs/deploy-to-cloudflare.svg", "/docs.js", "/missing.js", FONT, "/llms.txt", "/openapi.json", "/scoreroost.schema.json", ...(ON_WEBSITE ? [] : ["/signin", "/", `${WEBSITE}/docs/license`]), ...(REPO ? [REPO] : []), ...(CONTACT ? [CONTACT] : [])];
/** The documents of Google, Apple and Valve, for sign-in inside a game, those of Cloudflare about its bill, the page of its dashboard that turns on R2, our own products on /showcase, what Pirsch says about its count, what Cloudflare says about its check for bots, Firebase's about its functions, and the pages of other products that a comparison takes its facts from. A person follows such a link, and no page loads anything from there. */
const OUTSIDE = /^<a (?:class="[^"]*" )?href="https:\/\/(developer\.apple\.com|developers\.cloudflare\.com|dash\.cloudflare\.com|developers\.google\.com|support\.google\.com|deploy\.workers\.cloudflare\.com|console\.developers\.google\.com|developer\.android\.com|partner\.steamgames\.com|steamcommunity\.com|lingoladders\.com|dicelinked\.com|docs\.pirsch\.io|pirsch\.io|www\.cloudflare\.com|firebase\.google\.com|developer\.microsoft\.com|docs\.xbox\.com|lootlocker\.com|docs\.lootlocker\.com|trophy\.so|docs\.trophy\.so|heroiclabs\.com|github\.com\/heroiclabs|colyseus\.io|docs\.colyseus\.io|kanbanmcp\.com)\/[^"]*"$/;

export function check(files: Record<string, string>) {
  const wrong: string[] = [];
  const read = [...(files[fileOf("/")] ? WEBSITE_PAGES : []), ...PAGES, MISSING];
  const ids = new Map(read.map(({ path }) => [path, new Set([...files[fileOf(path)]!.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id!))]));
  for (const { path, title, description } of read) {
    const html = files[fileOf(path)]!;
    if (html.match(/<h1/g)?.length !== 1) wrong.push(`${path} needs one h1`);
    if (!title || title.length > 60) wrong.push(`${path} needs a title of 60 characters at most`);
    if (!description || description.length > 155) wrong.push(`${path} needs a description of 155 characters at most`);
    if (html.replace(/<(pre|code|script)\b.*?<\/\1>/gs, "").includes("`")) wrong.push(`${path} shows a backtick, where a text should go through T`);
    if (ids.get(path)!.size !== html.match(/ id="/g)?.length) wrong.push(`${path} has an id twice`);
    for (const [, link] of html.replace(/<a (?:class="[^"]*" )?href="[^"]*"/g, (link) => (OUTSIDE.test(link) ? "<a" : link)).replace(`<iframe src="${BOARD.host}/embed/`, "<iframe ").matchAll(/(?:href|src)="([^"]*)"/g)) {
      const [to = "", anchor] = link!.replace(link === `${ORIGINAL}${path}` ? ORIGINAL : SITE, "").split("#");
      const page = to || path;
      const copy = page.endsWith(".md") && page.slice(1) in files;
      if (!ids.has(page) && !ELSEWHERE.includes(page) && !copy) wrong.push(`${path} links to ${link}, which does not exist`);
      else if (anchor !== undefined && !ids.get(page)?.has(anchor)) wrong.push(`${path} links to ${link}, and nothing has that id`);
    }
  }
  for (const [, , title, to] of JSON.parse(files["docs/search.json"]!) as Entry[]) {
    const [page, anchor] = to.split("#");
    if (!ids.has(page!) || (anchor && !ids.get(page!)!.has(anchor))) wrong.push(`The search finds ${title} at ${to}, which does not exist`);
  }
  return wrong;
}

/** For an editor: it completes and checks the file of a setup that a repo keeps. The input side, so that what has a default may be left out. */
export function setupSchema() {
  const schema = z.toJSONSchema(setup, { io: "input", unrepresentable: "any" }) as { properties: Record<string, { description?: string; items?: { properties: Record<string, { description?: string }> } }> };
  // An editor shows these beside a setting, so what a feature needs from players stands where it is turned on.
  for (const name of ["privacy_url", "sign_in", "unique_visitors", "names", "show_platforms", "feedback", "friends", "online", "messages", "languages", "saves", "creations", "studio_from"]) schema.properties[name]!.description = FIELDS[name];
  schema.properties.segments!.description = needLine("segments");
  for (const [list, field, text] of [["boards", "public", FIELDS.public], ["boards", "unchecked", FIELDS.unchecked], ["leagues", "public", needLine("boards")], ["streaks", "warn_before", FIELDS.warn_before]] as const) schema.properties[list]!.items!.properties[field]!.description = text;
  return `${JSON.stringify(schema, null, 2)}\n`;
}

/** What the search looks through: every page, part, call and error. The browser loads it when somebody opens the search. */
function entries(bodies: Map<Page, string>): Entry[] {
  // Of a block of code only its names, so that a field is found without the whole sample.
  const words = (html: string) => plain(html.replace(/<pre[\s\S]*?<\/pre>/g, (code) => ` ${[...new Set([...plain(code).matchAll(/"([\w-]+)":/g)].map(([, name]) => name))].join(" ")} `));
  // Only what the page of errors shows. The other codes belong to the app and the ops desk.
  const errors = bodies.get(PAGES.find(({ path }) => path === "/docs/errors")!)!;
  return [
    ...[...bodies].flatMap(([{ path, nav }, body]): Entry[] => {
      const { mast, parts } = partsOf(body);
      const page: Entry = ["Page", nav, nav, path, words(mast.replace(/<nav[\s\S]*?<\/nav>/g, ""))];
      // The calls and the errors have entries of their own.
      return path === "/docs/reference" ? [page] : [page, ...parts.map(({ id, title, html }): Entry => ["Part", nav, title, `${path}#${id}`, path === "/docs/errors" ? "" : words(html.replace(/<h2.*?<\/h2>/, ""))])];
    }),
    ...ALL_CALLS.map((call): Entry => {
      const fields = [call.params, call.headers, call.query, call.body].flatMap((schema) => (schema ? fieldsOf(call, jsonOf(schema)).map(({ name }) => name) : []));
      return ["Call", `${call.method} ${call.path}`, call.title, `/docs/reference#${call.id}`, `${call.does} ${[...new Set(fields)].join(" ")}`.replaceAll("`", "")];
    }),
    ...Object.entries(REASONS).filter(([code]) => errors.includes(` id="${code}"`)).map(([code, about]): Entry => ["Error", "Errors", code, `/docs/errors#${code}`, about.replaceAll("`", "")]),
  ];
}

/** The samples of the website have an example address. Each page with one says so, before its first sample or part. */
const STANDS = `<p>Replace <code>${APP}</code> with the address of <a href="/docs/your-own-copy">your own copy</a>.</p>`;
const FIRST = /<ol class="steps">|<div class="either">|<figure|(?:<(?:section|div)[^>]*>)?<h2/;
const noted = (body: string) => (!ON_WEBSITE || !body.includes(APP) ? body : FIRST.test(body) ? body.replace(FIRST, (first) => STANDS + first) : body + STANDS);

/** Every file by its path, without the style sheets, the scripts and the fonts. `icon` reads an icon by its name. A test has no files, so there the icons stay empty. */
export function build(icon = (_name: string) => "<svg></svg>", home = ON_WEBSITE) {
  const bodies = new Map(PAGES.map((page) => [page, noted(renderToStaticMarkup(page.body))]));
  const files: Record<string, string> = { [fileOf(MISSING.path)]: `<!doctype html>${renderToStaticMarkup(<Missing page={MISSING} groups={groups} />)}\n`, "docs/search.json": JSON.stringify(entries(bodies)) };
  for (const [page, body] of bodies) {
    files[fileOf(page.path)] = `<!doctype html>${renderToStaticMarkup(<Frame page={page} groups={groups} body={body} />)}\n`;
    files[`${page.path.slice(1)}.md`] = markdown(body, page.path);
  }
  for (const { path, body } of callGroups) files[`${path.slice(1)}.md`] = markdown(noted(renderToStaticMarkup(body)), path);
  if (home) {
    files[fileOf("/")] = `<!doctype html>${renderToStaticMarkup(<Home />)}\n`;
    for (const show of shows) files[fileOf(show.path)] = `<!doctype html>${renderToStaticMarkup(<Shown show={show} />)}\n`;
  }
  Object.assign(files, { "llms.txt": llms(PAGES, home ? NAMED : []), "openapi.json": openapi(), ...(SITE === ORIGINAL && { "sitemap.xml": sitemap([...(home ? NAMED : []), ...PAGES]) }), "robots.txt": robots(), "scoreroost.schema.json": setupSchema() });
  for (const [path, text] of Object.entries(files))
    if (path.endsWith(".html")) files[path] = text.replace(/ data-icon="([\w-]+)"><\/svg>/g, (_, name: string) => `>${/<svg[^>]*>(.*)<\/svg>/s.exec(icon(name))![1]}</svg>`);
  const wrong = check(files);
  if (wrong.length) throw new Error(wrong.join("\n"));
  return files;
}

/** The headers of the website: those of public/_headers, where every page may also load Pirsch's script and call the two addresses that it sends to, and a wider policy for each page with a form, which loads Cloudflare's check for bots, or with our board, which is a frame of KanbanMCP. Two rules for one page join their values, so `!` takes the first one off. */
export function headersOf(shared: string, files: Record<string, string>) {
  const line = /^  Content-Security-Policy: .*$/m.exec(shared)?.[0] ?? "";
  const counted = line.replace("connect-src 'self'", `script-src 'self' ${PIRSCH.host}/pa.js; connect-src 'self' ${PIRSCH.host}/hit ${PIRSCH.host}/event`);
  const wide = counted.replace("script-src 'self'", `script-src 'self' ${CHECK.host}`).replace(/frame-src [^;]*/, `frame-src ${CHECK.host}`);
  if (counted === line || !wide.includes(`frame-src ${CHECK.host}`)) throw new Error("public/_headers has no policy with connect-src and frame-src.");
  const pages = Object.keys(files).filter((path) => path.endsWith(".html") && files[path]!.includes(" data-check="));
  const own = (paths: string[], policy: string) => paths.map((path) => `/${path.slice(0, -5)}\n  ! Content-Security-Policy\n${policy}\n`).join("");
  const boards = Object.keys(files).filter((path) => path.endsWith(".html") && files[path]!.includes(`<iframe src="${BOARD.host}/`));
  return `${shared.replace(line, counted)}\n# The pages with a form.\n${own(pages, wide)}\n# The page with our board.\n${own(boards, counted.replace(/frame-src [^;]*/, `frame-src ${BOARD.host}`))}`;
}

const tokensOf = (app: string) => /^:root \{[\s\S]*?^\}/m.exec(app)?.[0] ?? "";
/** A style sheet of site/ without our notes. It has no colour of its own, and uses no token that `known` does not set. */
export function ownSheet(app: string, own: string, known = "") {
  if (/#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|lab)a?\(/i.test(own)) throw new Error("A style sheet in site/ has a colour of its own. Use a token of src/style.css.");
  const unknown = [...own.matchAll(/var\((--[\w-]+)/g)].find(([, name]) => !`${tokensOf(app)} ${known} ${own}`.includes(`${name}:`));
  if (unknown) throw new Error(`A style sheet in site/ uses ${unknown[1]}, which nothing sets.`);
  return bare(own);
}
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** The fonts of the app, with their addresses here. */
export function fontsOf(app: string) {
  const fonts = app.match(/^@font-face .*$/gm)?.join("\n").replaceAll("./fonts/", "/docs/fonts/");
  if (!fonts?.includes(FONT)) throw new Error("src/style.css does not have the main font.");
  return fonts;
}

/** The tokens of the app, taken from its own style sheet, so that the two cannot drift apart. Its resets and buttons come with them. */
export function styles(app: string, own: string) {
  const tokens = tokensOf(app);
  if (!tokens) throw new Error("src/style.css has no tokens.");
  const base = app.slice(app.indexOf(tokens) + tokens.length, app.indexOf("/* Fields. */"));
  if (!base.includes(".button")) throw new Error("src/style.css has no buttons before its fields.");
  return `${bare(`${tokens}\n${base}`)}${ownSheet(app, own)}`;
}

/** A class for each step along a wire, because a style attribute would be blocked. */
const places = () => Array.from({ length: STEPS + 1 }, (_, i) => `.x${i} { --x: ${+((100 * i) / STEPS).toFixed(2)}; }`).join("\n");

/** The same for the days of the streak: the run of a day, of the one before and of the one that follows. */
const runs = () => Array.from({ length: PLAYED.length + 1 }, (_, i) => `.r${i} { --r: ${i}; } .p${i} { --p: ${i}; } .f${i} { --f: ${i}; }`).join("\n");

if (import.meta.main) {
  const { execFileSync } = await import("node:child_process");
  const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = join(import.meta.dirname, "..");
  const out = join(root, ON_WEBSITE ? "dist/site" : "public");
  const icon = (name: string) => readFileSync(["src/icons", "site/icons"].map((folder) => join(root, folder, `${name}.svg`)).find(existsSync) ?? name, "utf8");
  const files = build(icon);
  const css = (path: string) => readFileSync(join(root, path), "utf8");
  const app = css("src/style.css");
  // The Worker writes these two pages, so their style sheets hold copies of the tokens.
  for (const path of ["public/card.css", "public/directory.css"])
    for (const [token] of css(path).matchAll(/^  --[\w-]+: .*;$/gm)) if (!app.includes(token)) throw new Error(`${path} has a token that is not the app's: ${token.trim()}`);
  const fonts = fontsOf(app);
  files["docs/docs.css"] = `${fonts}\n${styles(app, `${css("site/style.css")}\n${runs()}\n`)}`;
  const sheets = shows.flatMap(({ files = [] }) => files.filter((file) => file.endsWith(".css")));
  const scripts = shows.flatMap(({ files = [] }) => files.filter((file) => file.endsWith(".js")).map((file) => /^(?:list-)?form\.js$/.test(file) ? `site/${file.slice(0, -3)}.ts` : `site/market/scripts/${file.slice(0, -3)}.ts`));
  if (ON_WEBSITE) {
    const shared = css("site/frame.css");
    files["site.css"] = `${fonts}\n${styles(app, shared)}`;
    for (const [name, own] of [["home.css", `${css("site/home.css")}\n${places()}\n`], ...sheets.map((file) => [file, css(`site/market/${file}`)])] as [string, string][]) files[name] = ownSheet(app, own, shared);
  }
  for (const old of ON_WEBSITE ? [out] : ["docs", "sitemap.xml"].map((name) => join(out, name))) rmSync(old, { recursive: true, force: true }); // A page that is gone from the list goes from the site too.
  mkdirSync(join(out, "docs/reference"), { recursive: true });
  if (ON_WEBSITE) {
    for (const file of ["mark.svg", "push-worker.js"]) cpSync(join(root, "public", file), join(out, file));
    writeFileSync(join(out, "_headers"), headersOf(css("public/_headers"), files));
  }
  for (const [path, text] of Object.entries(files)) writeFileSync(join(out, path), text);
  cpSync(join(root, "src/fonts"), join(out, "docs/fonts"), { recursive: true }); // With their licences.
  cpSync(join(root, "src/icons/LICENSE"), join(out, "docs/icons-license.txt"));
  if (ON_WEBSITE) for (const [file, to] of [["deploy-to-cloudflare.svg", "docs/deploy-to-cloudflare.svg"], ["share.jpg", "share.jpg"], ...ICONS.map((file) => [file, file] as const)] as const) cpSync(join(root, "site", file), join(out, to));
  // Our drawings, for the games that show them: worker/looks.ts says their addresses, all on the app. A name is never taken away.
  if (!ON_WEBSITE) for (const folder of ["src/logos", "src/drawings"]) cpSync(join(root, folder), join(out, "icons"), { recursive: true });
  // What a script loads later, and what two of them share, stands in a file of its own beside them.
  const bundle = (name: string, ...from: string[]) =>
    execFileSync(process.execPath, ["build", ...from.map((path) => join(root, path)), "--minify", "--target=browser", "--splitting", `--outdir=${out}`, "--entry-naming=[name].js", `--chunk-naming=${name}-[hash].js`], { stdio: ["ignore", "ignore", "inherit"] });
  if (ON_WEBSITE) bundle("site", "site/play.ts", "site/check-frame.ts", "site/visit.ts", ...new Set(scripts));
  bundle("docs", "site/docs.ts");
  bundle("missing", "site/missing.ts");
  console.log(`Wrote ${Object.keys(files).filter((file) => file.endsWith(".html")).length} pages to ${ON_WEBSITE ? "dist/site" : "public"}.`);
}
