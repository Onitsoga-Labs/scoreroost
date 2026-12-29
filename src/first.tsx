import { useRef, useState } from "react";
import { Link } from "react-router";
import type { BoardLine, Saved } from "../worker/contract";
import { Sample, SendAction, useApp } from "./app";
import { api, useAct } from "./api";
import { STARTS, keyFrom } from "./boards";
import { makeKey } from "./make-key";
import { useMe } from "./shell";
import { Button, Code, Icon, Part, Pick, Signed, State, Wrong, focusIt } from "./ui";

/** The way to the first event, on one page: a board, a key and a call, or the same through a coding agent. Each step ticks by itself, so a person can leave and come back. */
export function FirstSteps({ none, board, action }: { none: boolean; board?: BoardLine; action?: string }) {
  const { app, at, reload } = useApp();
  const { mcp } = useMe();
  const { may, workspace } = app;
  const live = app.keys.filter(({ works }) => works);
  const [start, setStart] = useState<keyof typeof STARTS>("high");
  const [windows, setWindows] = useState(false);
  const [key, setKey] = useState<string>(); // Only here, and only until the person leaves.
  const [moved, setMoved] = useState(false); // The keyboard goes along only after a press on this page.
  const make = useAct(async () => {
    const { title, rules } = STARTS[start];
    await api<Saved>(`${at}/boards`, { method: "POST", body: { boards: [{ key: keyFrom(title, app.boards), title, ...rules }], check: false } });
    setMoved(true);
    await reload();
    return title;
  }, (title) => `The board “${title}” is made.`);
  const made = useRef<Awaited<ReturnType<typeof makeKey>>>(undefined); // The same one goes out again after an answer that was lost, or a key would stay that nobody has.
  const addKey = useAct(async () => {
    // A name that no live key has.
    const taken = new Set(live.map(({ name }) => name));
    const names = ["my terminal", ...Array.from({ length: 9 }, (_, i) => `my terminal ${i + 2}`)];
    const { key, prefix, hash } = (made.current ??= await makeKey());
    await api(`${at}/keys`, { method: "POST", body: { name: names.find((name) => !taken.has(name))!, prefix, hash, kind: "full" } });
    made.current = undefined;
    setKey(key);
    setMoved(true);
    await reload();
  }, () => "The secret key is made. Copy it now, because it shows only once.");
  const ask = (what: string) => <p className="quiet">Your role in {workspace.name} does not allow this. Ask an owner or an admin to {what}.</p>;
  const done = [!!board || !!action, live.length > 0, !none];
  const next = done.indexOf(false);
  const step = (i: number) => ({ className: done[i] ? "done" : i === next ? "" : "later", "aria-current": i === next ? ("step" as const) : undefined });
  const title = (i: number, text: string) => (
    <>
      {done[i] && <Icon name="check-circle" />}
      <h3 tabIndex={-1} ref={moved && i === (key && !done[2] ? 1 : next) ? focusIt : undefined}>{text}{done[i] && <span className="sr">, done</span>}</h3>
    </>
  );
  return (
    <div className="ways">
      <Part title={none ? "Do it yourself" : "This app needs one more step"} side={<a className="to-agent" href="#agent"><Signed of="agent">Or let your coding agent do it</Signed></a>}>
        <ol className="steps">
          <li {...step(0)}>
            {title(0, board ? `“${board.title}” is your board` : action ? `A reward counts ${action}` : "Choose what to rank")}
            {!done[0] && (
              <div className="stack">
                {may.boards ? (
                  <>
                    <Pick label="What to rank" hideLabel value={start} onChange={setStart} options={Object.entries(STARTS).map(([value, { label, about }]) => ({ value: value as keyof typeof STARTS, label, about }))} />
                    {make.problem && <Wrong>{make.problem.message}</Wrong>}
                    <div className="row">
                      <Button kind="main" {...make.button} onClick={() => make.act()}>Make the board</Button>
                      <span className="quiet small">Its rules can change until the first result.</span>
                    </div>
                    <p className="quiet small">Something else? <Link to="boards/+new">Set every rule yourself</Link>, or <Link to="rewards">make a reward</Link> that counts what players do.</p>
                  </>
                ) : (
                  ask("make a board or a reward")
                )}
              </div>
            )}
          </li>
          <li {...step(1)}>
            {title(1, done[1] ? "This app has a secret key" : "Make a secret key")}
            {next >= 1 && (key || !done[1]) && (
              <div className="stack">
                {key ? (
                  <>
                    <p>Paste this into your terminal. It holds the key, and we cannot show it again.</p>
                    <Shell windows={windows} onChange={setWindows} />
                    <Code what="the line with the key" wrap>{keyLine(key, windows)}</Code>
                    <p className="quiet small">A terminal can keep this line in its history. Use this key for tries, and <Link to="keys">make another one</Link> for your live server.</p>
                  </>
                ) : may.manage ? (
                  <>
                    <p className="quiet">Your game's server uses it to send results. Keep it out of the browser and out of the app.</p>
                    {addKey.problem && <Wrong>{addKey.problem.message}</Wrong>}
                    <div><Button kind="main" icon="key" {...addKey.button} onClick={() => addKey.act()}>Make a secret key</Button></div>
                  </>
                ) : (
                  <p className="quiet">An owner or an admin of {workspace.name} can make one.</p>
                )}
              </div>
            )}
          </li>
          <li {...step(2)}>
            {title(2, "Send the first event")}
            {next === 2 && (
              <div className="stack">
                <p className="quiet">{key ? "Paste this into the same terminal." : <>Run this where <code>SCOREROOST_KEY</code> holds your key.</>} It counts{board ? ", and a board keeps its rules from its first result on" : ""}.</p>
                {!key && <Shell windows={windows} onChange={setWindows} />}
                {board ? <Sample board={board} windows={windows} /> : <SendAction action={action!} windows={windows} />}
                <State is="wait">Waiting for the first event. It falls onto the wire above by itself.</State>
                {!key && may.manage && (
                  <>
                    {addKey.problem && <Wrong>{addKey.problem.message}</Wrong>}
                    <div className="row">
                      <Button icon="key" {...addKey.button} onClick={() => addKey.act()}>Make another key</Button>
                      <span className="quiet small">For when the key is not at hand. We cannot show the old one again.</span>
                    </div>
                  </>
                )}
              </div>
            )}
          </li>
        </ol>
      </Part>
      <Part id="agent" sign="agent" title="Let your coding agent do it">
        <p className="quiet">It reads your game's code, makes the board and writes the calls. You approve what it may do.</p>
        <ol className="steps">
          <li>
            <h3>Add ScoreRoost to your agent</h3>
            <Code what="the command" wrap>{`claude mcp add --transport http scoreroost ${mcp}`}</Code>
            <p className="quiet small">Another agent takes the address alone: <span className="mono long">{mcp}</span></p>
          </li>
          <li>
            <h3>Say what you want</h3>
            <Code what="the sentence" wrap>{`Use ScoreRoost to add a daily leaderboard to this game. Its app is ${JSON.stringify(app.name)}, with the id ${app.id}.`}</Code>
          </li>
          <li>
            <h3>Say yes on the page that opens</h3>
            <p className="quiet">The first event of your game then falls onto the wire above.</p>
          </li>
        </ol>
      </Part>
    </div>
  );
}

/** What puts the key where our calls look for it. */
export const keyLine = (key: string, windows: boolean) => (windows ? `$env:SCOREROOST_KEY = "${key}"` : `export SCOREROOST_KEY="${key}"`);
/** The two kinds of terminal read a line in their own way. We do not look at the computer to guess which one it is. */
export const Shell = ({ windows, onChange }: { windows: boolean; onChange: (windows: boolean) => void }) => (
  <Pick label="Your terminal" hideLabel value={windows ? "windows" : "unix"} onChange={(value) => onChange(value === "windows")} options={[{ value: "unix", label: "macOS and Linux" }, { value: "windows", label: "Windows PowerShell" }]} />
);
