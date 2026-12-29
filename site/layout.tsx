import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Mark } from "../src/mark";
import { SIGN, type Thing } from "../src/signs";
import { GUIDE, guide } from "../worker/guide";
import { ALL_CALLS, APP, ON_WEBSITE, ORIGINAL, SITE } from "../worker/reference";
import { BUTTON, LIST, MESSAGE } from "../worker/website";
import { needsKey } from "../worker/which-key";
import { DOORS } from "./market/doors";
import { articleOf, curlOf, partsOf, pretty } from "./pages";
import { TryStreak } from "./try";

/**
 * The frame of a docs page, and the few parts that its pages share. It all becomes plain HTML when the site is built.
 * Each page is complete without its script (site/docs.ts), but for the form of the license page (site/form.ts), and has no `style` attribute: the content security policy would block one (public/_headers).
 */
export { pretty };

/** `hidden`: no search engine lists it, and nothing else points to it. */
export type Page = { path: string; nav: string; title: string; description: string; body: ReactNode; hidden?: boolean; script?: string };

/** Facts for a search engine. It is a data block, which no browser runs. "<" is escaped, so that no text can close it. */
export const Data = ({ of }: { of: object }) => (
  <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", ...of }).replaceAll("<", "\\u003c") }} />
);

const breadcrumbs = ({ path, nav }: Page) => ({
  "@type": "BreadcrumbList",
  itemListElement: [["ScoreRoost", "/"], ["Docs", "/docs"], ...(path === "/docs" ? [] : [[nav, path]])].map(([name, to], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${to}` })),
});

/** A text that marks code between backticks, as reasons.ts and inWords write it. */
export const T = ({ children }: { children: string }) => <>{children.split("`").map((text, i) => (i % 2 ? <code key={i}>{text}</code> : text))}</>;

/**
 * A block that scrolls inside itself, so that the page never does. It takes the focus, so that the keyboard can scroll it.
 * A call from a server also stands there for a terminal. The reader picks one of the two for the whole page, and without the script both stand there.
 */
/** Under a sample with a secret key stands which kind of key it needs. `said`: the page says it already. */
export const Code = ({ said, ...sample }: { children: string; what: string; prose?: boolean; said?: boolean }) => {
  const needs = said ? null : needsKey(sample.children);
  return needs ? <><Sample {...sample} /><p className="quiet">{needs}</p></> : <Sample {...sample} />;
};
const Sample = ({ children, what, prose }: { children: string; what: string; prose?: boolean }) => {
  const curl = what === IN_JS ? curlOf(children) : null;
  if (!curl) return <Block what={what} language={prose ? "prose" : undefined}>{children}</Block>;
  return (
    <div className="either">
      <Block what={<>Your server<span>, in JavaScript</span></>} language="js">{children}</Block>
      <Block what={<>Your server<span>, with curl</span></>} language="sh">{curl}</Block>
    </div>
  );
};
const IN_JS = "Your server, in JavaScript";
const Block = ({ children, what, language }: { children: string; what: ReactNode; language?: string }) => (
  <figure className={language ? `code ${language}` : "code"}>
    <figcaption>{what}</figcaption>
    <pre tabIndex={0}>
      <code>{children.trimEnd()}</code>
    </pre>
  </figure>
);

export const Json = ({ children, what }: { children: unknown; what: string }) => <Code what={what}>{pretty(children)}</Code>;

/** One code sample of the guide that agents read, so that both show the same code. */
export const sample = (topic: keyof typeof GUIDE, number: number, language = "js") => {
  const found = guide(topic, APP).split(`\`\`\`${language}\n`)[number + 1]?.split("```")[0];
  if (!found) throw new Error(`The guide ${topic} has no sample ${number}.`);
  return found;
};

export const Head = ({ path, title, description, hidden, css, children }: Pick<Page, "path" | "title" | "description" | "hidden"> & { css: string; children?: ReactNode }) => (
  <head>
    <meta charSet="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#150f0c" />
    <title>{title}</title>
    <meta name="description" content={description} />
    {hidden ? <meta name="robots" content="noindex" /> : <link rel="canonical" href={`${ORIGINAL}${path}`} />}
    {ON_WEBSITE && <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />}
    <link rel="icon" href="/mark.svg" type="image/svg+xml" />
    {ON_WEBSITE && <link rel="apple-touch-icon" href="/apple-touch-icon.png" />}
    {/* What a chat shows of a link. */}
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ScoreRoost" />
    <meta property="og:title" content={title} />
    <meta property="og:description" content={description} />
    {ON_WEBSITE && !hidden && (
      <>
        <meta property="og:url" content={`${SITE}${path}`} />
        <meta property="og:image" content={`${SITE}/share.jpg`} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:image:alt" content="ScoreRoost: give your players something to climb. Leaderboards, multiplayer, streaks, quests and loot" />
      </>
    )}
    <meta name="twitter:card" content={ON_WEBSITE ? "summary_large_image" : "summary"} />
    <link rel="preload" href={FONT} as="font" type="font/woff2" crossOrigin="" />
    <link rel="stylesheet" href={css} />
    {/* The page of the mailing list and a page that is missing are not counted: their addresses can say who somebody is. */}
    {ON_WEBSITE && !hidden && path !== LIST.at && <script type="module" src="/visit.js" />}
    {children}
  </head>
);

/**
 * The one thing that the website asks for: Cloudflare's own button, their picture as it is (https://developers.cloudflare.com/workers/platform/deploy-buttons/).
 * With a public repo it opens their address, and site/visit.ts tells Pirsch about the press. Until then it opens /deploy, which says first that the code is not public yet.
 * The picture is a copy in site/, because at their address it sets a cookie. Never change its colors, its shape or its words.
 */
export const Deploy = ({ button = BUTTON }: { button?: string }) => (
  <a className="official" href={button || "/deploy"}>
    <img src="/docs/deploy-to-cloudflare.svg" width="184" height="39" alt="Deploy to Cloudflare" loading="lazy" />
  </a>
);

/** The main font. Every page loads it first. */
export const FONT = "/docs/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2";

/** What Cloudflare asks of a site that uses its name and logo (https://www.cloudflare.com/trademark/), and Unity and Apple for theirs. It stands at the end of every page. */
export const NOT_THEIRS =
  "Cloudflare® and its logo are trademarks of Cloudflare, Inc. Unity is a trademark or registered trademark of Unity Technologies or its affiliates in the U.S. and elsewhere. Apple and iPhone are trademarks of Apple Inc., registered in the U.S. and other countries and regions. ScoreRoost is not made or endorsed by Cloudflare or Apple, and is not sponsored by or affiliated with Unity Technologies or its affiliates.";

/** What the script of site/visit.ts sends and how to say no, for the people whom it counts. The notice has the whole of it. */
export const COUNTED =
  "We count visits with Pirsch, a German analytics service. For each page you open, apart from those of our mailing list, and when you press the deploy button, a script from Pirsch sends it the page and the site you came from. Pirsch also gets the title of the page, your IP address, your browser type and your language. If your browser sends Do Not Track or Global Privacy Control, the script doesn't load and Pirsch gets nothing. The count uses no cookie.";

/** The words about the count and the ways to the notice and to us, at the end of each page. */
export const Counted = () => (
  <>
    <p>{COUNTED}</p>
    <p>
      <a href="/privacy">Privacy notice</a> · <a href={MESSAGE.page}>Contact</a>
      {LIST.open && <> · <a href={LIST.at}>Email updates</a></>}
    </p>
  </>
);

/** An icon by the name of its file. scripts/site.tsx puts the lines into it, so that they stand in the HTML and no script brings them. */
export const Icon = ({ name }: { name: string }) => <svg className="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" data-icon={name} />;
export const Sign = ({ of }: { of: Thing }) => <Icon name={SIGN[of]} />;

/** The sign of each page, in the list and at its heading. */
const PAGE_SIGNS: Record<string, Thing> = {
  "/docs": "docs",
  "/docs/mcp": "agent",
  "/docs/setup-file": "appSettings",
  "/docs/templates": "rewards",
  "/docs/web-game": "country",
  "/docs/unity": "unity",
  "/docs/godot": "godot",
  "/docs/claude-code-cursor": "agent",
  "/docs/streaks-time-zones": "streak",
  "/docs/firebase-supabase": "app",
  "/docs/multiplayer-web-game": "room",
  "/docs/boards": "board",
  "/docs/results": "event",
  "/docs/no-server": "browser",
  "/docs/sign-in": "account",
  "/docs/player-accounts": "browser",
  "/docs/steam": "achievement",
  "/docs/purchases": "purchase",
  "/docs/reading": "viewer",
  "/docs/player-tokens": "key",
  "/docs/embed": "share",
  "/docs/streaks": "streak",
  "/docs/points": "currency",
  "/docs/goals": "achievement",
  "/docs/leagues": "league",
  "/docs/rules": "rule",
  "/docs/items": "item",
  "/docs/rooms": "room",
  "/docs/match-rules": "rule",
  "/docs/module-rooms": "room",
  "/docs/tournaments": "tournament",
  "/docs/players": "players",
  "/docs/guests": "guest",
  "/docs/names": "player",
  "/docs/friends": "shared",
  "/docs/social": "invite",
  "/docs/online": "online",
  "/docs/feedback": "email",
  "/docs/messages": "message",
  "/docs/push": "push",
  "/docs/checks": "check",
  "/docs/saves": "cloud",
  "/docs/creations": "creation",
  "/docs/teams": "team",
  "/docs/studio": "studio",
  "/docs/fair-play": "stop",
  "/docs/privacy": "locked",
  "/docs/test-app": "testApp",
  "/docs/simulator": "simulate",
  "/docs/webhooks": "webhook",
  "/docs/stats": "stats",
  "/docs/health": "crash",
  "/docs/reference": "call",
  "/docs/errors": "warning",
  "/docs/limits": "limit",
  "/docs/license": "license",
  "/docs/looks": "logo", "/docs/profile": "profile", "/docs/your-data": "export", "/docs/your-own-copy": "import", "/docs/cost": "limit",
};
export const signOfPage = (path: string) => {
  const sign = PAGE_SIGNS[path];
  if (!sign) throw new Error(`${path} has no sign.`);
  return sign;
};
/** The parts of a page that are about one thing. The others have no sign. */
const PART_SIGNS: Record<string, Thing> = {
  "With your coding agent": "agent",
  Boards: "board",
  "Scores and events": "event",
  Players: "players",
  Leagues: "league",
  "Counters and rules": "rule",
  "Score cards and receipts": "card",
  "Give players a score card to share": "card",
  "Guests, moving and fair play": "guest",
  Passkeys: "passkey",
  "Keep the scores with a passkey": "passkey",
  Webhooks: "webhook",
  Simulator: "simulate",
  "Test app clock": "testApp",
  "Your studio and apps": "studio",
  "Daily and weekly quests": "quest",
  Freezes: "freeze",
  "Mark unusual scores for review": "unusual",
  "Hide a player who cheats": "hidden",
  "Counter settings": "counter",
  "Rule settings": "rule",
  "Daily puzzle with a streak": "streak",
  "7-day login calendar": "dates",
  "Season pass with 10 levels": "level",
  "Energy that refills": "counter",
  "Lucky draw with a pity timer": "gives",
  "Weekly league": "league",
};
/** The signs come last, so that the words that the search and the Markdown copy take from a heading stay as they are. */
const signed = (path: string, article: string) =>
  article
    .replace("<h1>", (tag) => tag + renderToStaticMarkup(<Sign of={signOfPage(path)} />))
    .replace(/<h2 id="[^"]*">(?=<a [^>]*>([^<]*)<\/a><\/h2>)/g, (tag, title: string) => (PART_SIGNS[title] ? tag + renderToStaticMarkup(<Sign of={PART_SIGNS[title]} />) : tag));

const Brand = () => (
  <a className="brand" href="/">
    <Mark size={26} />
    <span>ScoreRoost</span>
  </a>
);

/** The pages in the groups of the menu. */
export type Groups = [title: string, pages: Page[]][];

/** What only a person needs: the page as text for an agent. The Markdown copy leaves it out, and test/findable.test.ts names it. */
const tools = (path: string) => `<div class="tools"><button class="button needs-script" type="button" data-copy="${path}.md">Copy for your agent</button><a href="${path}.md">Read as Markdown</a></div>`;

/** The calls that a page links to, in the order of the page. */
function callsOf(body: string) {
  const ids = [...new Set([...body.matchAll(/href="\/docs\/reference#([^"]+)"/g)].map(([, id]) => id))];
  return ids.flatMap((id) => ALL_CALLS.find((call) => call.id === id) ?? []);
}

/** `body` is what React wrote for the page. scripts/site.tsx makes the Markdown copy from the same text. */
export function Frame({ page, groups, body }: { page: Page; groups: Groups; body: string }) {
  const { parts } = partsOf(body);
  const pages = groups.flatMap(([, pages]) => pages);
  const at = pages.indexOf(page);
  const [before, next] = [pages[at - 1], pages[at + 1]];
  const calls = page.path === "/docs/reference" ? [] : callsOf(body);
  const streak = page.path === "/docs/streaks";
  if (streak) parts.unshift({ id: "try", title: "Try it", html: "" });
  return (
    <html lang="en">
      <Head {...page} css="/docs/docs.css">
        <link rel="alternate" type="text/markdown" href={`${page.path}.md`} />
        <Data of={breadcrumbs(page)} />
        <script type="module" src="/docs.js" blocking="render" />
        {page.script && <script type="module" src={page.script} />}
      </Head>
      <body>
        <a className="skip" href="#content">
          Go to the content
        </a>
        <div className="bar">
          <Brand />
          <p>
            <b>{page.nav}</b>
            <span id="docs-here" />
          </p>
          <button className="needs-script" type="button" data-search="" aria-label="Search the docs" aria-haspopup="dialog">
            <Sign of="find" />
          </button>
          <button type="button" popoverTarget="docs-rail" aria-label="All pages">
            <Icon name="list" />
          </button>
        </div>
        <div className="docs">
          {/* On a narrow screen it opens over the page. The browser does that, without a script. */}
          <header className="side" id="docs-rail" popover="auto">
            <Brand />
            <button className="find needs-script" type="button" data-search="" aria-haspopup="dialog">
              <Sign of="find" />
              Search
              <kbd aria-hidden="true">/</kbd>
            </button>
            <nav aria-label="Docs">
              {groups.map(([title, pages]) => (
                <div key={title}>
                  <h2>{title}</h2>
                  <ul>
                    {pages.map(({ path, nav }) => (
                      <li key={path}>
                        <a href={path} aria-current={path === page.path ? "page" : undefined}>
                          <Sign of={signOfPage(path)} />
                          {nav}
                        </a>
                        {path === page.path && parts.length > 0 && (
                          <ol className="parts" aria-label="Parts of this page">
                            {parts.map(({ id, title }) => (
                              <li key={id}>
                                <a href={`#${id}`}>{title}</a>
                              </li>
                            ))}
                          </ol>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <ul className="apart">
                <li>
                  {/* The website has nobody to sign in. A copy has. */}
                  {ON_WEBSITE ? <Deploy /> : <a href="/signin"><Sign of="account" />Sign in</a>}
                </li>
              </ul>
            </nav>
          </header>
          <main id="content" tabIndex={-1}>
            <article dangerouslySetInnerHTML={{ __html: signed(page.path, articleOf(body, tools(page.path), streak ? renderToStaticMarkup(<TryStreak />) : "")) }} />
            {calls.length > 0 && (
              <section className="calls" aria-labelledby="docs-calls">
                <h2 id="docs-calls">Calls on this page</h2>
                <ul>
                  {calls.map(({ id, method, path, title }) => (
                    <li key={id}>
                      <a href={`/docs/reference#${id}`}>
                        <b>{title}</b>
                        <code>
                          {method} {path}
                        </code>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <nav className="pager" aria-label="Page before and after">
              {before && (
                <a href={before.path} rel="prev">
                  <Icon name="arrow-left" />
                  <span>
                    <small>Before</small>
                    {before.nav}
                  </span>
                </a>
              )}
              {next && (
                <a className="next" href={next.path} rel="next">
                  <span>
                    <small>Next</small>
                    {next.nav}
                  </span>
                  <Icon name="arrow-right" />
                </a>
              )}
            </nav>
            <footer>
              <p>
                For programs: <a href="/llms.txt">llms.txt</a> and <a href="/openapi.json">openapi.json</a>.
              </p>
              {ON_WEBSITE && <Counted />}
              <p>{NOT_THEIRS}</p>
            </footer>
          </main>
        </div>
        <dialog className="search" id="docs-search" aria-label="Search the docs">
          <form method="dialog">
            <Sign of="find" />
            <input
              id="docs-ask"
              type="search"
              role="combobox"
              aria-expanded="false"
              aria-controls="docs-hits"
              aria-autocomplete="list"
              aria-label="Search the docs"
              placeholder="A word, a call or an error"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <button type="submit" aria-label="Close" formNoValidate>
              <Icon name="x" />
            </button>
          </form>
          <div id="docs-hits" role="listbox" aria-label="Results" />
          <div className="none" id="docs-none" hidden>
            <p />
            <button className="button" type="button">
              Try again
            </button>
          </div>
          <p className="keys" aria-hidden="true">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> choose
            </span>
            <span>
              <kbd>Enter</kbd> open
            </span>
            <span>
              <kbd>Esc</kbd> close
            </span>
          </p>
        </dialog>
        <p className="sr" id="docs-live" role="status" />
      </body>
    </html>
  );
}

/** For an address that has nothing. Its script (site/missing.ts) puts the pages that come nearest first. Without it every page stands there. */
export const Missing = ({ page, groups }: { page: Page; groups: Groups }) => (
  <html lang="en">
    <Head {...page} css="/docs/docs.css">
      <script type="module" src="/missing.js" blocking="render" />
    </Head>
    <body>
      <div className="lost">
        <header>
          <Brand />
        </header>
        <main>
          <article>
            <h1>Page not found</h1>
            <p id="lost-words">There is no page at this address.</p>
            <ul id="lost-near" hidden />
            <h2>Every page</h2>
            <nav aria-label="Every page">
              {([...(ON_WEBSITE ? [["ScoreRoost", [{ path: "/", nav: "Home page" }, { path: "/privacy", nav: "Privacy notice" }, { path: MESSAGE.page, nav: "Contact" }]], ...DOORS] : [["ScoreRoost", [{ path: "/", nav: "The app" }, { path: "/signin", nav: "Sign in" }]]]), ...groups] as [string, Pick<Page, "path" | "nav">[]][]).map(([title, pages]) => (
                <div key={title}>
                  <h3>{title}</h3>
                  <ul>
                    {pages.map(({ path, nav }) => (
                      <li key={path}>
                        <a href={path}>{nav}</a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          </article>
        </main>
      </div>
    </body>
  </html>
);
