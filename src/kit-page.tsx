import { type ReactNode, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Bars, Lines } from "./chart";
import { Frame, To } from "./shell";
import { SIGN } from "./signs";
import { tell } from "./tell";
import {
  Ask, Button, Check, Code, Copy, Empty, Field, Figure, Fold, Fresh, Go, Id, LastCame, Loaded, Logo, Meter, Named, Num, Page, Part,
  Pick, Picks, Signed, Stage, State, Steps, Suggest, Switch, Tag, Trouble, ViewLinks, When, Wire, Wrong,
} from "./ui";
import { SaveRow } from "./unsaved";
import type { View } from "./views";
import { languageName } from "./message-draft";

/*
 * Every control of the app in each of its states, at /kit. For who builds the app, to look at them side by side, with a pointer,
 * with the keyboard only, on a narrow window and with less motion. Only `vite dev` has this page: src/main.tsx loads it behind
 * `import.meta.env.DEV`. All names and numbers here are made up. A new control of src/ui.tsx gets its states here.
 */

const Row = ({ children }: { children: ReactNode }) => <div className="row">{children}</div>;
const TONGUES = ["en", "de", "fr", "es", "it", "pt", "nl", "pl", "sv", "da", "fi", "tr", "ja", "ko"];
const OFFLINE = { code: "offline", message: "We cannot reach ScoreRoost. Check your connection and try again." };

/** A button that goes through busy and ends, so that its movement can be seen. */
function Try({ fails, children }: { fails?: boolean; children: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const press = () => {
    clearTimeout(timer.current);
    setBusy(true);
    setFailed(false);
    timer.current = setTimeout(() => (setBusy(false), setFailed(!!fails)), 1500);
  };
  return <Button kind="main" busy={busy} failed={failed} onClick={press}>{children}</Button>;
}

function Buttons() {
  return (
    <Part title="Buttons" id="buttons">
      <Row>
        <Button>Save</Button>
        <Button kind="main">Make a board</Button>
        <Button kind="plain">Cancel</Button>
        <Button kind="danger">Delete</Button>
        <Button kind="danger sure">Delete for good</Button>
        <Button icon="arrows-clockwise">Try again</Button>
        <Button kind="plain" icon="x" aria-label="Close" />
        <Go to="/kit">A link that looks like a button</Go>
      </Row>
      <Row>
        <Button disabled>Disabled</Button>
        <Button kind="main" disabled>Disabled</Button>
        <Button kind="plain" disabled>Disabled</Button>
        <Button kind="danger" disabled>Disabled</Button>
      </Row>
      <Row>
        <Button busy>Busy</Button>
        <Button kind="main" busy>Busy</Button>
        <Button busy={false} failed>Save</Button>
        <Try>Save, and it works</Try>
        <Try fails>Save, and it fails</Try>
      </Row>
    </Part>
  );
}

function Fields() {
  const [empty, setEmpty] = useState("");
  const [filled, setFilled] = useState("Night of the owls");
  const [wrong, setWrong] = useState("high-score");
  const [long, setLong] = useState("Two lines of text.\nThe second one.");
  const [many, setMany] = useState("40");
  const [event, setEvent] = useState("");
  return (
    <Part title="Fields" id="fields">
      <div className="stack">
        <Field label="Empty, with a hint" hint="The name that players see." placeholder="Night of the owls" value={empty} onChange={setEmpty} />
        <Field label="Filled" value={filled} onChange={setFilled} />
        <Field label="Wrong" value={wrong} onChange={setWrong} wrong={wrong === "high-score" ? "Another board has this key." : undefined} />
        <Field label="Disabled" value="Locked while the board has results" onChange={() => {}} disabled />
        <Field label="Several lines" rows={3} value={long} onChange={setLong} />
        <Num label="A whole number" least={1} most={100} value={many} onChange={setMany} />
        <Suggest label="With a list of what fits" value={event} onChange={setEvent} choices={[{ value: "win", about: "A player won a round" }, { value: "lose", about: "A player lost a round" }, { value: "open", about: "The game was opened" }]} />
        <Wrong>Something here needs another look.</Wrong>
      </div>
    </Part>
  );
}

function Choices() {
  const [look, setLook] = useState<"day" | "week" | "month">("week");
  const [tongue, setTongue] = useState("en");
  const [mode, setMode] = useState<"best" | "total">("best");
  const [days, setDays] = useState<string[]>(["mo", "th"]);
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(true);
  return (
    <Part title="Choices" id="choices">
      <div className="stack">
        <Pick label="One of a few" hint="A row of short words." value={look} onChange={setLook} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month", disabled: true }]} />
        <Pick label="One of many" hint="A menu, when a row would be too long." value={tongue} onChange={setTongue} options={TONGUES.map((value) => ({ value, label: languageName(value) }))} />
        <Pick label="One of a few, each with a sentence" value={mode} onChange={setMode} options={[{ value: "best", label: "Best score", about: "Each player keeps their best one." }, { value: "total", label: "Total", about: "All scores of a player add up." }]} />
        <Picks label="Any of a few, 3 at most" most={3} value={days} onChange={setDays} options={[{ value: "mo", label: "Mo", says: "Monday" }, { value: "tu", label: "Tu", says: "Tuesday" }, { value: "th", label: "Th", says: "Thursday" }, { value: "sa", label: "Sa", says: "Saturday" }]} />
        <div>
          <Check label="A box with a tick" about="With a sentence about it." checked={checked} onChange={setChecked} />
          <Check label="Not ticked" checked={false} onChange={() => {}} />
          <Check label="Disabled" checked disabled onChange={() => {}} />
        </div>
        <Switch label="A switch, which works at once" checked={on} onChange={setOn} />
        <Switch label="Off" checked={false} onChange={() => {}} />
        <Switch label="Disabled" checked disabled onChange={() => {}} />
      </div>
    </Part>
  );
}

function Questions() {
  // `/kit?ask` opens the question at once, for a look at it and for the test of this page.
  const [params] = useSearchParams();
  const [asked, setAsked] = useState<"delete" | "rename" | undefined>(params.has("ask") ? "delete" : undefined);
  const none = () => setAsked(undefined);
  return (
    <Part title="Questions and messages" id="questions">
      <Row>
        <Button kind="danger" onClick={() => setAsked("delete")}>Ask before a delete</Button>
        <Button onClick={() => setAsked("rename")}>Ask about a small change</Button>
        <Button onClick={() => tell("The board is saved.")}>Show a message</Button>
        <Button onClick={() => tell("The board was not saved. Try again.", undefined, "bad")}>Show what went wrong</Button>
        <Button onClick={() => tell("The quest is off.", { label: "Undo", run: () => tell("The quest is on again.") })}>Show a message with Undo</Button>
      </Row>
      {asked === "delete" && (
        <Ask title="Delete this board?" yes="Delete the board" typed="owls" onYes={none} onNo={none}>
          <p>Its results go with it. This cannot be undone.</p>
        </Ask>
      )}
      {asked === "rename" && (
        <Ask title="Change the name?" yes="Change it" calm onYes={none} onNo={none}>
          <p>Players see the new name at once.</p>
        </Ask>
      )}
    </Part>
  );
}

function Marks() {
  const [n, setN] = useState(1234);
  return (
    <Part title="Marks and figures" id="marks">
      <Row>
        <State is="good">live</State>
        <State is="warn">near a limit</State>
        <State is="bad">suspended</State>
        <State is="none">off</State>
        <State is="wait">waiting</State>
        <Tag>TEST</Tag>
        <Signed of="owner">Owner</Signed>
        <Named name="Calm Wren" tag={12} label="Calm Wren#12" />
        <Logo of={{ id: "kit", name: "Night Owl", logo: null }} />
        <Logo of={{ id: "kit", name: "Night Owl", logo: "own:3" }} size={40} />
      </Row>
      <Row>
        <Id>app_7Qm2ZfK9</Id>
        <Copy text="made up" what="the text" square />
        <span>Saved <When time={Date.now() - 2 * 3_600_000} /></span>
        <span>Last event <LastCame time={new Date(Date.now() - 3 * 86_400_000).toISOString()} /></span>
        <Figure n={n} />
        <Button onClick={() => setN(n + 87)}>Add 87</Button>
        <Button onClick={() => setN(n - 87)}>Take 87 away</Button>
      </Row>
      <Code what="the request">{`POST /v1/events\n{ "player": "p-1", "action": "win" }`}</Code>
      <Row>
        <Wire at={0.3} />
        <Wire at={0.8} lit />
        <Steps done={2} of={5} />
        <Steps done={5} of={5} />
        <Steps done={20} of={100} />
        <Meter at={0.6} />
      </Row>
    </Part>
  );
}

const PLAYERS = [
  { name: "Calm Wren", score: "9,120", when: "today" },
  { name: "Bold Heron", score: "8,745", when: "yesterday" },
  { name: "Quiet Lark", score: "6,002", when: "3 days ago" },
];

function Data() {
  return (
    <Part title="Tables and panels" id="data">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col" className="n">Score</th>
            <th scope="col">Last played</th>
          </tr>
        </thead>
        <tbody>
          {PLAYERS.map(({ name, score, when }) => (
            <tr key={name}>
              <td data-name="Player">{name}</td>
              <td data-name="Score" className="n">{score}</td>
              <td data-name="Last played">{when}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Stage title="The Stage" sign="board" side={<span className="quiet small">one on a page at most</span>}>
        <p>What is live on a page, or what can be tried.</p>
        <Row>
          <Button kind="main">Play a round</Button>
          <Button>Start again</Button>
        </Row>
      </Stage>
      <Fresh title="Your new key" sign="key" onDone={() => {}}>
        <Code what="the key">made_up_key_of_the_kit</Code>
      </Fresh>
    </Part>
  );
}

function Waiting() {
  return (
    <Part title="Empty, loading and trouble" id="waiting">
      <Empty title="No boards yet" sign="board">
        <p>A board ranks your players by one score.</p>
      </Empty>
      <Loaded from={{ reload: () => {} }} height="6rem">{() => null}</Loaded>
      <Loaded from={{ problem: OFFLINE, reload: () => {} }}>{() => null}</Loaded>
      <Trouble problem={{ code: "no_app", message: "There is no app here." }} />
    </Part>
  );
}

const KIT_VIEWS: View[] = [["", "Settings", "appSettings"], ["one", "Players", "players"], ["two", "Privacy", "locked"]].map(([at, label, sign]) => ({ at: at!, label: label!, sign: sign as View["sign"], also: "" }));
function Places() {
  const [now, setNow] = useState("");
  const [name, setName] = useState("Tidewake");
  return (
    <Part title="Views, folds and a form that is not saved" id="views">
      <div onClickCapture={(e) => { const at = [...e.currentTarget.querySelectorAll("a")].indexOf((e.target as Element).closest("a")!); if (at >= 0) (e.preventDefault(), setNow(KIT_VIEWS[at]!.at)); }}>
        <ViewLinks label="Example" views={KIT_VIEWS} now={now} to={() => "/kit"} of={{ one: 12 }} />
      </div>
      <Fold title="How this works"><p className="quiet">One line that opens, for what most people read once.</p></Fold>
      <form className="stack" onSubmit={(e) => e.preventDefault()}>
        <Field label="Name" value={name} onChange={setName} />
        <SaveRow dirty={name !== "Tidewake"} busy={false} failed={false} onUndo={() => setName("Tidewake")}>Save the name</SaveRow>
      </form>
    </Part>
  );
}

const DAYS = [1, 2, 3, 4, 5, 6, 7];
function Charts() {
  return (
    <Part title="Charts" id="charts">
      <Bars what="Players per day" names={["Day", "Returning", "New"]} parts={["Returning", "New"]} bars={DAYS.map((day) => ({ name: `day ${day}`, value: day * 7 + 10, part: day * 4, about: `${day * 7 + 10} players`, cells: [`${day * 4}`, `${day * 3 + 10}`] }))} />
      <Lines what="Players who come back" days={DAYS} lines={[{ name: "Came back", values: [40, 31, 28, 22, 21, 19, 18] }, { name: "Played a second round", values: [62, 55, 49, 44, 40, 38, 37] }]} />
    </Part>
  );
}

export default function KitPage() {
  return (
    <Frame home="/kit" places={[]} pages={<ul><li><To to="/kit" icon={SIGN.app} end>Every control</To></li></ul>} last={<To to="/app" icon={SIGN.account}>Your apps</To>}>
      <Page title="Every control" about="Each control of the app in each of its states, with made-up data. Only vite dev has this page.">
        <Buttons />
        <Fields />
        <Choices />
        <Questions />
        <Marks />
        <Data />
        <Waiting />
        <Places />
        <Charts />
      </Page>
    </Frame>
  );
}
