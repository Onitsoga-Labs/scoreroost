import type { ReactNode } from "react";
import { Mark } from "../../src/mark";
import { SITE } from "../../worker/reference";
import { Counted, Data, Deploy, Head, Icon, NOT_THEIRS, Sign } from "../layout";
import { pretty } from "../pages";
import { BUTTON, LIST, REPO } from "../../worker/website";
import { DOORS, doorOf } from "./doors";
import { Eggs } from "./eggs";
import { fieldsOf } from "./fields";

/*
 * What the pages of the website share: the bar with its menu, the opening, the end, the footer, and code that wraps.
 * It all becomes plain HTML when the site is built. A page is complete without a script, and no page has a `style` attribute.
 */

/** The ground of the opening. Each page is one hour of the same night. site/frame.css has a class for each. */
export type Sky = "dusk" | "ember" | "moss" | "deep" | "night" | "dawn";

/** One page of the website. `files`: `<name>.css` from site/market/<name>.css and `<name>.js` from site/market/scripts/<name>.ts, where the page has them. The name is the path. */
export type Show = {
  path: string;
  nav?: string; // Only for a page that is not in DOORS, such as the privacy notice.
  title: string; // 60 characters at most.
  description: string; // 155 at most.
  sky: Sky;
  body: ReactNode;
  files?: string[];
  made?: false; // It shows no made-up players.
};

/** The button in the text of a page. With a public repo it goes to Cloudflare at once, so the way to what a person needs first stands beside it. */
export const Start = () => (
  <>
    <Deploy />
    {BUTTON && (
      <a className="button" href="/deploy">
        What you'll need first
      </a>
    )}
  </>
);

const Door = ({ path, at }: { path: string; at?: string }) => {
  const { nav, says, sign } = doorOf(path);
  return (
    <a href={path} aria-current={path === at ? "page" : undefined}>
      <Sign of={sign} />
      <b>{nav}</b> <span>{says}</span>
    </a>
  );
};

/** `clock`: the home page shows the time of its night. */
export const Bar = ({ at, clock }: { at: string; clock?: boolean }) => (
  <>
    <header id="bar">
      <div className="wrap">
        <a className="name" href="/" aria-label="ScoreRoost, home page">
          <Mark size={28} />
          <span>ScoreRoost</span>
        </a>
        {clock && (
          <p className="time" aria-hidden="true" hidden>
            <span id="clock">21:14</span> <small>UTC</small>
          </p>
        )}
        <nav aria-label="Main">
          <button type="button" popoverTarget="pages">
            Features
            <Icon name="caret-down" />
          </button>
          {[
            ["/why", "Why"],
            ["/your-cloud", "Your cloud"],
            ["/docs", "Docs"],
            ["/docs/reference", "API"],
          ].map(([to, name]) => (
            <a key={to} href={to} aria-current={to === at ? "page" : undefined}>
              {name}
            </a>
          ))}
        </nav>
        <Deploy />
        <button className="menu" type="button" popoverTarget="pages" aria-label="All pages">
          <Icon name="list" />
        </button>
      </div>
    </header>
    {/* The browser opens and closes it, without a script. */}
    <div id="pages" popover="auto">
      <nav className="wrap" aria-label="All pages">
        {DOORS.map(([title, doors]) => (
          <div key={title}>
            <h2>{title}</h2>
            <ul>
              {doors.map(({ path }) => (
                <li key={path}>
                  <Door path={path} at={at} />
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p>
          <a href="/docs">
            <Sign of="docs" />
            Docs
          </a>
          <a href="/docs/reference">
            <Sign of="call" />
            API reference
          </a>
        </p>
      </nav>
    </div>
  </>
);

/** `made`: the page shows made-up players. */
export const Foot = ({ made = true }: { made?: boolean }) => (
  <footer>
    <div className="wrap">
      <div className="about">
        <a className="name" href="/" aria-label="ScoreRoost, home page">
          <Mark size={28} />
          <span>ScoreRoost</span>
        </a>
        <p>Leaderboards, multiplayer, streaks, quests and in-game currencies for your game or app, in your own Cloudflare account.</p>
        {made && <p>The players on this page are made up. The rules are real.</p>}
        <Counted />
        <p>{NOT_THEIRS}</p>
      </div>
      <nav aria-label="Every page">
        {[
          ...DOORS.map(([title, doors]) => [title, doors.map(({ path, nav }) => [path, nav])] as const),
          ["Build", [["/docs", "Docs"], ["/docs/reference", "API reference"], ["/docs/mcp", "MCP server"], ["/docs/your-own-copy", "Run your own copy"], ["/docs/errors", "Errors"], ["/docs/license", "License"], ["/llms.txt", "llms.txt"], ...(REPO ? [[REPO, "Code on GitHub"] as const] : [])]] as const,
        ].map(([title, links]) => (
          <div key={title}>
            <h2>{title}</h2>
            <ul>
              {links.map(([to, name]) => (
                <li key={to}>
                  <a href={to}>{name}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  </footer>
);

/** The first screen. `beside` stands right of the words, and `children` under them over the full width. `more` is a second link beside the button. */
export const Opening = ({ title, lead, more, beside, children }: { title: ReactNode; lead: ReactNode; more?: [to: string, name: string]; beside?: ReactNode; children?: ReactNode }) => (
  <section className={beside ? "open field beside" : "open field"}>
    <div className="wrap">
      <div className="words">
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
        <p className="go">
          <Start />
          {more && (
            <a className="button" href={more[0]}>
              {more[1]}
            </a>
          )}
        </p>
      </div>
      {beside && <div className="besides">{beside}</div>}
    </div>
    {children}
  </section>
);

/** The end of a page: one sentence, the button, and where to go next. */
export const End = ({ title, says, next }: { title: ReactNode; says: ReactNode; next: string[] }) => (
  <section className="end field">
    <div className="wrap">
      <div>
        <h2>{title}</h2>
        <p>{says}</p>
        <p className="go">
          <Start />
        </p>
        {!BUTTON && <p className="soon">The code isn't public yet. For now, the button opens a page with what you'll need and every step.</p>}
      </div>
      <nav aria-label="Read next">
        <ul>
          {next.map((path) => (
            <li key={path}>
              <Door path={path} />
            </li>
          ))}
        </ul>
      </nav>
    </div>
  </section>
);

/** One line of code. A line that is too long wraps between two fields, and what wraps is indented. */
export const Line = ({ children }: { children: ReactNode }) => (
  <span className="line">
    {children}
    {"\n"}
  </span>
);
/** Lines of code, with the values that matter between ** marks. */
export const Marked = ({ children }: { children: string }) =>
  children.split("\n").map((line, i) => (
    <Line key={i}>
      {fieldsOf(line).map((field, i) => (
        <span key={i} className="one">
          {field.map(([text, matters], i) => (matters ? <b key={i}>{text}</b> : text))}
        </span>
      ))}
    </Line>
  ));
/** A block of code under its name. A value that is no text stands as JSON. */
export const Sample = ({ what, children, id }: { what: string; children: unknown; id?: string }) => (
  <figure className="sample">
    <figcaption>{what}</figcaption>
    <pre id={id}>
      <Marked>{typeof children === "string" ? children : pretty(children)}</Marked>
    </pre>
  </figure>
);

/** The whole page. */
export const Shown = ({ show: { path, nav = doorOf(path).nav, title, description, sky, body, files = [], made } }: { show: Show }) => {
  return (
    <html lang="en">
      <Head title={title} description={description} path={path} hidden={path === LIST.at && !LIST.open} css="/site.css">
        {files.map((file) => (file.endsWith(".css") ? <link key={file} rel="stylesheet" href={`/${file}`} /> : <script key={file} type="module" src={`/${file}`} />))}
        <Data of={{ "@type": "BreadcrumbList", itemListElement: [["ScoreRoost", "/"], [nav, path]].map(([name, to], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${SITE}${to}` })) }} />
      </Head>
      <body className={sky}>
        <a className="skip" href="#content">
          Skip to content
        </a>
        <Eggs />
        <Bar at={path} />
        <main id="content">{body}</main>
        <Foot made={made} />
      </body>
    </html>
  );
};
