import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import type { PublicKeyLine, Rewards } from "../worker/contract";
import { isQuest } from "../worker/goal-words";
import { GROW, LOOKS, SHOWS } from "../worker/looks";
import { useApp } from "./app";
import { useData } from "./api";
import "./boards.css";
import { go } from "./motion";
import { LOGO_HEIGHT, boardHeight, progressHeight } from "./places";
import { SIGN, type Thing } from "./signs";
import { tell } from "./tell";
import { Button, Check, Code, Empty, Field, Go, Loaded, Num, Page, Part, Pick, Picks, Stage, wrongNumber } from "./ui";

export const HEX = /^[0-9a-fA-F]{6}$/;
/** As the embed takes it: 6 hex digits without #. A person may well type the #. */
export const hexIn = (text: string) => text.trim().replace(/^#/, "");
const escaped = (text: string) => text.replace(/[&"<>]/g, (sign) => `&#${sign.charCodeAt(0)};`);

/** A color as text, or from the picker of the browser behind the swatch. The swatch of an empty one shows ours. */
export function Color({ label, value, ours, onChange }: { label: string; value: string; ours: string[]; onChange: (value: string) => void }) {
  const color = hexIn(value);
  const [first, last] = HEX.test(color) ? [color, color] : [ours[0]!, ours.at(-1)!];
  return (
    <div className="color">
      <Field label={label} className="mono" placeholder={ours.join(" or ")} value={value} onChange={onChange} maxLength={7} autoComplete="off" spellCheck={false} wrong={color && !HEX.test(color) ? "Write 6 hex digits, such as 1a2b3c." : undefined} />
      <label className="swatch" title={`Pick the color: ${label}`} style={{ background: `linear-gradient(135deg, #${first} 50%, #${last} 50%)` }}>
        <input type="color" aria-label={`Pick the color: ${label}`} value={`#${first.toLowerCase()}`} onChange={(e) => onChange(e.target.value.slice(1))} />
      </label>
    </div>
  );
}

/** How a public board goes into the developer's own page: the lines to paste, and our own embed as a preview. */
export function Share() {
  const { app, at } = useApp();
  const { board: key } = useParams();
  const board = app.boards.find((one) => one.key === key);
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  const back = `/app/${app.id}/boards/${key}`;
  if (board?.creations)
    return (
      <Page title="Share">
        <p className="quiet">A board with a list for each creation has no frame. Your game reads each list with <code>creation</code>.</p>
        <div><Go to={back}>See the board</Go></div>
      </Page>
    );
  if (!board?.public)
    return (
      <Page title="Share">
        <p className="quiet">Only a public board can be shown on another page. {board ? "Turn on “Public” in its settings first." : "This app has no board with that key."}</p>
        <div>
          <Go to={board && app.may.boards ? `${back}/edit` : `/app/${app.id}/boards`}>{board && app.may.boards ? "Change the board" : "See the boards"}</Go>
        </div>
      </Page>
    );
  return (
    <Page title={`Share ${board.title}`} about="Put the board, its teams or a player’s own progress on your website. Visitors see public or made-up names, and no player IDs." action={<Go to={back} icon="arrow-left">Back to the board</Go>}>
      {board.page ? (
        <Part sign="browser" title="A page with a link">
          <p className="quiet">Anyone with this link can open the board. It works until you turn “A page with a link” off in the settings of the board.</p>
          <Code what="the link" wrap>{`${location.origin}/b/${app.id}/${board.key}`}</Code>
          <p>
            <a href={`/b/${app.id}/${board.key}`} target="_blank" rel="noopener">
              Open the page in a new tab
            </a>
          </p>
        </Part>
      ) : (
        <Part sign="browser" title="A page with a link">
          <p className="quiet">This board can have its own page, with a link you can send to anyone. You need no website and no public key for it. It's off now.</p>
          {app.may.boards && app.may.manage ? (
            <div><Go to={`${back}/edit`}>Turn it on in the board's settings</Go></div>
          ) : (
            <p className="quiet">An owner or an admin of {app.workspace.name} can turn it on.</p>
          )}
        </Part>
      )}
      <h2>Put it on your own website</h2>
      <Loaded from={keys} height="24rem">
        {({ keys }) => {
          const live = keys.filter(({ revoked }) => revoked === null);
          return live.length ? (
            <Lines board={board} keys={live} />
          ) : (
            <Empty sign="key" title="A public key first">
              <p className="quiet">The lines name the app with a public key, and the key names the websites that may show it.</p>
              {app.may.manage ? (
                <Go to={`/app/${app.id}/keys/public`} kind="main" icon="key">
                  Make a public key
                </Go>
              ) : (
                <p className="quiet">An owner or an admin of {app.workspace.name} can make one.</p>
              )}
            </Empty>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** The frames that this page can make. Each has an address after the public key, and says below which settings it takes. */
type Frame = "board" | "teams" | "progress";
const FRAMES: { value: Frame; label: string; sign: Thing }[] = [
  { value: "board", label: "This board", sign: "board" },
  { value: "teams", label: "Its teams", sign: "team" }, // Only for a board that counts for teams.
  { value: "progress", label: "A player’s progress", sign: "player" },
];

type Shown = (typeof SHOWS)[number];
/** What an address without settings has. */
const START = { look: "dark" as "dark" | "light" | "auto", font: "ours", bg: "", text: "", accent: "", radius: "6", rows: "10", title: true, logo: false, show: [...SHOWS] as Shown[] };
type Settings = typeof START;

/** The settings of an address. What is as at the start, or not right yet, stays out. */
function addressOf(frame: Frame, set: Settings) {
  const query = new URLSearchParams();
  for (const name of ["look", "font"] as const) if (set[name] !== START[name]) query.set(name, set[name]);
  for (const name of ["bg", "text", "accent"] as const) if (HEX.test(hexIn(set[name]))) query.set(name, hexIn(set[name]).toLowerCase());
  if (!wrongNumber(set.radius, 0, 24) && Number(set.radius) !== 6) query.set("radius", set.radius.trim());
  if (set.logo) query.set("logo", "1");
  if (frame !== "progress") {
    if (frame === "teams") query.set("teams", "1");
    if (!wrongNumber(set.rows, 3, 20) && Number(set.rows) !== 10) query.set("rows", set.rows.trim());
    if (!set.title) query.set("title", "0");
  } else if (set.show.length < SHOWS.length) query.set("show", SHOWS.filter((part) => set.show.includes(part)).join());
  return query;
}
const withQuery = (path: string, query: URLSearchParams) => (query.size ? `${path}?${query}`.replaceAll("%2C", ",") : path);

/** Our own frame, as high as it says. The page of a developer listens in the same way: GROW in worker/looks.ts. */
function Preview({ src, title, height, wide }: { src: string; title: string; height: number; wide: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [tall, setTall] = useState(height);
  useEffect(() => {
    const hear = ({ origin, source, data }: MessageEvent) => origin === location.origin && source === frame.current?.contentWindow && Number.isInteger(data) && setTall(data);
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, []);
  // It waits until the person stops typing, or it would load for every letter.
  const [shown, setShown] = useState(src);
  useEffect(() => {
    const timer = setTimeout(() => setShown(src), 300);
    return () => clearTimeout(timer);
  }, [src]);
  return (
    <div className="screen">
      <iframe key={shown} ref={frame} src={shown} title={title} className={wide ? "wide" : undefined} style={{ height: tall }} onLoad={(e) => go(e.currentTarget, { opacity: [0, 1] }, "turn")} />
    </div>
  );
}

function Lines({ board, keys }: { board: { key: string; title: string; banner: string | null; teams?: boolean }; keys: PublicKeyLine[] }) {
  const { app, at } = useApp();
  const [chosen, setChosen] = useState(keys[0]!.key);
  const [frame, setFrame] = useState<Frame>("board");
  const [set, setSet] = useState(START);
  const [wide, setWide] = useState(() => innerWidth >= 960);
  const [visitor, setVisitor] = useState<"dark" | "light">("dark");
  const setup = useData<Rewards>(`${at}/setup`);
  const key = keys.find((one) => one.key === chosen) ?? keys[0]!;
  const change = (more: Partial<Settings>) => setSet((old) => ({ ...old, ...more }));

  const path = `/embed/${key.key}/${frame === "progress" ? "+me" : board.key}`;
  const src = withQuery(path, addressOf(frame, set));
  // The preview shows one side of `auto`. The progress has no player here, so it shows a sample.
  const seen = addressOf(frame, set.look === "auto" ? { ...set, look: visitor } : set);
  if (frame === "progress") seen.set("sample", "1");
  const has = (part: Shown) => set.show.includes(part);
  const { streaks = [], currencies = [], goals = [] } = setup.data ?? {};
  const height =
    (set.logo ? LOGO_HEIGHT : 0) +
    (frame !== "progress"
      ? boardHeight(wrongNumber(set.rows, 3, 20) ? 10 : Number(set.rows), set.title, !!board.banner)
      : progressHeight({ streaks: has("streaks") ? streaks : [], currencies: has("levels") ? currencies : [], goals: goals.filter((goal) => has(isQuest(goal) ? "quests" : "achievements")) }));
  const title = { board: board.title, teams: `Teams of ${board.title}`, progress: "Your progress" }[frame];
  const ours = (color: keyof (typeof LOOKS)["dark"]) => (set.look === "auto" ? [LOOKS.dark[color], LOOKS.light[color]] : [LOOKS[set.look][color]]);

  const startAgain = () => {
    if (JSON.stringify(set) === JSON.stringify(START)) return;
    setSet(START);
    tell("The settings are as at the start.", { label: "Undo", run: () => setSet(set) });
  };

  return (
    <>
      <Pick label="What to embed" value={frame} onChange={setFrame} options={FRAMES.filter(({ value }) => value !== "teams" || board.teams)} />
      <div className="share">
        <Stage
          sign="viewer"
          title="As your page shows it"
          side={<Pick label="Width of the preview" hideLabel value={wide ? "desktop" : "phone"} onChange={(value) => setWide(value === "desktop")} options={[{ value: "phone", label: "Phone" }, { value: "desktop", label: "Desktop" }]} />}
        >
          {set.look === "auto" && <Pick label="A visitor whose device is" value={visitor} onChange={setVisitor} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />}
          <Preview src={withQuery(path, seen)} title={`Preview of ${title}`} height={height} wide={wide} />
          {frame === "progress" && <p className="quiet small">This is sample progress. Each of your players sees their own.</p>}
        </Stage>
        <div className="stack wide">
          <Pick label="Look" hint="Auto follows the light or dark setting of each visitor." value={set.look} onChange={(look) => change({ look })} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "auto", label: "Auto" }]} />
          {frame !== "progress" ? (
            <>
              <Num label="Rows, 3 to 20" least={3} most={20} value={set.rows} onChange={(rows) => change({ rows })} />
              <Check label="Show the title of the board" checked={set.title} onChange={(title) => change({ title })} />
            </>
          ) : (
            <Picks
              label="Parts"
              hint="One at least."
              value={set.show}
              onChange={(show) => show.length && change({ show })}
              options={SHOWS.map((part) => ({ value: part, label: part[0]!.toUpperCase() + part.slice(1), says: `Show ${part}` }))}
            />
          )}
          <Check label="Show the logo of the app" about={app.logo ? undefined : "This app has no logo yet."} disabled={!app.logo} checked={set.logo} onChange={(logo) => change({ logo })} />
          <details className="more">
            <summary>Colors, font and corners</summary>
            <div className="stack">
              <fieldset className="field">
                <legend>Colors</legend>
                <p className="hint">Leave one empty for the look’s own. A color that could not be read on the background gives way.</p>
                <div className="stack">
                  <Color label="Background" value={set.bg} ours={ours("bg")} onChange={(bg) => change({ bg })} />
                  <Color label="Text" value={set.text} ours={ours("text")} onChange={(text) => change({ text })} />
                  <Color label="Accent" value={set.accent} ours={ours("accent")} onChange={(accent) => change({ accent })} />
                </div>
              </fieldset>
              <Pick label="Font" value={set.font} onChange={(font) => change({ font })} options={[{ value: "ours", label: "Ours" }, { value: "system", label: "System" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }]} />
              <Num label="Corner radius, 0 to 24" optional least={0} most={24} value={set.radius} onChange={(radius) => change({ radius })} />
            </div>
          </details>
          <div>
            <Button icon={SIGN.again} onClick={startAgain}>Start again</Button>
          </div>
        </div>
      </div>
      <Part sign="share" title="Lines for your page">
        {keys.length > 1 && <Pick label="Public key" value={key.key} onChange={setChosen} options={keys.map((one) => ({ value: one.key, label: one.name, about: one.origins.join(", ") || "No website yet." }))} />}
        <p className="quiet">
          {key.origins.length ? (
            <>
              The websites of this key may show it: <span className="mono long">{key.origins.join(", ")}</span>.
            </>
          ) : (
            "This key has no website, so no page but this one can show the frame yet."
          )}{" "}
          {app.may.manage && <Link to={`/app/${app.id}/keys/public`}>Change the websites</Link>}
        </p>
        <Code what="the lines" wrap>{`${GROW(location.origin)}
<iframe src="${location.origin}${src}"
  title="${escaped(title)}" width="100%" height="${height}"
  style="border:0" loading="lazy"></iframe>`}</Code>
        <p className="quiet small">The script gives each frame on the page its height, so one copy is enough. Without it the frame keeps the height in its line, and scrolls when it needs more.</p>
        <p className="quiet small">
          {{ board: "To show a player their own place,", teams: "To mark a player’s own team,", progress: "To show a player their progress," }[frame]} your server makes a <a href="/docs/player-tokens">player token</a>, and your page adds # and the token to the address.{frame === "progress" && " Days go by UTC."}{" "}
          <a href="/docs/embed">See every setting</a>.
        </p>
      </Part>
    </>
  );
}
