import { BOARD, REPO } from "../../worker/website";
import { End, Opening, type Show } from "./frame";

/* /progress: the public board of our work, in a frame from KanbanMCP, which we make too. Only this page may load that frame (headersOf in scripts/site.tsx), and site/notice.tsx says what it loads. */

/** KanbanMCP's own logo: its mark, and its name in capitals. The colors are theirs, so they stand in the drawing and are no tokens of ours. */
const KanbanMCP = () => (
    <svg className="kanbanmcp" viewBox="0 0 292 64" width="128" height="28" aria-hidden="true">
      {[6.45, 23.95, 41.45].map((x) => (
        <rect key={x} x={x} y="5" width="16.1" height="54" rx="2" fill="#1b2027" stroke="#2a323c" strokeWidth=".8" />
      ))}
      <path fill="#c4ccd6" d="M9.45 7.2h10.1a1.7 1.7 0 0 1 1.7 1.7v46.2a1.7 1.7 0 0 1-1.7 1.7H9.45a1.7 1.7 0 0 1-1.7-1.7V8.9a1.7 1.7 0 0 1 1.7-1.7ZM44.45 7.2h10.1a1.7 1.7 0 0 1 1.7 1.7v8a1.7 1.7 0 0 1-1.7 1.7h-10.1a1.7 1.7 0 0 1-1.7-1.7v-8a1.7 1.7 0 0 1 1.7-1.7ZM44.45 34.4h10.1a1.7 1.7 0 0 1 1.7 1.7v19a1.7 1.7 0 0 1-1.7 1.7h-10.1a1.7 1.7 0 0 1-1.7-1.7v-19a1.7 1.7 0 0 1 1.7-1.7Z" />
      <rect x="25.25" y="21" width="13.5" height="11" rx="1.7" fill="#ffb000" />
      <text x="82" y="43" textLength="206" fill="#ecf0f4">
        KANBAN<tspan fill="#ffb000">MCP</tspan>
      </text>
    </svg>
);

const Live = () => (
  <figure className="live wrap" id="board">
    <iframe src={BOARD.frame} title="The ScoreRoost board on KanbanMCP" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="strict-origin-when-cross-origin" />
    <figcaption>
      <a href={`${BOARD.host}/`} aria-label="KanbanMCP">
        <KanbanMCP />
      </a>
      <span>Press a card to read it.</span>
      <a className="alone" href={BOARD.page}>
        Open the board on its own page
      </a>
    </figcaption>
  </figure>
);

export const progress: Show = {
  path: "/progress",
  title: "What we're building | ScoreRoost",
  description: "The live board behind ScoreRoost. See what's next, what we work on now and what's done, card by card.",
  sky: "night",
  files: ["progress.css"],
  made: false,
  body: (
    <>
      <Opening title="Watch us build it" lead="This is the board we work from. You can see what's next, what's being checked and everything that's done.">
        <Live />
      </Opening>
      <section className="part wrap">
        <div className="split">
          <div>
            <h2>People and agents, one board</h2>
            <p>The board runs on KanbanMCP. We make that too, and we build ScoreRoost with it every day.</p>
            <p>
              <a className="button" href={`${BOARD.host}/`}>
                See KanbanMCP
              </a>
            </p>
          </div>
          <ul className="turns">
            <li>
              <h3>A person or an agent writes a card</h3>
              <p>It says what's wrong, what to do and how to test it.</p>
            </li>
            <li>
              <h3>An agent claims it over MCP</h3>
              <p>The card shows who works on it, so nobody does the same work twice.</p>
            </li>
            <li>
              <h3>It hands the work back</h3>
              <p>The card then says what changed, how it was checked and what's still open.</p>
            </li>
          </ul>
        </div>
      </section>
      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Missing something?</h2>
          </div>
          <div className="ask-us">
            <p>Open an issue on GitHub, or write to us. If we build it, you'll see it move across the board.</p>
            <p>
              <a className="button" href={REPO}>
                ScoreRoost on GitHub
              </a>{" "}
              <a className="button" href="/contact">
                Write to us
              </a>
            </p>
          </div>
        </div>
      </section>
      <End title="Try what's done" says="Put a copy in your own Cloudflare account, and connect your game to it." next={["/features", "/why", "/deploy"]} />
    </>
  ),
};
