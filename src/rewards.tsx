import { Fragment, type ReactNode, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { MOST } from "../worker/app-object/day";
import type { CurrencyLine, GoalLine, Rewards as Setup, StreakLine } from "../worker/contract";
import { goalKind } from "../worker/goal-words";
import { iconPath } from "../worker/looks";
import { DAILY_DRAW } from "../worker/numbers";
import { SendAction, Words, useApp } from "./app";
import { BROKEN, api, isProblem, useAct, useData } from "./api";
import { Kind as GoalKind, OnWall, Token } from "./badge";
import { type GiftDraft, Gifts, draftsOf, readGifts } from "./gift-picker";
import { useLooks } from "./looks";
import { Hours, Moment, Rules, hours, momentOf, toMinutes, written } from "./boards";
import { CounterForm, LeagueForm, Total } from "./mechanics";
import { Playing, Standing, type Try, useLights, useTry } from "./play";
import { KINDS, type Kind, type Line, More, Sheet, toRule, useNames, wrongName } from "./reward-kit";
import { RuleForm, Tried } from "./rule-form";
import { Gone, arrive, keyOf } from "./shared";
import { SIGN } from "./signs";
import { FAKED, type Faked, NAME, SHORT, actionsOf, fakedAt } from "./setup-form";
import { Need } from "./privacy";
import { GoalSteam, namesOf, useSteam, wrongApiName } from "./steam";
import { useOtherApps } from "./studio";
import { tell, tellFailure } from "./tell";
import { Ask, Button, Check, Empty, Field, Fold, Go, Icon, Loaded, Meter, Num, Page, Part, Pick, Picks, Sign, State, Suggest, Switch, Views, When, Wrong, count, numberOr, putIn, takeOut, wrongNumber } from "./ui";
import { APP_VIEWS } from "./views";
import "./rewards.css";

/* What players get for what they do: an overview with a made-up player who tries it, and a view for each kind. */

const ALL = Object.keys(KINDS) as Kind[];
/** The kinds in the order of their views. A view and its kind have the same name. */
const VIEWS = APP_VIEWS.rewards.filter(({ at }) => at);

/** Each number counts everyone who ever got that far, so the levels hold the same players again. */
const havePlayers = ({ players, levels, resets = "never" }: GoalLine) => {
  if (!players.length) return "Nobody has it yet.";
  const ever = resets !== "never";
  const first = players[0]!.count;
  if (!levels) return `${count(first)} ${first === 1 ? "player has" : "players have"} ${ever ? "done it at least once" : "it"}.`;
  return `${players.map(({ level, count: n }, i) => (i ? `${count(n)} level ${level}` : `${count(n)} ${n === 1 ? "player" : "players"} reached level ${level}`)).join(", ")}${ever ? ", at least once" : ""}.`;
};

/** The kinds, each with what it is for, an example and the way to make one. For a new reward. */
function Choose({ data }: { data: Setup }) {
  const { app } = useApp();
  return (
    <ul className="kinds">
      {ALL.map((kind) => {
        const { one, sign, title, most, about, example } = KINDS[kind];
        const full = data[kind].length >= most;
        return (
          <li key={kind}>
            <h2><Sign of={sign} />{title}</h2>
            <div className="stack tight">
              <p>{about}</p>
              <p className="quiet small"><b>For example.</b> <Words>{example}</Words></p>
              {full && <p className="small"><Full kind={kind} /></p>}
            </div>
            {!full && (
              <Go to={`/app/${app.id}/rewards/${kind}/+new`} icon="plus">
                New {one}
              </Go>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const Full = ({ kind }: { kind: Kind }) => <>An app can have {KINDS[kind].most} {KINDS[kind].title.toLowerCase()}. One can't be deleted, but one that no player has anything from can be changed into another.</>;

/** A rule that acts in another app reaches past this one, so only an owner or an admin saves it. worker/pages.ts. */
const reaches = (line: Line) => "do" in line && line.do.some(({ app }) => app);
const REACHES = "It acts in another app, so only an owner or an admin can change it.";
/** Anyone with the public key can send its action, so the server takes every change of it from an owner or an admin only. */
const open = (line: Line) => "unchecked" in line && line.unchecked;
const barred = (line: Line) => (reaches(line) ? REACHES : open(line) ? "The game sends its action itself, so only an owner or an admin can change it." : undefined);

/** What an egg stands for in the rows of a kind, where they show one. */
const EGGS: Partial<Record<Kind, (data: Setup, now: Try["now"]) => string | false>> = {
  streaks: ({ streaks }) => streaks.some(({ off, every }) => !off && every === "day") && "One egg is one day that counted. The blue one is today.",
  currencies: (_, now) => now.currencies.some(({ next_at }) => next_at !== null) && "The egg is the made-up player, on the way to the next level.",
  goals: ({ goals }) => {
    const long = goals.flatMap(({ off, steps, levels }) => (off ? [] : steps.map(({ count }) => (levels?.[0] ?? count) > 12)));
    return long.length > 0 && [long.includes(false) && "One egg is one time.", long.includes(true) && "On a way of more than 12, the egg is the made-up player."].filter(Boolean).join(" ");
  },
};

/** Switches that work at once. Each shows what the person wants before the server says yes, and goes back when it says no. */
function useSwitches(reload: () => Promise<void>) {
  const { at } = useApp();
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const going = useRef(new Set<string>());
  const without = <T,>(id: string) => ({ [id]: _, ...rest }: Record<string, T>) => rest;
  const turn = async (kind: Kind, line: Line, off: boolean, back = false) => {
    const id = `${kind}-${line.key}`;
    if (going.current.has(id)) return;
    going.current.add(id);
    setWanted((all) => ({ ...all, [id]: off }));
    setFailed(without<string>(id));
    try {
      // The page's copy can be old, and a save writes the whole line. So the line is read now, or a newer change would be lost.
      const fresh = (await api<Setup>(`${at}/setup`))[kind].find(({ key }) => key === line.key) ?? line;
      await api(`${at}/setup`, { method: "POST", body: { [kind]: [{ ...toRule(fresh), off }], check: false } });
      await reload();
      // Easy to undo, so it needs no question.
      tell(`${line.title} is ${off ? "off" : "on"}.`, back ? undefined : { label: "Undo", run: () => void turn(kind, line, !off, true) });
    } catch (fault) {
      const { message } = isProblem(fault) ? fault : BROKEN;
      setFailed((all) => ({ ...all, [id]: message }));
      tellFailure(message); // An Undo may come when its row is not on the screen.
    }
    going.current.delete(id);
    setWanted(without<boolean>(id));
  };
  return { turn, wanted, failed, reload };
}

/** Why this person can't make a reward now. */
const whyNot = ({ may, workspace }: ReturnType<typeof useApp>["app"]) => (may.boards ? "This app takes no change now." : `An owner, an admin or a member of ${workspace.name} can make one.`);

export function Rewards() {
  const { app, at } = useApp();
  const may = app.may.boards && app.status === "live";
  const setup = useData<Setup>(`${at}/setup`, 30_000);
  const base = `/app/${app.id}/rewards`;
  const view = useLocation().pathname.slice(base.length + 1).replace(/\/$/, "");
  const kind = ALL.find((one) => one === view);
  const data = setup.data;
  // One place for the button that makes something: the head of the page. An empty view has it in its middle.
  let action: ReactNode = false;
  if (may && data && kind) {
    const many = data[kind].length;
    action = many > 0 && many < KINDS[kind].most && <Go to={`${base}/${kind}/+new`} icon="plus">New {KINDS[kind].one}</Go>;
  } else if (may && data && ALL.some((one) => data[one].length)) {
    action = (
      <div className="row reward-starts">
        {app.test_of && <Go to={`${base}/+simulate`} kind="plain">Simulate players</Go>}
        <Go to={`${base}/+templates`} kind="plain">Start from a template</Go>
        <Go to={`${base}/+new`} icon="plus">
          New reward
        </Go>
      </div>
    );
  }
  return (
    <Page title="Rewards" about="What players get for what they do, such as a streak or coins." action={action}>
      <Loaded from={setup} height="24rem">
        {(data) => <Kinds data={data} may={may} reload={setup.reload} />}
      </Loaded>
    </Page>
  );
}

/** The views. The made-up player lives here, so that what they did stays from one view to the next. */
function Kinds({ data, may, reload }: { data: Setup; may: boolean; reload: () => Promise<void> }) {
  const { app } = useApp();
  const play = useTry(data);
  const switches = useSwitches(reload);
  const lights = useLights<HTMLDivElement>(play);
  const works = may ? { play, switches } : {};
  return (
    <div ref={lights}>
      <Views
        label="Rewards"
        base={`/app/${app.id}/rewards`}
        views={APP_VIEWS.rewards}
        of={Object.fromEntries(ALL.map((kind) => [kind, data[kind].length || undefined]))}
        show={{ "": () => <Overview data={data} play={works.play} />, ...Object.fromEntries(ALL.map((kind) => [kind, () => <OfKind kind={kind} data={data} {...works} />])) }}
      />
    </div>
  );
}

/** What there is of each kind, beside the field where a made-up player tries it. `play` is there for whoever may change the rewards. */
function Overview({ data, play }: { data: Setup; play?: Try }) {
  const { app } = useApp();
  const base = `/app/${app.id}/rewards`;
  const action = actionsOf(data)[0];
  if (!ALL.some((kind) => data[kind].length))
    return (
      <Empty sign="rewards" title="No reward yet">
        <p className="quiet">A reward is what a player gets for what they do, such as a streak for playing each day or a badge for a tenth win.</p>
        {play ? (
          <div className="row">
            <Go to={`${base}/+templates`} kind="main">Start from a template</Go>
            <Go to={`${base}/+new`} icon="plus">New reward</Go>
          </div>
        ) : (
          <p className="quiet">{whyNot(app)}</p>
        )}
        <div className="whole"><Tally data={data} /></div>
      </Empty>
    );
  return (
    <>
      <div className={play ? "playground" : undefined}>
        <Part title="What your game has" alone>
          <Tally data={data} play={play} />
        </Part>
        {play && <Playing data={data} play={play} />}
      </div>
      {action && (
        <Fold title="How your server sends an action">
          <p className="quiet">Rewards count the names in the <code>actions</code> of an event.</p>
          <SendAction action={action} />
        </Fold>
      )}
    </>
  );
}

const SHOWN = 3;
/** One line for each kind: how many there are, which ones, and the way to them. After a step of the made-up player it says what moved. */
function Tally({ data, play }: { data: Setup; play?: Try }) {
  const { app } = useApp();
  return (
    <ul className="tally">
      {VIEWS.map(({ at, label, sign }) => {
        const kind = at as Kind;
        const lines = data[kind] as Line[];
        const off = lines.filter((line) => line.off).length;
        const moved = [...(play?.shown?.lit ?? [])].filter((id) => id.startsWith(`${kind}-`)).length;
        return (
          <li key={kind}>
            <Link to={`/app/${app.id}/rewards/${kind}`} state={{ view: true }}>
              <Sign of={sign} />
              <span>
                <b>{label}</b>
                <span className="quiet small long">
                  {lines.length ? (
                    <>
                      {lines.slice(0, SHOWN).map(({ title }) => title).join(", ")}
                      {lines.length > SHOWN && ` and ${count(lines.length - SHOWN)} more`}
                      {off > 0 && `. ${count(off)} off.`}
                    </>
                  ) : (
                    KINDS[kind].about
                  )}
                </span>
                {moved > 0 && <span key={play!.shown!.turn} className="small moves">{count(moved)} moved by your last step</span>}
              </span>
              <span className={lines.length ? "many" : "quiet small"}>{lines.length ? count(lines.length) : "none"}</span>
              <Icon name="arrow-right" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

type Works = { play?: Try; switches?: ReturnType<typeof useSwitches> };
/** The rewards of one kind. After the made-up player took a step, each says how that player stands. */
function OfKind({ kind, data, play, switches }: { kind: Kind; data: Setup } & Works) {
  const { app } = useApp();
  const base = `/app/${app.id}/rewards`;
  const { one, sign, title, most, about, example } = KINDS[kind];
  const lines = data[kind] as Line[];
  if (!lines.length)
    return (
      <Empty sign={sign} title={`No ${title.toLowerCase()} yet`}>
        <p className="quiet">{about}</p>
        <p className="quiet small"><b>For example.</b> <Words>{example}</Words></p>
        {switches ? <div><Go to={`${base}/${kind}/+new`} kind="main" icon="plus">New {one}</Go></div> : <p className="quiet">{whyNot(app)}</p>}
      </Empty>
    );
  const tried = !!play?.steps.length;
  const says = tried && EGGS[kind]?.(data, play.now);
  return (
    <>
      <Part sign={sign} title={title} alone>
        <p className="quiet">{about}{kind === "rules" && " They run in the order in which they were made."}</p>
        {lines.length >= most && <p className="small"><Full kind={kind} /></p>}
        {tried && (
          <p className="small">
            Each row shows how your made-up player stands. <Link to={base} state={{ view: true }}>Play on</Link>
            {says && <span className="quiet"> {says}</span>}
          </p>
        )}
        {kind === "goals" && <Draw data={data} reload={switches?.reload} />}
        <ul className="rewards">
          {lines.map((line) => (
            <Reward key={line.key} kind={kind} line={line} play={tried ? play : undefined} switches={switches} />
          ))}
        </ul>
        {lines.length < most && <p className="quiet small">{count(lines.length)} of {most} {title.toLowerCase()}. One can't be deleted, only turned off, and it still counts toward the {most}.</p>}
      </Part>
      {kind === "currencies" && <Flow data={data} />}
    </>
  );
}

/** The daily draw: what is on today, how many are drawn and when the next ones come. `reload` is there for whoever may change it. */
function Draw({ data: { goals, daily_draw_size: size }, reload }: { data: Setup; reload?: () => Promise<void> }) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState(false);
  const [number, setNumber] = useState("");
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { daily_draw_size: Number(number), check: false } });
    await reload!();
    setAsked(false);
  }, () => `${count(Number(number))} ${Number(number) === 1 ? "quest is" : "quests are"} drawn each day now.`);
  const list = goals.filter(({ daily_draw, off }) => daily_draw && !off);
  if (!list.length) return null;
  const today = list.filter(({ drawn }) => drawn);
  return (
    <div className="row apart draw">
      <div className="stack tight">
        <h3><Sign of="dates" />Daily draw</h3>
        <p>
          {today.length ? <>Today: {today.map(({ key, title }, i) => <Fragment key={key}>{i > 0 && ", "}<a className="long" href={`#goals-${key}`}>{title}</a></Fragment>)}.</> : "No quest is drawn today, because none in the draw is open."}
        </p>
        <p className="quiet small">
          Each day {count(size)} of the {count(list.length)} {list.length === 1 ? "quest" : "quests"} in the draw {size === 1 ? "is" : "are"} on, the same for every player.{list.length <= size && " With so few in it, all that are open are on."} The next draw is <When time={list[0]!.next_draw_at} ahead={app.ahead} />, at midnight UTC.
        </p>
      </div>
      {reload && <Button onClick={() => (setNumber(String(size)), setAsked(true))}>Change how many</Button>}
      {asked && (
        <Ask title="Quests in the daily draw" calm yes="Save the number" disabled={!!wrongNumber(number, DAILY_DRAW.least, DAILY_DRAW.most) || Number(number) === size} busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          <Num label="Drawn each day" hint={`From ${DAILY_DRAW.least} to ${DAILY_DRAW.most}. It counts at once, so today's quests can change too. What players reached stays.`} least={DAILY_DRAW.least} most={DAILY_DRAW.most} value={number} onChange={setNumber} />
        </Ask>
      )}
    </div>
  );
}

function Reward({ kind, line, play, switches }: { kind: Kind; line: Line } & Works) {
  const { app } = useApp();
  const { names } = useOtherApps();
  const id = `${kind}-${line.key}`;
  const place = useLocation();
  const named = place.hash === `#${id}`;
  const off = switches?.wanted[id] ?? line.off;
  const no = app.may.manage ? undefined : barred(line);
  const may = !!switches && !no;
  const reads = "do" in line ? names(line.reads, line.do.flatMap(({ app }) => app ?? [])) : line.reads;
  const short = kind === "rules" ? SHORT.rules({ reads }) : (SHORT[kind] as (line: Line) => string)(line);
  return (
    <li id={id} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined} className={`reward ${off ? "off" : ""} ${play?.shown?.lit.has(id) ? "moved" : ""}`}>
      <div className="head">
        <div className="names">
          {"icon" in line && <Token icon={iconPath(line.icon, KINDS[kind].thing!)} levels={"steps" in line ? line.levels?.length : 0} level={("steps" in line && line.levels?.length) || 1} size={40} />}
          <div>
            <h3 className="long">{line.title}</h3>
            <p><code className="quiet small long">{line.key}</code></p>
          </div>
          {open(line) && <State is="warn">not checked</State>}
          {"trial" in line && line.trial && !off && <State is="wait">on trial</State>}
        </div>
        {may ? (
          <div className="row acts" role="group" aria-label={line.title}>
            <Switch label={off ? "Off" : "On"} checked={!off} onChange={(on) => void switches.turn(kind, line, !on)} />
            <Go to={`/app/${app.id}/rewards/${kind}/${line.key}`} kind="plain">
              Change<span className="sr"> {line.title}</span>
            </Go>
          </div>
        ) : (
          <State is={off ? "none" : "good"}>{off ? "off" : "on"}</State>
        )}
      </div>
      <div className={`stack tight does-what ${"icon" in line ? "pictured" : ""}`}>
        {"icon" in line && line.description && <p>{line.description}</p>}
        <p><Words>{short}</Words></p>
        {"steps" in line && (
          <p className="signs small quiet">
            {goalKind(line) !== "achievement" && <GoalKind goal={line} />}
            {line.secret && <span className="kind"><Sign of="secret" />secret</span>}
            {line.daily_draw && !off && <State is={line.drawn ? "good" : "none"} icon={SIGN.dates}>{line.drawn ? "drawn today" : "not drawn today"}</State>}
            <span>{havePlayers(line)}</span>
          </p>
        )}
        {"trial" in line && line.trial && <Tried tried={line.tried} />}
        {"value" in line && line.value !== undefined && !off && <Total line={line} reload={switches?.reload} />}
        {switches && no && <p className="small">{no}</p>}
        {switches?.failed[id] && <Wrong>{switches.failed[id]}</Wrong>}
        {reads !== short && (
          <details className="small">
            <summary>{kind === "rules" ? "More" : "All it does"}<span className="sr">: {line.title}</span></summary>
            {/* The short line of a rule is its first sentence, so only the rest is left to say. */}
            <Rules reads={kind === "rules" ? reads.slice(short.length).trim() : reads} />
          </details>
        )}
      </div>
      {play && !off && <div className="standing"><Standing kind={kind} line={line} play={play} /></div>}
    </li>
  );
}

/** How much of each currency came and went, so that one who gives too much is seen. Sums only, without players. */
function Flow({ data }: { data: Setup }) {
  const { app } = useApp();
  const title = (list: { key: string; title: string }[], key: string) => list.find((one) => one.key === key)?.title ?? key;
  const from = (source: string) => {
    const at = source.indexOf(":");
    const [kind, key] = [source.slice(0, at), source.slice(at + 1)];
    if (at < 0) return { call: "Your server", message: "Gifts in messages", news: "Gifts in news" }[source] ?? "Changes made by hand here";
    if (kind === "on") return `Action ${key}`;
    if (kind === "goal") return `Achievement “${title(data.goals, key)}”`;
    if (kind === "rule") return `Rule “${title(data.rules, key)}”`;
    if (kind === "buy") return `Bought: ${key}`;
    if (kind === "code") return `Gift code ${key}`;
    if (kind === "purchase") return `Bought at a store: ${key}`;
    if (kind === "refund") return `Refund of ${key}`;
    if (kind === "tournament") return `Tournament ${key}: prizes and fees`;
    return `Prize of the board “${title(app.boards, key)}”`;
  };
  return (
    <Part sign="currency" title="Points given and taken">
      <p className="quiet small">The last 30 days by UTC, all players together. Imported balances are left out.</p>
      {!data.flow.length && <p>Nothing was given or taken. The sums appear when a player gets or spends points.</p>}
      {data.currencies.map((currency) => {
        const lines = data.flow.filter((line) => line.currency === currency.key);
        if (!lines.length) return null;
        return (
          <div key={currency.key} className="stack tight">
            <h3 className="long">{currency.title}</h3>
            <table className="table" aria-label={`${currency.title} given and taken, by source`}>
              <thead>
                <tr>
                  <th scope="col">From</th>
                  <th scope="col" className="n">Given</th>
                  <th scope="col" className="n">Taken</th>
                </tr>
              </thead>
              <tbody>
                {lines.map(({ source, given, taken }) => (
                  <tr key={source}>
                    <td data-name="From" className="long">{from(source)}</td>
                    <td data-name="Given" className="n">{count(given)}</td>
                    <td data-name="Taken" className="n">{count(taken)}</td>
                  </tr>
                ))}
                {lines.length > 1 && (
                  <tr>
                    <td data-name="From">All sources</td>
                    <td data-name="Given" className="n">{count(lines.reduce((sum, line) => sum + line.given, 0))}</td>
                    <td data-name="Taken" className="n">{count(lines.reduce((sum, line) => sum + line.taken, 0))}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      })}
    </Part>
  );
}

/* ---- Make one, or change one ---- */

function useRefusal() {
  const { app } = useApp();
  if (!app.may.boards) return `Your role in ${app.workspace.name} does not allow you to change a reward. Ask its owner or an admin.`;
  return app.status === "live" ? undefined : "This app takes no change now.";
}

const None = (props: { title: string; text: string }) => <Gone {...props} to={`/app/${useApp().app.id}/rewards`} label="See the rewards" />;

/** All the kinds, for an app that has some already. */
export function NewReward() {
  const { at, app: { id: app } } = useApp();
  const setup = useData<Setup>(`${at}/setup`);
  const refusal = useRefusal();
  if (refusal) return <None title="Rewards" text={refusal} />;
  return (
    <Page title="New reward" action={<Go to={`/app/${app}/rewards/+templates`}>Start from a template</Go>}>
      <Loaded from={setup} height="30rem">
        {(data) => <Choose data={data} />}
      </Loaded>
    </Page>
  );
}

const FORMS = { streaks: StreakForm, currencies: CurrencyForm, goals: GoalForm, leagues: LeagueForm, counters: CounterForm, rules: RuleForm } as Record<Kind, (props: { old?: Line; data: Setup }) => ReactNode>;

export function EditReward() {
  const { kind, key } = useParams() as { kind: string; key?: string };
  const { app, at } = useApp();
  const setup = useData<Setup>(`${at}/setup`);
  const refusal = useRefusal();
  if (!Object.hasOwn(KINDS, kind)) return <None title="No page here" text="The address may be old or mistyped." />;
  if (refusal) return <None title="Rewards" text={refusal} />;
  const Form = FORMS[kind as Kind];
  return (
    <Loaded from={setup} height="60vh">
      {(data) => {
        const old = (data[kind as Kind] as Line[]).find((line) => line.key === key);
        if (key && !old) return <None title={`No ${KINDS[kind as Kind].one} here`} text="This app has none with that key." />;
        const no = old && !app.may.manage && barred(old);
        if (no) return <None title={old.title} text={no} />;
        return <Form key={`${kind} ${key ?? ""}`} old={old} data={data} />;
      }}
    </Loaded>
  );
}

const Action = ({ value, onChange, data, label = "Action" }: { value: string; onChange: (value: string) => void; data: Setup; label?: string }) => (
  <Suggest label={label} hint="Your own word for something a player does, such as puzzle. Your code sends exactly this word." className="mono" value={value} onChange={onChange} choices={actionsOf(data).map((value) => ({ value }))} maxLength={32} wrong={wrongName(value)} />
);

/** Monday is 1, as the API counts. */
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((says, i) => ({ value: i + 1, label: says.slice(0, 3), says }));

/** For a game without a server. Only who may manage the app sees it, because only they can save it. */
const Sender = ({ checked, onChange, kept, about, faked }: { checked: boolean; onChange: (checked: boolean) => void; kept: boolean; about: string; faked?: Faked }) => (
  <fieldset className="field">
    <legend>{FAKED.sends}</legend>
    <Check label="The game sends the action itself" about={about} checked={checked} onChange={onChange} />
    {kept && !checked && <p className="hint">Players keep what they have, and the game can't add to it. It stays marked “not checked” until no player has anything from it.</p>}
    {faked?.at === "sends" && <Wrong>{faked.text}</Wrong>}
  </fieldset>
);
/** The question before the first save with it. */
const sureOf = (what: string) => ({
  title: "Let the game send the action?",
  text: (
    <>
      <p>Anyone with a public key of this app can send it, so players can fake this {what}. The app, the API and our embed mark it as not checked. Not for games made for children.</p>
      <Need of="guest" />
    </>
  ),
});

function StreakForm({ old, data }: { old?: StreakLine; data: Setup }) {
  const { app } = useApp();
  const names = useNames(data.streaks, old);
  const looks = useLooks("streak", old, { title: names.title });
  const [on, setOn] = useState(old?.on ?? "");
  const [every, setEvery] = useState(old?.every ?? "day");
  const [dayStarts, setDayStarts] = useState(old?.day_starts ?? 0);
  const [start, setStart] = useState(String(old?.freezes.start ?? 1));
  const [most, setMost] = useState(String(old?.freezes.max ?? 2));
  const [earn, setEarn] = useState(String(old?.freezes.earn_every ?? 0));
  const [warn, setWarn] = useState(old?.warn_before ?? 0);
  const [off, setOff] = useState(old?.days_off ?? []);
  const [unchecked, setUnchecked] = useState(old?.unchecked ?? false);
  const fits = names.ok && NAME.test(on) && !wrongNumber(start, 0, 5) && !wrongNumber(most, 0, 10) && !wrongNumber(earn, 0, 365);
  const item = old?.held
    ? names.ok ? { ...toRule(old), title: names.title, off: names.off, ...looks.settings, unchecked } : null
    : fits ? { key: names.key, title: names.title, off: names.off, ...looks.settings, unchecked, on, every, day_starts: dayStarts, freezes: { start: Number(start), max: Number(most), earn_every: Number(earn) }, warn_before: warn, days_off: every === "day" ? off : [] } : null;
  return (
    <Sheet kind="streaks" old={old} item={item} picked={looks.picked} taken={names.taken} needs={names.needs || (!on && "Add the action that counts.")} before={looks.withPictures} sure={unchecked && !old?.unchecked && sureOf("streak")} faked={(refused) => fakedAt(refused, { list: "streaks", key: names.key }, data)}>
      {(faked) => (
        <>
          {names.fields}
          {!old?.held && (
            <>
              <Action data={data} value={on} onChange={setOn} label="Action that counts" />
              <Pick label="What has to be in a row" value={every} onChange={setEvery} options={[{ value: "day", label: "Days" }, { value: "week", label: "Weeks" }]} />
            </>
          )}
          <More has={old?.held ? "icon, description, on or off" : "freezes, day start, icon"} open={faked?.at === "sends" || undefined}>
            {!old?.held && (
              <>
                <fieldset className="field">
                  <legend>Freezes</legend>
                  <p className="hint">A missed {every} takes a freeze by itself, and the run goes on.</p>
                  <div className="pair">
                    <Num label="At the start" least={0} most={5} value={start} onChange={setStart} />
                    <Num label="Held at most" least={0} most={10} value={most} onChange={setMost} />
                  </div>
                  <Num label={`One more for each so many ${every}s in a run`} hint="0 gives none." least={0} most={365} value={earn} onChange={setEarn} />
                </fieldset>
                <Hours label={`Hours after midnight that a ${every} starts, where the player is`} value={hours(dayStarts)} onChange={(text) => setDayStarts(toMinutes(text, 720))} />
                <div className="stack tight">
                  <Hours label={`Warn your server this many hours before the ${every} ends`} value={hours(warn)} onChange={(text) => setWarn(toMinutes(text, 720))} />
                  <p className="hint">0 is off. The warning goes to your webhooks as streak.at_risk.</p>
                </div>
                {every === "day" && <Picks label="Days off, which need no action" hint="Missing one takes no freeze and does not end the run. One day at least stays a playing day." options={WEEKDAYS} value={off} onChange={setOff} most={6} />}
              </>
            )}
            {app.may.manage && <Sender checked={unchecked} onChange={setUnchecked} kept={!!old?.unchecked && old.held} about="For a game without a server. Players can fake it, so it's marked “not checked”, and no rule or player segment can use it." faked={faked} />}
            {looks.fields}
            {names.onOff}
          </More>
        </>
      )}
    </Sheet>
  );
}

type EarnDraft = { on: string; each: string; cap: string; wait: string };
const numbersIn = (text: string) => text.split(/[\s,;]+/).filter(Boolean);
/** Rising whole numbers, or why they are not. */
function wrongList(text: string, least: number, most: number) {
  const all = numbersIn(text);
  if (!all.length) return undefined;
  if (all.length < least || all.length > most) return `Write ${least} to ${most} numbers.`;
  if (all.some((one) => wrongNumber(one, 1, 1e12))) return "Write whole numbers, with spaces or commas between them.";
  return all.some((one, i) => i && Number(one) <= Number(all[i - 1])) ? "Each number has to be higher than the one before." : undefined;
}
const fitsList = (text: string, least: number, most: number) => numbersIn(text).length >= least && !wrongList(text, least, most);

/** A gift or a penalty. Nothing at all is a mistake. */
const wrongEach = (text: string) => wrongNumber(text, -1e6, 1e6) ?? (Number(text) ? undefined : "Write a number that is not 0.");

function CurrencyForm({ old, data }: { old?: CurrencyLine; data: Setup }) {
  const names = useNames(data.currencies, old);
  const looks = useLooks("currency", old, { title: names.title });
  const levels = old?.levels;
  const [shape, setShape] = useState<"none" | "growth" | "steps">(!levels ? "none" : "steps" in levels ? "steps" : "growth");
  const [first, setFirst] = useState(levels && "first" in levels ? String(levels.first) : "100");
  const [growth, setGrowth] = useState(levels && "growth" in levels ? String(levels.growth) : "10");
  const [steps, setSteps] = useState(levels && "steps" in levels ? levels.steps.join(" ") : "");
  const [earn, setEarn] = useState<EarnDraft[]>(() => old?.earn.map((one) => ({ on: one.on, each: String(one.each), cap: one.day_cap === null ? "" : String(one.day_cap), wait: one.wait_seconds ? String(one.wait_seconds) : "" })) ?? [{ on: "", each: "1", cap: "", wait: "" }]);
  const change = (at: number, part: Partial<EarnDraft>) => setEarn((all) => all.map((one, i) => (i === at ? { ...one, ...part } : one)));
  const [top, setTop] = useState(old?.most ? String(old.most) : "");
  const [times, setTimes] = useState(old?.boost ? String(old.boost.times) : "");
  const [from, setFrom] = useState(written(old?.boost?.starts));
  const [until, setUntil] = useState(written(old?.boost?.ends));
  const boosted = [times, from, until].some((text) => text.trim());
  const fitsBoost = !boosted || (!wrongNumber(times, 2, 10) && !!momentOf(from) && !!momentOf(until));
  const extra = { most: numberOr(top), boost: boosted && fitsBoost ? { times: Number(times), starts: momentOf(from)!, ends: momentOf(until)! } : null };

  const fitsEarn = earn.every((one) => NAME.test(one.on) && !wrongEach(one.each) && !wrongNumber(one.cap, 1, 1e12, true) && !wrongNumber(one.wait, 0, 86_400, true));
  const fitsLevels = shape === "none" || (shape === "growth" ? !wrongNumber(first, 1, 1e9) && !wrongNumber(growth, 0, 100) : fitsList(steps, 1, 100));
  const rules = fitsEarn ? earn.map((one) => ({ on: one.on, each: Number(one.each), day_cap: one.cap.trim() ? Number(one.cap) : null, wait_seconds: Number(one.wait || 0) })) : null;
  const fitsExtra = fitsBoost && !wrongNumber(top, 1, MOST, true);
  const item = old?.held
    ? names.ok && rules && fitsExtra ? { ...toRule(old), title: names.title, off: names.off, ...looks.settings, earn: rules, ...extra } : null
    : names.ok && rules && fitsLevels && fitsExtra
      ? { key: names.key, title: names.title, off: names.off, ...looks.settings, earn: rules, ...extra, levels: shape === "none" ? null : shape === "growth" ? { first: Number(first), growth: Number(growth) } : { steps: numbersIn(steps).map(Number) } }
      : null;
  const bare = earn.findIndex((one) => !one.on || !one.each.trim());
  const which = earn.length > 1 ? ` of earning rule ${bare + 1}` : "";
  const needs =
    names.needs ||
    (shape === "steps" && !steps.trim() && "Write the points where the levels start.") ||
    (bare >= 0 && (earn[bare]!.on ? `Write the points each time${which}.` : `Add the action${which}, or remove it.`)) ||
    (boosted && !(times.trim() && from.trim() && until.trim()) && "A boost needs all three of its fields.");
  return (
    <Sheet kind="currencies" old={old} item={item} picked={looks.picked} taken={names.taken} needs={needs} replay={data} before={looks.withPictures}>
      {names.fields}
      {!old?.held && (
        <>
          <Pick
            label="Levels"
            value={shape}
            onChange={setShape}
            options={[
              { value: "none", label: "No levels", about: "Coins and the like. Your server can spend them." },
              { value: "growth", label: "Levels that grow", about: "Experience. Each level needs some percent more than the one before." },
              { value: "steps", label: "Levels that you list", about: "Experience. You write where each level starts." },
            ]}
          />
          {shape === "growth" && (
            <div className="pair">
              <Num label="Points for level 2" least={1} most={1e9} value={first} onChange={setFirst} />
              <Num label="Percent more for each next one" least={0} most={100} value={growth} onChange={setGrowth} />
            </div>
          )}
          {shape === "steps" && <Field label="Points where the levels after the first start" hint="Rising numbers, such as 100 250 500." className="mono" rows={2} value={steps} onChange={setSteps} wrong={wrongList(steps, 1, 100)} />}
        </>
      )}
      <fieldset className="field">
        <legend>Actions that give or take it</legend>
        <p className="hint">Each time is multiplied by the amount of the action. You can leave this empty: players can also get it from your server, achievements, rules, prizes, gift codes, messages and purchases.</p>
        <div className="stack">
          {earn.map((one, i) => (
            <div key={keyOf(one)} className="stack group" role="group" aria-label={`Earning rule ${i + 1}`}>
              <Action data={data} value={one.on} onChange={(on) => change(i, { on })} />
              <Field label="Points each time" hint={Number(one.each) < 0 ? <>It takes {count(-Number(one.each))} each time, as far as 0.</> : "Below 0 takes points away."} className="mono" inputMode="text" autoComplete="off" value={one.each} wrong={one.each.trim() ? wrongEach(one.each) : undefined} onChange={(each) => change(i, { each })} />
              <details open={!!(old?.earn[i]?.day_cap || old?.earn[i]?.wait_seconds)}>
                <summary>Limits</summary>
                <div className="pair top">
                  <Num label="Most in a day, by UTC" hint="Empty is no limit." optional least={1} most={1e12} value={one.cap} onChange={(cap) => change(i, { cap })} />
                  <Num label="Seconds between two" hint="Empty is no wait." optional least={0} most={86_400} value={one.wait} onChange={(wait) => change(i, { wait })} />
                </div>
              </details>
              <div>
                <Button kind="plain" icon="trash" aria-label={`Remove earning rule ${i + 1}`} onClick={(e) => takeOut(e.currentTarget, () => setEarn((all) => all.filter((_, at) => at !== i)))}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
          {earn.length < 10 && (
            <div>
              <Button icon="plus" data-add="" onClick={() => putIn(() => setEarn((all) => [...all, { on: "", each: "1", cap: "", wait: "" }]))}>
                Add an action
              </Button>
            </div>
          )}
        </div>
      </fieldset>
      <More has="a highest balance, a boost, icon">
        <Num label="Highest balance" hint="Gains stop here. Empty is no limit." optional least={1} most={MOST} value={top} onChange={setTop} />
        <fieldset className="field">
          <legend>Boost</legend>
          <p className="hint">For a time, the actions above give several times as much. In UTC. Leave all three empty for no boost.</p>
          <div className="stack">
            <Num label="Times as much" hint="From 2 to 10." optional least={2} most={10} value={times} onChange={setTimes} />
            <div className="pair top">
              <Moment label="Boost starts" value={from} onChange={setFrom} />
              <Moment label="Boost ends" value={until} onChange={setUntil} />
            </div>
          </div>
        </fieldset>
        {looks.fields}
        {names.onOff}
      </More>
    </Sheet>
  );
}

function GoalForm({ old, data }: { old?: GoalLine; data: Setup }) {
  const { app } = useApp();
  const names = useNames(data.goals, old);
  const [who, setWho] = useState(old?.for ?? "player");
  const [kind, setKind] = useState<"once" | "levels">(old?.levels ? "levels" : "once");
  const [steps, setSteps] = useState(() => old?.steps.map((step) => ({ on: step.on, count: String(step.count) })) ?? [{ on: "", count: "1" }]);
  const [levels, setLevels] = useState(old?.levels?.join(" ") ?? "");
  const [secret, setSecret] = useState(old?.secret ?? false);
  const [after, setAfter] = useState(old?.after ?? []);
  const [starts, setStarts] = useState(written(old?.starts));
  const [ends, setEnds] = useState(written(old?.ends));
  const [gives, setGives] = useState<GiftDraft[]>(() => draftsOf(old?.gives ?? []));
  const [freeze, setFreeze] = useState(old?.freeze ?? "");
  const [resets, setResets] = useState(old?.resets ?? "never");
  const alone = who === "player"; // Only a goal of one player can have either of these two.
  const [game, setGame] = useState(old?.unchecked ?? false);
  const unchecked = game && alone;
  const [draws, setDraws] = useState(old?.daily_draw ?? false);
  const daily = alone && resets === "day";
  const daily_draw = draws && daily;
  const change = (at: number, part: Partial<{ on: string; count: string }>) => setSteps((all) => all.map((one, i) => (i === at ? { ...one, ...part } : one)));

  // One that starts again is never done for good, so none can wait for it.
  const others = data.goals.filter((goal) => goal.key !== names.key && goal.for === "player" && goal.resets === "never");
  const fitsSteps = kind === "levels" ? NAME.test(steps[0]!.on) && fitsList(levels, 2, 10) : steps.every((step) => NAME.test(step.on) && !wrongNumber(step.count, 1, 1e12));
  const fitsTimes = [starts, ends].every((text) => !text.trim() || momentOf(text));
  const given = gives.length ? readGifts(data, gives) : [];
  const marks = kind === "levels" ? numbersIn(levels).map(Number) : null;
  const goes = old?.held && old.levels ? old.levels : marks;
  const has = useSteam(!!old?.steam?.length);
  const [atSteam, setAtSteam] = useState<string[]>(old?.steam ?? []);
  const elsewhere = data.goals.filter(({ key }) => key !== names.key);
  const places = goes?.length ?? 1;
  const fitsSteam = !alone || !atSteam.some((_, i) => wrongApiName(atSteam, i, places, elsewhere));
  const steam = alone ? namesOf(atSteam, places) : null;
  const looks = useLooks("goal", old, {
    title: names.title,
    hint: "Optional. Players read it under the title, so say how to get it.",
    preview: (icon) => {
      const draw = { icon, levels: goes?.length ?? 1, title: names.title || "Your title", description: looks.description || null };
      return (
        <>
          <ul className="wall" aria-label="How players see it">
            <OnWall {...draw} level={0}>
              <p className="far small"><Icon name="lock-simple" /> 0 of {goes ? String(goes[0] ?? 0) : steps.length > 1 ? steps.length : steps[0]!.count || 0}</p>
              <Meter at={0} />
            </OnWall>
            <OnWall {...draw} level={1}>
              <p className="small"><State is="good">{draw.levels > 1 ? `Level 1 of ${draw.levels}` : "Reached"}</State></p>
            </OnWall>
          </ul>
          <p className="quiet small">It is grey before a player has it. A secret one shows only after.</p>
        </>
      );
    },
  });
  const item = old?.held
    ? names.ok && fitsSteam ? { ...toRule(old), title: names.title, off: names.off, ...looks.settings, unchecked, daily_draw, steam } : null
    : names.ok && fitsSteps && fitsTimes && given && fitsSteam
      ? {
          key: names.key,
          title: names.title,
          off: names.off,
          ...looks.settings,
          steps: marks ? [{ on: steps[0]!.on, count: marks.at(-1) }] : steps.map((step) => ({ on: step.on, count: Number(step.count) })),
          levels: marks,
          secret,
          after: who === "player" ? after : [],
          starts: momentOf(starts),
          ends: momentOf(ends),
          for: who,
          gives: given,
          freeze: freeze || null,
          resets: who === "player" ? resets : "never",
          unchecked,
          daily_draw,
          steam,
        }
      : null;
  const bare = kind === "levels" ? (steps[0]!.on ? -1 : 0) : steps.findIndex((step) => !step.on || !step.count.trim());
  const which = kind === "once" && steps.length > 1 ? ` of step ${bare + 1}` : "";
  const needs =
    names.needs ||
    (bare >= 0 && (steps[bare]!.on ? `Write how many times${which ? `, for step ${bare + 1}` : ""}.` : `Add the action${which}.`)) ||
    (kind === "levels" && !levels.trim() && "Write the count of each level.") ||
    (!given && "Say what it gives, and how much.");
  const word = goalKind({ resets: who === "player" ? resets : "never", starts: starts.trim() || null, ends: ends.trim() || null, for: who });
  const frozen = data.streaks.filter((streak) => !unchecked || streak.unchecked || streak.key === freeze);
  const draw = daily && (
    <fieldset className="field">
      <legend>Daily draw</legend>
      <Check label="Put it in the daily draw" about={secret ? "A secret quest can't be in it, because the draw shows it." : `Each day ${data.daily_draw_size === 1 ? "1 quest is" : `${data.daily_draw_size} quests are`} drawn from all that are in it, the same for every player. This one counts only on a day when it's drawn.`} checked={daily_draw} disabled={secret} onChange={setDraws} />
    </fieldset>
  );
  const sender = (faked?: Faked) => alone && app.may.manage && <Sender checked={unchecked} onChange={setGame} kept={!!old?.unchecked && old.held} about="For a game without a server. Players can fake it, so it's marked “not checked” and can't give points or items." faked={faked} />;
  return (
    <Sheet kind="goals" old={old} item={item} picked={looks.picked} taken={names.taken} needs={needs} replay={data} word={word} before={looks.withPictures} sure={unchecked && !old?.unchecked && sureOf(word)} faked={(refused) => fakedAt(refused, { list: "goals", key: names.key, held: old?.held }, data)}>
      {(faked) => (
        <>
          {names.fields}
          {!old?.held && (
            <>
              <Pick label="How often it is done" value={kind} onChange={setKind} options={[{ value: "once", label: "Once", about: "With one action, or up to 5 that all have to be done." }, { value: "levels", label: "Level by level", about: "One action, with a level at each count, such as 10, 100 and 1000." }]} />
              {who === "player" && <Pick label="When it starts again" hint={resets === "never" ? "Once it is reached, it stays." : "By UTC. It counts from 0 again, and it can be done again."} value={resets} onChange={setResets} options={[{ value: "never", label: "Never" }, { value: "day", label: "Each day" }, { value: "week", label: "Each week" }, { value: "month", label: "Each month" }]} />}
            </>
          )}
          {draw}
          {!old?.held && (
            <>
              <fieldset className="field">
                <legend>What counts</legend>
                {kind === "levels" ? (
                  <div className="stack">
                    <Action data={data} value={steps[0]!.on} onChange={(on) => change(0, { on })} />
                    <Field label="Count of each level" hint="2 to 10 rising numbers, such as 10 100 1000." className="mono" value={levels} onChange={setLevels} autoComplete="off" wrong={wrongList(levels, 2, 10)} />
                  </div>
                ) : (
                  <div className="stack">
                    {steps.map((step, i) => (
                      <div key={keyOf(step)} className="stack group" role="group" aria-label={`Step ${i + 1}`}>
                        <div className="pair top">
                          <Action data={data} value={step.on} onChange={(on) => change(i, { on })} />
                          <Num label="How many times" hint="An action with an amount counts that many." least={1} most={1e12} value={step.count} onChange={(n) => change(i, { count: n })} />
                        </div>
                        {steps.length > 1 && (
                          <div>
                            <Button kind="plain" icon="trash" aria-label={`Remove step ${i + 1}`} onClick={(e) => takeOut(e.currentTarget, () => setSteps((all) => all.filter((_, at) => at !== i)))}>
                              Remove
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                    {steps.length < 5 && (
                      <div>
                        <Button icon="plus" data-add="" onClick={() => putIn(() => setSteps((all) => [...all, { on: "", count: "1" }]))}>
                          Add a step
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </fieldset>
              {unchecked && !gives.length ? (
                <fieldset className="field">
                  <legend>{FAKED.gives}</legend>
                  <p className="hint">Players can fake this, so it can't give points or items.</p>
                </fieldset>
              ) : (
                <Gifts label={FAKED.gives} hint={`Optional. ${kind === "levels" ? "Each level gives it. " : ""}Up to 5 things.`} goods={data} kinds={["currency", "item"]} bundles most={5} refused={unchecked ? "Players can fake this, so it can't give points or items. Take them out here, or let only your server send the action." : undefined} drafts={gives} onChange={setGives} />
              )}
            </>
          )}
          <More has={old?.held ? "icon, description, on or off" : "who does it, icon, dates, secret"} open={(!!faked && faked.at !== "gives") || undefined}>
            {!old?.held && <Pick label="Who does it" hint={who === "team" ? "Teams must be on in the settings of the app." : undefined} value={who} onChange={setWho} options={[{ value: "player", label: "Each player" }, { value: "team", label: "Each team together" }, { value: "everyone", label: "All players together" }]} />}
            {looks.fields}
            {sender(faked)}
            {!old?.held && (
              <>
                {frozen.length > 0 && <Pick label={FAKED.freeze} value={freeze} onChange={setFreeze} options={[{ value: "", label: "None" }, ...frozen.map((streak) => ({ value: streak.key, label: streak.title }))]} />}
                {faked?.at === "freeze" && <Wrong>{faked.text}</Wrong>}
                {who === "player" && others.length > 0 && (
                  <fieldset className="field">
                    <legend>{FAKED.after}</legend>
                    <p className="hint">It counts from the moment they are done.</p>
                    <div>
                      {others.map((goal) => (
                        <Check key={goal.key} label={goal.title} checked={after.includes(goal.key)} onChange={(checked) => setAfter((all) => (checked ? [...all, goal.key] : all.filter((key) => key !== goal.key)))} />
                      ))}
                    </div>
                    {faked?.at === "after" && <Wrong>{faked.text}</Wrong>}
                  </fieldset>
                )}
                <fieldset className="field">
                  <legend>Only for a time</legend>
                  <p className="hint">In UTC. Leave both empty for an achievement. With a date it is a quest.</p>
                  <div className="pair top">
                    <Moment label="Starts" value={starts} onChange={setStarts} />
                    <Moment label="Ends" value={ends} onChange={setEnds} />
                  </div>
                </fieldset>
                <fieldset className="field">
                  <legend>Secret</legend>
                  <Check label="A player does not see it before they have it" about={daily_draw ? "Not for a quest in the daily draw, because the draw shows it." : undefined} checked={secret} disabled={daily_draw} onChange={setSecret} />
                </fieldset>
              </>
            )}
            <GoalSteam names={atSteam} onChange={setAtSteam} counts={goes} alone={alone} others={elsewhere} has={has} />
            {names.onOff}
          </More>
        </>
      )}
    </Sheet>
  );
}
