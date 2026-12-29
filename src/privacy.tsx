import { useEffect, useState } from "react";
import { Link } from "react-router";
import { listed } from "../worker/app-object/format";
import { featureWords, notForChildren } from "../worker/children";
import { FEATURES, type Feature, NEED_WORDS, lineOf, needsOf, onIn } from "../worker/consent";
import type { CreationCounts, ProfilePage, ProfileWords, Rewards, SignInWays, SteamSync } from "../worker/contract";
import { QUIET_PLAYER_DAYS, TIMES, type Time, TIME_NAMES } from "../worker/end-dates";
import { PROOFS } from "../worker/numbers";
import { CHECK_FIRST, STORES_CHANGE, STORE_RULES } from "../worker/store-rules";
import { Words, useApp } from "./app";
import { type Problem, api, useAct, useData } from "./api";
import { addressOf, placeOf } from "./features";
import { readyText, wrongNotice } from "./notice";
import { FOR_CHILDREN, NOTHING, asSaid, isSaid } from "./profile";
import { SIGN } from "./signs";
import { Ask, Button, Check, Code, Field, Fold, Icon, Loaded, Num, Part, Pick, State, Trouble, Wrong, count, useWayTo, wrongNumber } from "./ui";
import { SaveRow } from "./unsaved";
import "./settings.css";

/* What a feature needs towards players, beside its switch, and the view "Privacy" of an app's settings. Every word about a need is in worker/consent.ts. */

const NEED_ICON = { ask: SIGN.warning, object: SIGN.stop, notice: SIGN.docs, nothing: SIGN.done } as const;

/** What to do, with the page of the docs. */
const Todo = ({ of }: { of: Feature }) => {
  const [{ todo, docs }] = needsOf([of], "") as [ReturnType<typeof needsOf>[number]];
  return <p className="quiet small"><Words>{todo}</Words> <a href={docs}>Read more<span className="sr"> about: {lineOf(of).name}</span></a></p>;
};

/** Beside a switch or above a Save, so that it is read before the press. Only what needs a yes is open from the start, or a page with five of them would be a wall. */
export const Need = ({ of }: { of: Feature }) => {
  const { needs, why } = lineOf(of);
  return (
    <Fold icon={NEED_ICON[needs]} title={of === "news_push" ? "Ask once more for news" : NEED_WORDS[needs]} open={needs === "ask"}>
      <p className="quiet small"><Words>{why}</Words></p>
      <Todo of={of} />
    </Fold>
  );
};

/** What to look at before a game with this goes to its players: what the stores say, and what nobody has tried for real yet. */
export const CheckFirst = ({ of }: { of: keyof typeof CHECK_FIRST }) => {
  const { store, tried } = CHECK_FIRST[of];
  const rule = of === "rooms" ? undefined : STORE_RULES[of];
  return (
    <Fold icon={SIGN.warning} title="Check before you release">
      <p className="quiet small">{[tried, store].filter(Boolean).join(" ")}</p>
      {rule && (
        <>
          <p className="quiet small">{rule.says}</p>
          <p className="quiet small">{STORES_CHANGE} {rule.from.map(({ name, url }, i) => <span key={url}>{i > 0 && " and "}<a href={url} target="_blank" rel="noreferrer">{name}<span className="sr"> (opens a new tab)</span></a></span>)}.</p>
        </>
      )}
    </Fold>
  );
};

/** One line of the list of what is on. It opens to the reason and to what to do. */
const Line = ({ of }: { of: Feature }) => {
  const { app } = useApp();
  const { name, needs, why } = lineOf(of);
  const at = placeOf(of);
  return (
    <li>
      <details>
        <summary>
          <Icon name={NEED_ICON[needs]} />
          <b>{name}</b>
        </summary>
        <p className="small"><Words>{why}</Words></p>
        <Todo of={of} />
        {at && <p className="small"><Link to={addressOf(at, app)}>Open its settings<span className="sr">: {name}</span></Link></p>}
      </details>
    </li>
  );
};

/** What needs the most work comes first. */
const NEED_ORDER = ["ask", "object", "notice", "nothing"] as const;
const TICKS = FEATURES.filter((name) => lineOf(name).told === "tick");

/** What has to be answered first, then the text for the notice, and last how long things stay. */
export function PrivacyPart({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  useWayTo("notice", "children");
  return (
    <>
      <p className="quiet">You decide how the data of your players is used, so the privacy notice is yours. Everything for it is here. <a href="/docs/privacy">Read more</a></p>
      <ForChildren />
      <Address key={setup.privacy_url} now={setup.privacy_url} reload={reload} />
      <Uses setup={setup} />
      <Times key={TIME_NAMES.map((name) => setup[name]).join()} setup={setup} reload={reload} />
    </>
  );
}

/** What is on now, and the text that names it. The ways to sign in and Steam are no part of the setup. */
function Uses({ setup }: { setup: Rewards }) {
  const { app, at } = useApp();
  const ways = useData<SignInWays>(`/api/studios/${encodeURIComponent(app.workspace.id)}/sign-in`);
  const sync = useData<SteamSync>(`${at}/steam`);
  if (!ways.data || !sync.data) return <Loaded from={(ways.data ? sync : ways) as { data?: unknown; problem?: Problem; reload: () => Promise<void> }} height="20rem">{() => null}</Loaded>;
  const { google, apple, play_games, steam } = ways.data;
  const on = [
    ...onIn({ ...setup, boards: app.boards, steam_sync: sync.data.state !== "off" }).filter((name) => lineOf(name).told !== "tick"),
    ...(!app.for_children && (google.length || apple.length || play_games.length || steam.length) ? (["sign_in"] as const) : []),
    ...(app.hooks?.length ? (["webhooks"] as const) : []),
  ];
  const groups = NEED_ORDER.map((need) => ({ need, names: [...on, "scores" as const, "stats" as const].filter((name) => lineOf(name).needs === need) })).filter(({ names }) => names.length);
  return (
    <>
      <Ready on={on} setup={setup} />
      <Part sign="appSettings" title="What this app uses now">
        <div>
          {groups.map(({ need, names }) => (
            <Fold key={need} icon={NEED_ICON[need]} title={NEED_WORDS[need]} side={<span className="quiet">{names.length}</span>} open={need === "ask"}>
              <ul className="uses">{names.map((name) => <Line key={name} of={name} />)}</ul>
            </Fold>
          ))}
        </div>
      </Part>
    </>
  );
}

/** The ready text. What we cannot know from the settings, the developer ticks. */
function Ready({ on, setup }: { on: Feature[]; setup: Rewards }) {
  const { app } = useApp();
  const [ticks, setTicks] = useState<Feature[]>(() => onIn({ boards: app.boards }).filter((name) => lineOf(name).told === "tick"));
  const can = TICKS.filter((name) => !(app.for_children && lineOf(name).children)); // The rest is closed to an app made for children.
  const text = readyText([...on, ...ticks.filter((name) => can.includes(name))], setup);
  const copy = useAct(async () => {
    await navigator.clipboard.writeText(text).catch(() => {
      throw { code: "no_clipboard", message: "Your browser did not let us copy. Open the text below, select it and copy it." };
    });
  }, "The text is copied. Fill in the square brackets.");
  return (
    <Part sign="docs" title="Text for your privacy notice">
      <p className="quiet">It names what is on now. Tick what else your game does. It is a start and not legal advice.</p>
      <div className="also" role="group" aria-label="What else your game does">
        {can.map((name) => <Check key={name} label={lineOf(name).name} checked={ticks.includes(name)} onChange={(yes) => setTicks((old) => (yes ? [...old, name] : old.filter((one) => one !== name)))} />)}
      </div>
      <div><Button icon="copy" {...copy.button} onClick={copy.act}>Copy the text</Button></div>
      {copy.problem && <Wrong>{copy.problem.message}</Wrong>}
      <Fold title="See the text">
        <p className="quiet small">Fill in the square brackets, and ask a lawyer if you are not sure.</p>
        <Code what="the text" wrap>{text}</Code>
      </Fold>
    </Part>
  );
}

function Address({ now, reload }: { now: string | null; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const live = app.status === "live";
  const [url, setUrl] = useState(now ?? "");
  const wrong = wrongNotice(url);
  const same = url.trim() === (now ?? "");
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { privacy_url: url.trim() || null, check: false } });
    await reload();
  }, () => (url.trim() ? "Your pages link to this notice now." : "Your pages link to no notice any more."));
  return (
    <Part id="notice" sign="locked" title="Address of your privacy notice" side={now ? <State is="good">linked</State> : <State is="none">no notice yet</State>}>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), live && !wrong && !same && save.act())}>
        <Field label="Address of your privacy notice" hideLabel hint="The pages of your public boards, your score cards and your sign-in page link to it." inputMode="url" className="mono" value={url} onChange={(to) => (setUrl(to), save.clear())} maxLength={300} autoComplete="off" spellCheck={false} placeholder="https://game.example/privacy" disabled={!live} wrong={wrong ?? save.problem?.message} />
        <SaveRow dirty={!same} {...save.button} disabled={!live || !!wrong} onUndo={() => (setUrl(now ?? ""), save.clear())}>Save the address</SaveRow>
      </form>
    </Part>
  );
}

/** The answer is part of the profile, which takes all of its words at once. */
function ForChildren() {
  const { app, at, reload } = useApp();
  const live = app.status === "live";
  const page = useData<ProfilePage>(app.test_of ? null : `${at}/profile`);
  const now = asSaid(app.for_children);
  const [said, setSaid] = useState(now);
  useEffect(() => setSaid(now), [now]);
  const save = useAct(async () => {
    // Read again: another tab may have changed the words since.
    const { profile } = await api<ProfilePage>(`${at}/profile`);
    const { screenshots: _, ...words } = profile ?? { screenshots: [] };
    await api(`${at}/profile`, { method: "PUT", body: { ...(profile ? (words as ProfileWords) : { type: "game", name: app.name, ...NOTHING }), for_children: isSaid(said) } });
    await Promise.all([page.reload(), reload()]);
  }, () => (said === "yes" ? "The app is made for children now, and what is not for them is closed." : said === "no" ? "The app is not made for children." : "The question is open again."));
  const left = page.data?.left;
  const stops = save.problem?.features as string[] | undefined;
  return (
    <Part id="children" sign="players" title="Is this app made for children?">
      {app.test_of ? (
        <p className="quiet">A test app goes by the answer of its live app: <b>{FOR_CHILDREN.find(({ value }) => value === now)!.label.toLowerCase()}</b>. <Link to={`/app/${app.test_of.id}/settings/privacy#children`}>Open the live app</Link></p>
      ) : (
        <>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), live && said !== now && save.act())}>
            <Pick label="Is this app made for children?" hideLabel value={said} onChange={(to) => (setSaid(to), save.clear())} options={FOR_CHILDREN.map((one) => ({ ...one, disabled: !live }))} />
            {said === "" && <p className="quiet small">Answer it before players use the app. With a yes, we close what is not for children.</p>}
            {save.problem && <Wrong>{stops ? `First turn off ${featureWords(stops).replace(/ or (?=[^,]*$)/, " and ")}.` : save.problem.message}</Wrong>}
            {(said !== now || save.busy) && <SaveRow dirty={said !== now} {...save.button} disabled={!live} onUndo={() => (setSaid(now), save.clear())}>Save the answer</SaveRow>}
          </form>
          <Fold title="What an app for children can't use" open={said === "yes" && now !== "yes"}>
            <p className="quiet small">If one of these is on, turn it off before you answer yes. We name what is still on when you save.</p>
            <ul className="dots small quiet">{notForChildren.map((one) => <li key={one}>{one[0]!.toUpperCase() + one.slice(1)}</li>)}</ul>
          </Fold>
          {page.problem && <Trouble problem={page.problem} retry={page.reload} />}
          {left && (
            <p className="small">
              From before, {listed([left.messages && `${count(left.messages)} ${left.messages === 1 ? "message" : "messages"}`, left.saves && `${count(left.saves)} ${left.saves === 1 ? "game save" : "game saves"}`, left.proofs && `${count(left.proofs)} ${left.proofs === 1 ? "waiting score" : "waiting scores"}`, left.creations && `${count(left.creations.count)} ${left.creations.count === 1 ? "creation" : "creations"}`].filter((one) => !!one) as string[])} of players are still here.{" "}
              {left.messages > 0 && <Link to={`/app/${app.id}/feedback?state=all`}>Delete the messages</Link>}{left.messages > 0 && left.saves > 0 && " "}
              {left.saves > 0 && <Link to={`/app/${app.id}/settings/players#saves`} state={{ view: true }}>Delete the saves</Link>}{(left.messages > 0 || left.saves > 0) && left.proofs > 0 && " "}
              {left.proofs > 0 && `Waiting scores go when they are answered, or after ${PROOFS.days} days.`}
              {left.creations && <> What players built <Link to={`/app/${app.id}/creations`}>is off</Link>{left.creations.ends_at && ` and is deleted on ${left.creations.ends_at.slice(0, 10)}`}.</>}
            </p>
          )}
        </>
      )}
    </Part>
  );
}

const TIME_WORDS: Record<Time, { label: string; hint: string; goes: (days: number) => string }> = {
  quiet_days: { label: "Inactive players, in days", hint: "Without a sign of the player, such as an event, a save or a message, for this long, a player is deleted with all their data. A guest never stays longer.", goes: (days) => `Every player who was away for more than ${days} days goes, with all their results.` },
  feedback_days: { label: "Feedback from players, in days", hint: "Counted from the day it was sent.", goes: (days) => `All feedback older than ${days} days goes.` },
  ledger_days: { label: "History of points and items, in days", hint: "The lines that explain a balance, and how a player got their items. Balances and items stay.", goes: (days) => `The history of points and items before the last ${days} days goes. Balances and items stay.` },
  log_days: { label: "Events in the log, in days", hint: "What an event counted stays.", goes: (days) => `Events older than ${days} ${days === 1 ? "day" : "days"} leave the log. What they counted stays.` },
};
const LEVELS_GO = "Creations go with their maker. Publishing or changing one counts as a sign, and plays by others do not.";
const inDays = (days: number) => (days === QUIET_PLAYER_DAYS ? "2 years" : `${days} ${days === 1 ? "day" : "days"}`);

/** How long things stay. The longest is the default, and it is fine for most, so the form opens on request. */
function Times({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const live = app.status === "live";
  const kept = Object.fromEntries(TIME_NAMES.map((name) => [name, String(setup[name])])) as Record<Time, string>;
  const [days, setDays] = useState(kept);
  const [asked, setAsked] = useState(false);
  // Levels go with a maker who is away, however many others play them.
  const shown = useData<CreationCounts>(setup.creations ? `${at}/creations/counts` : null).data?.shown;
  const wrong = TIME_NAMES.some((name) => wrongNumber(days[name], TIMES[name].least, TIMES[name].most));
  const changed = TIME_NAMES.filter((name) => Number(days[name]) !== setup[name]);
  const fewer = changed.filter((name) => Number(days[name]) < setup[name]);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { ...Object.fromEntries(changed.map((name) => [name, Number(days[name])])), check: false } });
    setAsked(false);
    await reload();
  }, () => (changed.length === 1 ? `${TIME_WORDS[changed[0]!].label.replace(", in days", "")}: ${inDays(Number(days[changed[0]!]))} now.` : "The new times count from now on."));
  return (
    <Part sign="clock" title="How long data stays">
      <dl className="asks">
        <div><dt>Inactive players</dt><dd>{inDays(setup.quiet_days)}</dd></div>
        <div><dt>Inactive guests</dt><dd>{inDays(Math.min(setup.guest_days, setup.quiet_days))} <Link to={`/app/${app.id}/settings/names`} state={{ view: true }}>Change it<span className="sr">: inactive guests</span></Link></dd></div>
        <div><dt>Feedback</dt><dd>{inDays(setup.feedback_days)}</dd></div>
        <div><dt>History of points and items</dt><dd>{inDays(setup.ledger_days)}</dd></div>
        <div><dt>Events in the log</dt><dd>{inDays(setup.log_days)}</dd></div>
      </dl>
      <Fold title="Set shorter times" icon={SIGN.appSettings}>
        <form className="stack" onSubmit={(e) => (e.preventDefault(), live && !wrong && changed.length && (fewer.length ? setAsked(true) : save.act()))}>
          {TIME_NAMES.map((name) => (
            <Num key={name} label={TIME_WORDS[name].label} hint={`${TIME_WORDS[name].hint}${name === "quiet_days" && setup.creations ? ` ${LEVELS_GO}` : ""} From ${TIMES[name].least} to ${TIMES[name].most}.`} least={TIMES[name].least} most={TIMES[name].most} value={days[name]} onChange={(to) => setDays((old) => ({ ...old, [name]: to }))} disabled={!live} />
          ))}
          <SaveRow dirty={changed.length > 0} {...save.button} disabled={!live || wrong} onUndo={() => (setDays(kept), save.clear())}>Save the times</SaveRow>
          {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
        </form>
      </Fold>
      {asked && (
        <Ask title="Delete data sooner?" yes="Save the times" busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          <ul className="dots">{fewer.map((name) => <li key={name}>{TIME_WORDS[name].goes(Number(days[name]))}{name === "quiet_days" && setup.creations && ` What they built goes too, with the scores and likes of others on it.${shown ? ` ${count(shown)} ${shown === 1 ? "creation is" : "creations are"} shown now.` : ""}`}</li>)}</ul>
          <p>That can start at the next daily clean-up, and you cannot undo it.</p>
        </Ask>
      )}
    </Part>
  );
}
