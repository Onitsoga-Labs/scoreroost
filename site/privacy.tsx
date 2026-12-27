import { forAdults } from "../worker/children";
import { listed } from "../worker/app-object/format";
import { ABOUT, FEATURES, type Feature, REFUSED_ONCE, NEED_WORDS, lineOf, needLine, noticeText, shortLine } from "../worker/consent";
import { Code, Json, type Page, T, sample } from "./layout";

/* What each feature needs from players. All of it comes from worker/consent.ts, which the MCP server and the pages of the app read too. */

const NEEDED = ["ask", "object", "notice", "nothing"] as const;
const Lines = ({ of }: { of: Feature[] }) => (
  <ul className="points">
    {of.map((name) => (
      <li key={name}>
        <b>
          <a href={lineOf(name).docs}>{lineOf(name).name}</a>:
        </b>{" "}
        <T>{shortLine(name)}</T>
      </li>
    ))}
  </ul>
);
const Points = ({ of }: { of: string[] }) => (
  <ul className="points">
    {of.map((line) => (
      <li key={line}>
        <T>{line}</T>
      </li>
    ))}
  </ul>
);
const Told = ({ children }: { children: string }) => (
  <p>
    <T>{children}</T>
  </p>
);

export const privacy: Page = {
  path: "/docs/privacy",
  nav: "Privacy and consent",
  title: "Privacy and player consent | ScoreRoost docs",
  description: "See which features need a yes from your players, which need a line in your privacy notice, and copy the question and the text for both.",
  body: (
    <>
      <h1>Know what to ask your players</h1>
      <p>See what each feature needs from your players under privacy laws such as the GDPR, copy the text for your notice, and look up what to do when a player asks for their data.</p>
      <h2 id="banner">Do I need a banner?</h2>
      <Told>{ABOUT.banner}</Told>
      <ul className="points">
        {FEATURES.filter((name) => lineOf(name).needs === "ask").map((name) => (
          <li key={name}>{lineOf(name).name}</li>
        ))}
      </ul>
      <Told>{ABOUT.others}</Told>

      <h2 id="ask">Ask before you count opens</h2>
      <p>
        <T>{needLine("opens")}</T> This code sends nothing until you call <code>countOpen(true)</code>. For Unity, Godot and your own server, see <a href="/docs/stats#opens">player analytics</a>.
      </p>
      <Code what="Your game">{sample("stats", 0)}</Code>
      <Told>{ABOUT.tool}</Told>
      <p>Otherwise, add this question to your page, and the code below it after the code above.</p>
      <Code what="Your page">{sample("stats", 0, "html")}</Code>
      <Code what="Your game">{sample("stats", 1)}</Code>
      <Told>{ABOUT.both}</Told>
      <Told>{ABOUT.signal}</Told>
      <Told>{ABOUT.shares}</Told>

      <h2 id="unique-visitors">Count unique visitors</h2>
      <p>
        You already get active, new and returning players without this, from your events. <T>{ABOUT.visitors}</T>
      </p>
      <Json what="POST /v1/setup">{{ unique_visitors: true, privacy_url: "https://game.example/privacy" }}</Json>
      <Code what="Your page">{sample("privacy", 0, "html")}</Code>
      <Told>{ABOUT.kept}</Told>
      <Told>{ABOUT.number}</Told>
      <Told>{ABOUT.off}</Told>

      <h2 id="notice">Write your privacy notice</h2>
      <p>Start from this text. Keep the sentences for what your game does, and fill in the square brackets. It's a start and not legal advice.</p>
      <Code what="Your privacy notice" prose>{noticeText(FEATURES)}</Code>
      <p>
        Then save its address as <code>privacy_url</code> in the setup of the app. The pages of its boards and its score cards link to it.
      </p>

      <h2 id="list">What each feature needs</h2>
      {NEEDED.map((needs) => (
        <section key={needs}>
          <h3>{NEED_WORDS[needs]}</h3>
          {needs === "ask" && <p>A child's own yes may not count. Ask a parent, or leave the feature off.</p>}
          <Lines of={FEATURES.filter((name) => lineOf(name).needs === needs)} />
        </section>
      ))}

      <h2 id="requests">When a player asks about their data</h2>
      <Told>{ABOUT.yours}</Told>
      <Told>{ABOUT.requests}</Told>
      <Points of={ABOUT.rights} />
      <Told>{ABOUT.always}</Told>
      <p>
        An owner or an admin can also find, export or delete a player on the Players page. <a href="/docs/players">Delete or export a player</a> has the details.
      </p>

      <h2 id="leak">If a key or data leaks</h2>
      <Points of={ABOUT.leak} />
      <p>
        If the keys of the copy itself leaked, <a href="/docs/your-own-copy#safe">this part</a> says which one you can replace and what that costs your players.
      </p>

      <h2 id="cloudflare">What Cloudflare sees and can add</h2>
      <Told>{ABOUT.eu}</Told>
      <Points of={ABOUT.cloudflare} />
      <Told>{ABOUT.browser}</Told>

      <h2 id="children">Games made for children</h2>
      <p>
        {forAdults()} {ABOUT.mark} You answer the question in <a href="/docs/profile">the profile</a>.
      </p>
      <Told>{ABOUT.children}</Told>

      <h2 id="open">What a lawyer has to confirm</h2>
      <ul className="points">
        <li>{ABOUT.counting}</li>
        <li>{ABOUT.stores}</li>
        {FEATURES.flatMap((name) => {
          const { open, name: title } = lineOf(name);
          return open ? [<li key={name}><b>{title}:</b> {open}</li>] : [];
        })}
      </ul>

      <h2 id="agents">What your agent does</h2>
      <p>
        An agent that is connected to your copy reads the same list. When it wants to turn on {listed(REFUSED_ONCE, "or")}, the call is refused until it says that you agreed, and the refusal tells it to ask you. Push also needs a connection that you let manage everything. An agent can still claim a yes that you never gave, and the <a href="/docs/your-own-copy#changes">change log</a> then says that it claimed one. A script with a secret key is not refused: the response of the setup says in <code>needs</code> what to do.
      </p>
    </>
  ),
};
