import { useEffect, useState } from "react";
import { Link } from "react-router";
import { listed } from "../worker/app-object/format";
import { childrenInWords, featureWords } from "../worker/children";
import { FEATURES, type Feature, NEED_WORDS, lineOf, needsOf, onIn } from "../worker/consent";
import type { CreationCounts, ProfilePage, ProfileWords, Rewards, SignInWays, SteamSync } from "../worker/contract";
import { QUIET_PLAYER_DAYS, TIMES, type Time, TIME_NAMES } from "../worker/end-dates";
import { PROOFS } from "../worker/numbers";
import { CHECK_FIRST, STORES_CHANGE, STORE_RULES } from "../worker/store-rules";
import { Words, useApp } from "./app";
import { type Problem, api, useAct, useData } from "./api";
import { readyText, wrongNotice } from "./notice";
import { FOR_CHILDREN, NOTHING, asSaid, isSaid } from "./profile";
import { SIGN } from "./signs";
import { Ask, Button, Check, Code, Field, Icon, Loaded, Num, Part, Pick, State, Trouble, Wrong, count, useTell, useWayTo, wrongNumber } from "./ui";
import "./settings.css";

/* What a feature needs towards players, beside its switch, and the part "Privacy" of an app's settings. Every word about a need is in worker/consent.ts. */

const NEED_ICON = { ask: SIGN.warning, object: SIGN.stop, notice: SIGN.docs, nothing: SIGN.done } as const;

/** What to do, with the page of the docs. */
const Todo = ({ of }: { of: Feature }) => {
  const [{ todo, docs }] = needsOf([of], "") as [ReturnType<typeof needsOf>[number]];
  return <p className="quiet small"><Words>{todo}</Words> <a href={docs}>Read more<span className="sr"> about: {lineOf(of).name}</span></a></p>;
};

/** Beside a switch or above a Save, so that it is read before the press. What to do opens on request, or a page with five of them would be a wall. */
export const Need = ({ of }: { of: Feature }) => {
  const { needs, why } = lineOf(of);
  return (
    <div className="need">
      <Icon name={NEED_ICON[needs]} />
      <div>
        <p className="small"><b>{NEED_WORDS[needs]}.</b> <span className="quiet"><Words>{why}</Words></span></p>
        <details>
          <summary className="small">What to do</summary>
          <Todo of={of} />
        </details>
      </div>
    </div>
  );
};

/** What to look at before a game with this goes to its players: what the stores say, and what nobody has tried for real yet. */
export const CheckFirst = ({ of }: { of: keyof typeof CHECK_FIRST }) => {
  const { store, tried } = CHECK_FIRST[of];
  const rule = of === "rooms" ? undefined : STORE_RULES[of];
  return (
    <div className="need">
      <Icon name={SIGN.warning} />
      <div>
        <p className="small"><b>Check before you release.</b> <span className="quiet">{[tried, store].filter(Boolean).join(" ")}</span></p>
        {rule && (
          <details>
            <summary className="small">What the stores say</summary>
            <p className="quiet small">{rule.says}</p>
            <p className="quiet small">{STORES_CHANGE} {rule.from.map(({ name, url }, i) => <span key={url}>{i > 0 && " and "}<a href={url} target="_blank" rel="noreferrer">{name}<span className="sr"> (opens a new tab)</span></a></span>)}.</p>
          </details>
        )}
      </div>
    </div>
  );
};

/** One line of the list of what is on. It opens to the reason and to what to do. */
const Line = ({ of }: { of: Feature }) => {
  const { name, needs, why } = lineOf(of);
  return (
    <li>
      <details>
        <summary>
          <Icon name={NEED_ICON[needs]} />
          <span><b>{name}</b> <span className="quiet small">{NEED_WORDS[needs]}</span></span>
        </summary>
        <p className="small"><Words>{why}</Words></p>
        <Todo of={of} />
      </details>
    </li>
  );
};

const RANK = { ask: 0, object: 1, notice: 2, nothing: 3 };
const TICKS = FEATURES.filter((name) => lineOf(name).told === "tick");

/** `steam`: read beside the setup, because the connection is no part of it. */
export function PrivacyPart({ setup, steam: sync, reload }: { setup: Rewards; steam: { data?: SteamSync; problem?: Problem; reload: () => Promise<void> }; reload: () => Promise<void> }) {
  const { app } = useApp();
  const ways = useData<SignInWays>(`/api/studios/${encodeURIComponent(app.workspace.id)}/sign-in`);
  useWayTo("privacy", "notice", "children");
  const wait: { data?: unknown; problem?: Problem; reload: () => Promise<void> } | undefined = !ways.data ? ways : !sync.data ? sync : undefined;
  if (!ways.data || !sync.data) return <Part sign="locked" title="Privacy" id="privacy"><Loaded from={wait!} height="20rem">{() => null}</Loaded></Part>;
  const { google, apple, play_games, steam } = ways.data;
  const on = [
    ...onIn({ ...setup, boards: app.boards, steam_sync: sync.data.state !== "off" }).filter((name) => lineOf(name).told !== "tick"),
    ...(!app.for_children && (google.length || apple.length || play_games.length || steam.length) ? (["sign_in"] as const) : []),
    ...(app.hooks?.length ? (["webhooks"] as const) : []),
  ];
  return (
    <Part sign="locked" title="Privacy" id="privacy" side={setup.privacy_url ? <State is="good">notice linked</State> : <State is="none">no notice yet</State>}>
      <p className="quiet">You decide how the data of your players is used, so the privacy notice is yours. Everything for it is here. <a href="/docs/privacy">Read more</a></p>
      <div className="turns">
        <ForChildren />
        <section className="turn">
          <h3>What this app uses now</h3>
          <ul className="uses">{[...on, "scores" as const, "stats" as const].sort((a, b) => RANK[lineOf(a).needs] - RANK[lineOf(b).needs]).map((name) => <Line key={name} of={name} />)}</ul>
        </section>
        <Ready on={on} setup={setup} />
        <Address key={setup.privacy_url} now={setup.privacy_url} reload={reload} />
        <Times key={TIME_NAMES.map((name) => setup[name]).join()} setup={setup} reload={reload} />
      </div>
    </Part>
  );
}

/** The ready text. What we cannot know from the settings, the developer ticks. */
function Ready({ on, setup }: { on: Feature[]; setup: Rewards }) {
  const { app } = useApp();
  const tell = useTell();
  const [ticks, setTicks] = useState<Feature[]>(() => onIn({ boards: app.boards }).filter((name) => lineOf(name).told === "tick"));
  const can = TICKS.filter((name) => !(app.for_children && lineOf(name).children)); // The rest is closed to an app made for children.
  const text = readyText([...on, ...ticks.filter((name) => can.includes(name))], setup);
  const copy = useAct(async () => {
    await navigator.clipboard.writeText(text).catch(() => {
      throw { code: "no_clipboard", message: "Your browser did not let us copy. Open the text below, select it and copy it." };
    });
    tell("The text is copied. Fill in the square brackets.");
  });
  return (
    <section className="turn">
      <h3>Text for your privacy notice</h3>
      <p className="quiet">It names what is on now. Tick what else your game does.</p>
      <div className="also" role="group" aria-label="What else your game does">
        {can.map((name) => <Check key={name} label={lineOf(name).name} checked={ticks.includes(name)} onChange={(yes) => setTicks((old) => (yes ? [...old, name] : old.filter((one) => one !== name)))} />)}
      </div>
      <div><Button icon="copy" {...copy.button} onClick={copy.act}>Copy the text</Button></div>
      {copy.problem && <Wrong>{copy.problem.message}</Wrong>}
      <details>
        <summary>See the text</summary>
        <Code what="the text" wrap>{text}</Code>
      </details>
      <p className="quiet small">It is a start and not legal advice. Fill in the square brackets, and ask a lawyer if you are not sure.</p>
    </section>
  );
}

function Address({ now, reload }: { now: string | null; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const tell = useTell();
  const live = app.status === "live";
  const [url, setUrl] = useState(now ?? "");
  const wrong = wrongNotice(url);
  const same = url.trim() === (now ?? "");
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { privacy_url: url.trim() || null, check: false } });
    await reload();
    tell(url.trim() ? "The address is saved." : "The address is taken away.");
  });
  return (
    <section className="turn" id="notice">
      <h3>Address of your privacy notice</h3>
      <form className="ask" onSubmit={(e) => (e.preventDefault(), live && !wrong && !same && save.act())}>
        <Field label="Address of your privacy notice" hideLabel hint="The pages of your public boards, your score cards and your sign-in page link to it." inputMode="url" className="mono" value={url} onChange={(to) => (setUrl(to), save.clear())} maxLength={300} autoComplete="off" spellCheck={false} placeholder="https://game.example/privacy" disabled={!live} wrong={wrong ?? save.problem?.message} />
        <Button type="submit" {...save.button} disabled={!live || !!wrong || same}>Save the address</Button>
      </form>
    </section>
  );
}

/** The same answer as in the profile, which takes all of its words at once. */
function ForChildren() {
  const { app, at, reload } = useApp();
  const tell = useTell();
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
    tell("The answer is saved.");
  });
  const left = page.data?.left;
  const stops = save.problem?.features as string[] | undefined;
  return (
    <section className="turn" id="children">
      <h3>Is this app made for children?</h3>
      {app.test_of ? (
        <p className="quiet">A test app goes by the answer of its live app: <b>{FOR_CHILDREN.find(({ value }) => value === now)!.label.toLowerCase()}</b>. <Link to={`/app/${app.test_of.id}/settings#children`}>Open the live app</Link></p>
      ) : (
        <>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), live && said !== now && save.act())}>
            <Pick label="Is this app made for children?" hideLabel value={said} onChange={(to) => (setSaid(to), save.clear())} options={FOR_CHILDREN.map((one) => ({ ...one, disabled: !live }))} />
            {said === "yes" ? <p className="quiet small">{childrenInWords()}</p> : said === "" && <p className="quiet small">Answer it before players use the app. With a yes, we close what is not for children.</p>}
            {save.problem && <Wrong>{stops ? `First turn off ${featureWords(stops).replace(/ or (?=[^,]*$)/, " and ")}.` : save.problem.message}</Wrong>}
            {said !== now && <div><Button type="submit" {...save.button} disabled={!live}>Save the answer</Button></div>}
          </form>
          {page.problem && <Trouble problem={page.problem} retry={page.reload} />}
          {left && (
            <p className="small">
              From before, {listed([left.messages && `${count(left.messages)} ${left.messages === 1 ? "message" : "messages"}`, left.saves && `${count(left.saves)} ${left.saves === 1 ? "game save" : "game saves"}`, left.proofs && `${count(left.proofs)} ${left.proofs === 1 ? "waiting score" : "waiting scores"}`, left.creations && `${count(left.creations.count)} ${left.creations.count === 1 ? "creation" : "creations"}`].filter((one) => !!one) as string[])} of players are still here.{" "}
              {left.messages > 0 && <Link to={`/app/${app.id}/feedback?state=all`}>Delete the messages</Link>}{left.messages > 0 && left.saves > 0 && " "}
              {left.saves > 0 && <Link to="#saves">Delete the saves</Link>}{(left.messages > 0 || left.saves > 0) && left.proofs > 0 && " "}
              {left.proofs > 0 && `Waiting scores go when they are answered, or after ${PROOFS.days} days.`}
              {left.creations && <> What players built <Link to={`/app/${app.id}/creations`}>is off</Link>{left.creations.ends_at && ` and is deleted on ${left.creations.ends_at.slice(0, 10)}`}.</>}
            </p>
          )}
        </>
      )}
    </section>
  );
}

const TIME_WORDS: Record<Time, { label: string; hint: string; goes: (days: number) => string }> = {
  quiet_days: { label: "Inactive players, in days", hint: "Without a sign of the player, such as an event, a save or a message, for this long, a player is deleted with all their data. A guest never stays longer.", goes: (days) => `Every player who was away for more than ${days} days goes, with all their results.` },
  feedback_days: { label: "Messages from players, in days", hint: "Counted from the day a message was sent.", goes: (days) => `Every message older than ${days} days goes.` },
  ledger_days: { label: "History of points and items, in days", hint: "The lines that explain a balance, and how a player got their items. Balances and items stay.", goes: (days) => `The history of points and items before the last ${days} days goes. Balances and items stay.` },
  log_days: { label: "Events in the log, in days", hint: "What an event counted stays.", goes: (days) => `Events older than ${days} ${days === 1 ? "day" : "days"} leave the log. What they counted stays.` },
};
const LEVELS_GO = "Creations go with their maker. Publishing or changing one counts as a sign, and plays by others do not.";
const inDays = (days: number) => (days === QUIET_PLAYER_DAYS ? "2 years" : `${days} ${days === 1 ? "day" : "days"}`);

/** How long things stay. The longest is the default, and it is fine for most, so the form opens on request. */
function Times({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const tell = useTell();
  const live = app.status === "live";
  const [days, setDays] = useState(() => Object.fromEntries(TIME_NAMES.map((name) => [name, String(setup[name])])) as Record<Time, string>);
  const [asked, setAsked] = useState(false);
  // Levels go with a maker who is away, however many others play them.
  const shown = useData<CreationCounts>(setup.creations ? `${at}/creations/counts` : null).data?.shown;
  const wrong = TIME_NAMES.some((name) => wrongNumber(days[name], TIMES[name].least, TIMES[name].most));
  const changed = TIME_NAMES.filter((name) => Number(days[name]) !== setup[name]);
  const fewer = changed.filter((name) => Number(days[name]) < setup[name]);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { ...Object.fromEntries(changed.map((name) => [name, Number(days[name])])), check: false } });
    setAsked(false);
    tell("The times are saved.");
    await reload();
  });
  return (
    <section className="turn">
      <h3>How long data stays</h3>
      <p className="quiet">Inactive players {inDays(setup.quiet_days)}, messages {inDays(setup.feedback_days)}, the history of points and items {inDays(setup.ledger_days)}, events in the log {inDays(setup.log_days)}.</p>
      <details>
        <summary>Set shorter times</summary>
        <form className="stack" onSubmit={(e) => (e.preventDefault(), live && !wrong && changed.length && (fewer.length ? setAsked(true) : save.act()))}>
          {TIME_NAMES.map((name) => (
            <Num key={name} label={TIME_WORDS[name].label} hint={`${TIME_WORDS[name].hint}${name === "quiet_days" && setup.creations ? ` ${LEVELS_GO}` : ""} From ${TIMES[name].least} to ${TIMES[name].most}.`} least={TIMES[name].least} most={TIMES[name].most} value={days[name]} onChange={(to) => setDays((old) => ({ ...old, [name]: to }))} disabled={!live} />
          ))}
          <div><Button type="submit" {...save.button} disabled={!live || wrong || !changed.length}>Save the times</Button></div>
          {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
        </form>
      </details>
      {asked && (
        <Ask title="Delete data sooner?" yes="Save the times" busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          <ul className="dots">{fewer.map((name) => <li key={name}>{TIME_WORDS[name].goes(Number(days[name]))}{name === "quiet_days" && setup.creations && ` What they built goes too, with the scores and likes of others on it.${shown ? ` ${count(shown)} ${shown === 1 ? "creation is" : "creations are"} shown now.` : ""}`}</li>)}</ul>
          <p>That can start at the next daily clean-up, and you cannot undo it.</p>
        </Ask>
      )}
    </section>
  );
}
