import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import type { MyAgents, StudioAgent, StudioAgents } from "../worker/contract";
import { AGENT_KEY_DAYS, MOST_AGENT_KEYS } from "../worker/plan-words";
import { type Problem, api, useAct, useData } from "./api";
import { makeKey } from "./make-key";
import { useRows } from "./motion";
import "./rooms.css";
import { useMe, useStudio } from "./shell";
import { SIGN } from "./signs";
import { Ask, Button, Code, Empty, Field, Fold, Fresh, Loaded, Page, Part, Pick, SignInAgain, State, When, Wrong, focusIt } from "./ui";

/** As in the docs, in site/guides.tsx: a test holds them against each other. The other agents take a file, which the docs show. */
export const WAYS = {
  claude: { label: "Claude Code", steps: ["claude mcp add --transport http scoreroost {mcp}", "claude mcp login scoreroost"] },
  codex: { label: "Codex", steps: ["codex mcp add scoreroost --url {mcp}", "codex mcp login scoreroost"] },
  other: { label: "Another agent", steps: ["{mcp}"] },
} as const;
type Way = keyof typeof WAYS;

/** How to let one in, and which ones reach the open studio. */
export function Agents() {
  const { mcp } = useMe();
  const { studio, studios, where } = useStudio();
  const at = `/api/people/${encodeURIComponent(studio!.id)}/agents`;
  const agents = useData<StudioAgents>(at, 30_000);
  const [asked, setAsked] = useState<StudioAgent>();
  const [way, setWay] = useState<Way>("claude");
  const stop = useAct(async ({ user, client }: StudioAgent) => {
    await api(`${at}/${encodeURIComponent(user)}/${encodeURIComponent(client)}`, { method: "DELETE" });
    setAsked(undefined);
    agents.reload();
  }, "The agent is stopped.");
  const { steps } = WAYS[way];
  return (
    <Page title="Agents" about="Your coding agent sets up the app and its boards, and writes the calls in your game.">
      <section className="let-in">
        <Pick label="Which agent" hideLabel value={way} onChange={setWay} options={(Object.keys(WAYS) as Way[]).map((value) => ({ value, label: WAYS[value].label }))} />
        <ol className="steps">
          <li>
            <h2>{steps.length > 1 ? "Run these where your game's code is" : way === "other" ? "Add this address as an MCP server" : "Run this where your game's code is"}</h2>
            <div className="stack tight">{steps.map((step) => <Code key={step} what={way === "other" ? "the address" : "the command"} wrap>{step.replace("{mcp}", mcp)}</Code>)}</div>
          </li>
          <li>
            <h2>Say yes on the page that opens</h2>
            <p className="quiet">{studios.length > 1 ? <>Pick <span className="long">{studio!.name}</span> there, because an agent reaches one studio only. Then choose</> : "You choose there"} whether it may only read, set up too, or manage everything.</p>
          </li>
          <li>
            <h2>Say what you want</h2>
            <Code what="the sentence" wrap>Use ScoreRoost to add a daily leaderboard to this game.</Code>
          </li>
        </ol>
        {way === "other" && <p className="quiet small"><a href="/docs/mcp">Settings for Cursor, VS Code and Gemini CLI</a></p>}
        {studio!.may.boards && <AgentKey at={at} mcp={mcp} full={(agents.data?.agents ?? []).filter(({ you, ends }) => you && ends).length >= MOST_AGENT_KEYS} onMade={agents.reload} />}
      </section>
      <Part sign="agent" title="Agents that are connected" side={where && <span className="quiet long">{where}</span>}>
        <Loaded from={agents} height="8rem">
          {({ agents }) =>
            agents.length ? (
              <AgentTable agents={agents} third="Let in by" says={(agent) => (agent.you ? "you" : <span className="mono long">{agent.email}</span>)} onStop={setAsked} />
            ) : (
              <Empty title="No agent is connected">
                <p className="quiet">The first one shows here by itself, after your yes.</p>
              </Empty>
            )
          }
        </Loaded>
        <p className="quiet small">For your own agents in all your studios, open <Link to="/app/account#agents">Account</Link>.</p>
        <Fold title="What an agent may do, and what it never gets">
          <div className="stack rules">
            <p>With “only read” it looks at apps, boards, rewards, the top of a board and the last events. With “set up and read” it also makes and changes them, with their keys and webhooks.</p>
            <p>With “manage everything” it also changes the settings of the studio and its apps and the spending limits, publishes news, turns push on, and adds your keys at Apple, Google and Steam. We tell it to ask you before each step that costs money, reaches players or cannot be taken back. It never gets more rights than your role has.</p>
            <p>To give an agent another permission, connect it again and pick it there. With an agent key it can never manage everything, and it makes no secret key, no public key and no webhook. It can still stop keys, if it may set up and you are the owner or an admin.</p>
            <p>It reaches every app of one studio, and no other studio that you are in. The AI service behind it receives what it reads.</p>
            <p>It cannot send a result, import, pay, or delete a player, an app or an account. It invites and removes nobody. Its tools never show it a player's id or a secret. A key of yours goes from your computer straight to this copy, through a link that works once.</p>
          </div>
        </Fold>
      </Part>
      {asked && (
        <StopAgent agent={asked} whom={asked.you ? "you" : "that person"} busy={stop.busy} problem={stop.problem} onYes={() => stop.act(asked)} onNo={() => (setAsked(undefined), stop.clear())} />
      )}
    </Page>
  );
}

/** Makes an agent key from what the form holds, and registers it. The key itself goes to the person who asked, and nowhere else. */
export async function newAgentKey(at: string, { name, may, days }: { name: string; may: "read" | "write"; days: string }) {
  const { key, prefix, hash } = await makeKey("ak");
  await api(at, { method: "POST", body: { name, write: may === "write", days: Number(days), prefix, hash } });
  return { name, key };
}

/** The one time that an agent key shows, with what a client needs. */
export const MadeKey = ({ made, mcp, onDone }: { made: { name: string; key: string }; mcp: string; onDone: () => void }) => (
  <Fresh sign="key" title={`Copy “${made.name}” now`} onDone={onDone}>
    <p>We keep its first 12 characters and a hash, so nobody can show it again. Whoever has it works in this studio for you, so keep it like a password.</p>
    <Code what="the agent key" wrap>{made.key}</Code>
    <p>Your agent needs this address and this header:</p>
    <Code what="the address" wrap>{mcp}</Code>
    <Code what="the header" wrap>{`Authorization: Bearer ${made.key}`}</Code>
  </Fresh>
);

/** The way in for an agent that cannot open our page: a key that its person makes here. */
function AgentKey({ at, mcp, full, onMade }: { at: string; mcp: string; full: boolean; onMade: () => unknown }) {
  const [name, setName] = useState("");
  const [may, setMay] = useState<"read" | "write">("read");
  const [days, setDays] = useState("90");
  const [made, setMade] = useState<{ name: string; key: string } | null>(); // Only here, and only until the person has it. Null after that.
  const make = useAct(async () => {
    setMade(await newAgentKey(at, { name: name.trim(), may, days }));
    setName("");
    onMade();
  }, () => `The agent key “${name.trim()}” is made. Copy it now.`);
  if (made) return <MadeKey made={made} mcp={mcp} onDone={() => setMade(null)} />;
  return (
    <details>
      <summary ref={made === null ? focusIt : undefined}>An agent without a browser</summary>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), name.trim() && !full && make.act())}>
        <p className="quiet">A job on a server cannot open the page that asks for your yes. Give it an agent key. It reaches this studio only, with the role that you have here.</p>
        {full ? (
          <p className="quiet">You have {MOST_AGENT_KEYS} agent keys here, and that is the limit. Stop one to make a new one.</p>
        ) : (
          <>
            <Field label="Name of the agent key" hint="Say where it is used, such as “nightly job”." value={name} onChange={setName} maxLength={60} autoComplete="off" />
            <Pick label="It may" value={may} onChange={setMay} options={[{ value: "read", label: "Only read", sign: "viewer" }, { value: "write", label: "Set up and read", sign: "change" }]} />
            <Pick label="It ends after" value={days} onChange={setDays} options={AGENT_KEY_DAYS.map((many) => ({ value: `${many}`, label: `${many} days` }))} />
            {make.problem && (make.problem.code === "sign_in_again" ? <div className="stack" role="alert"><SignInAgain /></div> : <Wrong>{make.problem.message}</Wrong>)}
            <div><Button type="submit" icon="key" {...make.button} disabled={!name.trim()}>Make an agent key</Button></div>
          </>
        )}
      </form>
    </details>
  );
}

type Line = MyAgents["agents"][number] | StudioAgent;
/** The agents of one studio, or those of one person. `third` is the name of the column in which the two differ. */
export function AgentTable<T extends Line>({ agents, third, says, onStop }: { agents: T[]; third: string; says: (agent: T) => ReactNode; onStop: (agent: T) => void }) {
  const rows = useRows<HTMLTableSectionElement>();
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col">It may</th>
          <th scope="col">{third}</th>
          <th scope="col">Since</th>
          <th scope="col">Last used or renewed</th>
          <th scope="col"><span className="sr">Stop</span></th>
        </tr>
      </thead>
      <tbody ref={rows}>
        {agents.map((agent) => (
          <tr key={`${"user" in agent ? agent.user : ""} ${agent.client}`}>
            <td data-name="Agent">
              <div>
                <b className="long">{agent.name || "It gave no name"}</b>
                {agent.ends ? <p className="quiet small">Agent key <code>{agent.client}</code>, ends <When time={agent.ends} /></p> : agent.name && <p className="quiet small">It calls itself this</p>}
              </div>
            </td>
            <td data-name="It may">{agent.manage ? <State is="warn" icon={SIGN.appSettings}>manage everything</State> : agent.write ? <State is="warn" icon={SIGN.change}>set up and read</State> : <State is="none" icon={SIGN.viewer}>only read</State>}</td>
            <td data-name={third}>{says(agent)}</td>
            <td data-name="Since"><When time={agent.since} /></td>
            {/* We write down when a key was used, once a minute at most. Of an agent that signed in we know only when it got its newest token. */}
            <td data-name={agent.ends ? "Last used" : "Last renewed"}><div>{agent.seen && (agent.ends ? "used " : "renewed ")}<When time={agent.seen} /></div></td>
            <td className="end"><Button kind="danger" icon="prohibit" aria-label={`Stop ${agent.name || "this agent"}`} onClick={() => onStop(agent)}>Stop</Button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Asks before one agent stops, or `all` of a person's. `whom`: who would have to let it in again. */
export const StopAgent = ({ agent, all, whom = "you", ...rest }: { agent?: Line; all?: boolean; whom?: string; busy: boolean; problem?: Problem; onYes: () => void; onNo: () => void }) => (
  <Ask sign="stop" title={all ? "Stop all your agents?" : `Stop ${agent?.name || "this agent"}?`} yes={all ? "Stop all of them" : "Stop it"} {...rest}>
    {agent?.ends ? (
      <p>Whatever uses this agent key is refused from its next call on. A stopped key cannot start again. Your apps, boards and other keys stay as they are, and your games keep sending scores.{agent.write && " What it changed stays too. If somebody else had the key, check which boards are public or not checked. The owner and the admins see what it did under Changes."}</p>
    ) : (
      <p>{all ? "They lose" : "It loses"} access at the next call, and must ask {whom} again to come back. {all && "An agent key cannot start again. "}Your apps, boards and keys stay as they are, and your games keep sending scores. A key or a webhook that an agent made works on. If you do not trust it, stop those too, under Keys and webhooks of each app.</p>
    )}
  </Ask>
);
