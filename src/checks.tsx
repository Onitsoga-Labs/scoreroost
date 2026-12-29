import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { COUNTRIES, countryName, countryOf } from "../worker/countries";
import type { AppLimits, NameChecks, Rewards, Tried, TryPart, WordingTried } from "../worker/contract";
import { REFUSED_NAME_DAYS } from "../worker/end-dates";
import { TRY_LENGTH } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { amount } from "./limit-words";
import { Turn } from "./player-settings";
import { Ask, Button, Field, Fold, Loaded, Meter, Part, State, Suggest, Wrong, count, useWayTo } from "./ui";
import { KIND, WordingOf } from "./wording";

/* The AI checks of an app: their switches in the settings, and on the page of the players the look at the names that are here already. */

type Name = keyof Rewards["checks"];
/** `asks`: the question before it goes off. `off`: what that does. `unseen` is the other way round: it asks before it goes on, because names that nobody checked can then be public. */
const CHECKS = {
  names: {
    name: "Names of players and teams",
    needs: "name_checks",
    on: "New names are checked from now on.",
    ended: "Names are not checked any more.",
    asks: "Turn off the check of names?",
    off: "New names show without a check. Names that wait show now, except those that the word check stopped: they are refused. Names that were refused stay refused.",
  },
  country: {
    name: "Also look at names from the player's country",
    needs: "name_country",
    on: "New names are also judged from the player's country.",
    asks: "Stop looking at the player's country?",
    off: "New names are judged for the whole world only. The countries of names that still wait are deleted now.",
  },
  feedback: {
    name: "Feedback from players",
    needs: "feedback_checks",
    on: "New feedback is checked from now on.",
    ended: "Feedback is not checked any more.",
    asks: "Turn off the check of feedback?",
    off: "New messages get no mark, and the marks you have now go. No message is deleted.",
  },
  calls: {
    name: "Texts and pictures that your server sends",
    needs: "sent_checks",
    on: "Your server can send texts and pictures now.",
    ended: "Your server can't send texts and pictures any more.",
    asks: "Turn off the check of texts and pictures?",
    off: "Every call to /v1/check is refused from now on.",
  },
  unseen: {
    name: "Show names when the model can't answer",
    needs: undefined,
    on: "New names show when the model can't answer.",
    asks: "Show names that no model has looked at?",
    off: "When the model fails, or the day's amount is used up for names from your server, bad names can be public until it answers again.",
  },
} as const;

export function AiChecks({ setup: { checks, check_config: config, names, feedback }, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const live = app.status === "live" && app.may.manage;
  const here = useData<NameChecks>(`${at}/names/check`);
  const ready = here.data?.ready !== false;
  const [asked, setAsked] = useState<Name>();
  const [last, setLast] = useState<Name>(); // The switch that the last try was about.
  useWayTo("checks-names", "checks-unseen", "checks-country");
  const save = useAct(async (which: Name, on: boolean) => {
    setLast(which);
    await api(`${at}/setup`, { method: "POST", body: { checks: { [which]: on }, check: false } });
    await reload();
    setAsked(undefined);
  }, (_, which, on) => (on ? CHECKS[which].on : which === "country" ? "The player's country isn't used any more." : which === "unseen" ? "New names wait until the model has looked at them." : CHECKS[which].ended));
  const wording = (part: keyof Rewards["check_config"], on: boolean) => (
    <WordingOf
      part={part}
      what={part}
      now={config[part]}
      open={live}
      off={on ? undefined : "This check is off, so the wording does nothing yet."}
      without={part === "names" && !checks.country ? ["question_there"] : undefined}
      send={async (words) => {
        await api(`${at}/setup`, { method: "POST", body: { check_config: { [part]: words }, check: false } });
        await reload();
      }}
      trial={part === "pictures" ? () => <p className="quiet small">To try it with a picture, save the wording and send one to <code>POST /v1/check</code>. <a href="/docs/checks#send">How to send one</a></p> : (words, fits) => <Try part={part} words={words} fits={fits} ready={ready} country={checks.country} />}
    />
  );
  // `question_there` counts only while it is asked.
  const own = config.names.changed.some((field) => checks.country || field !== "question_there");
  const turn = (which: Name, possible = true) => ({
    id: `checks-${which}`,
    name: CHECKS[which].name,
    needs: CHECKS[which].needs,
    on: checks[which],
    disabled: !live || save.busy || (!checks[which] && !((ready || which === "unseen") && possible)), // `unseen` asks no model.
    onChange: (on: boolean) => (on !== (which === "unseen") ? void save.act(which, on) : (save.clear(), setAsked(which))),
  });
  const to = (view: string) => ({ to: `/app/${app.id}/settings/${view}`, state: { view: true } });
  const wrong = (which: Name) => save.problem && !asked && last === which && <Wrong>{save.problem.message}</Wrong>;
  return (
    <Part sign="check" title="AI checks" alone>
      <p className="quiet">An AI model on Cloudflare looks at new names, at feedback from players, and at texts and pictures that your server sends. It makes mistakes, so you have the last word, and it never bans a player. <a href="/docs/checks">How the checks work</a></p>
      {!app.may.manage && <p className="quiet">An owner or an admin of {app.workspace.name} can change these.</p>}
      {app.for_children && <p className="quiet">This app is made for children, so these stay off.</p>}
      {!ready && !app.for_children && <p><State is="warn">This copy has no AI model</State> <span className="small">Whoever runs it has to update it first.</span></p>}
      <div className="turns">
        <Turn {...turn("names", !!names)} about={`A new name waits for the check. If it refuses a good one, you can allow it on the player's page. ${own ? "The wording is your studio's own, and only your studio has tested it, so look at what it refuses." : checks.country ? "" : "It catches most names that are bad everywhere, and misses many local swear words."}`}>
          {!names && !checks.names && !app.for_children && <p className="small">Players have no names yet. <Link {...to("names")}>Turn on player names first</Link></p>}
          {checks.names && <p className="small">Names from before are only checked when you ask for it. <Link to={`/app/${app.id}/players`}>Check them on the Players page</Link></p>}
          {wrong("names")}
          {wording("names", checks.names)}
        </Turn>
        <Turn {...turn("unseen", checks.names)} about={<>{checks.unseen ? "A new name still goes to the model first. If the model can't answer, the name shows after the word check alone, and the model looks at it later." : `A new name stays hidden until the model has looked at it, for up to ${REFUSED_NAME_DAYS} days. Only its player sees it.`} <a href="/docs/names#unseen">When to turn it on</a></>}>
          {!checks.names && !app.for_children && <p className="small"><State is="none" icon="lock-simple">{checks.unseen ? "It does nothing while the check of names is off." : "This needs the check of names."}</State>{live && <> <Link to="#checks-names">Turn on that check first</Link></>}</p>}
          {wrong("unseen")}
        </Turn>
        <Turn {...turn("country", checks.names)} about={<>The model also gets the country's name with each new name, such as Portugal, and judges the name for people there too. In our own test it caught only a few more local swear words, for about twice the cost. <a href="/docs/names#country">How it decides</a></>}>
          {!checks.names && !app.for_children && <p className="small"><State is="none" icon="lock-simple">{checks.country ? "It does nothing while the check of names is off." : "This needs the check of names."}</State>{live && <> <Link to="#checks-names">Turn on that check first</Link></>}</p>}
          {wrong("country")}
        </Turn>
        <Turn {...turn("feedback", feedback)} about="Messages that look like insults, threats, ads or scams get a mark, and you can hide those on the Feedback page. You still get every message, and nothing is deleted. The mark can come a little later.">
          {!feedback && !checks.feedback && !app.for_children && <p className="small">Players can't send you feedback yet. <Link {...to("players#feedback")}>Turn on feedback first</Link></p>}
          {wrong("feedback")}
          {wording("messages", checks.feedback)}
        </Turn>
        <Turn {...turn("calls")} about={<>For profile texts, avatars and the like. Your server sends one to <code>POST /v1/check</code> before other players see it, and gets <code>ok</code>, <code>unsure</code> or <code>refuse</code>. <a href="/docs/checks#send">How to send one</a></>}>
          {wrong("calls")}
          {wording("texts", checks.calls)}
          {wording("pictures", checks.calls)}
        </Turn>
        <Cost any={checks.names || checks.feedback || checks.calls} more={checks.country || own} unseen={checks.unseen} />
      </div>
      {asked && (
        <Ask title={CHECKS[asked].asks} yes={asked === "unseen" ? "Show them" : asked === "country" ? "Stop using the country" : "Turn off the check"} busy={save.busy} problem={save.problem} onYes={() => save.act(asked, asked === "unseen")} onNo={() => (setAsked(undefined), save.clear())}>
          <p>{CHECKS[asked].off}</p>
          {asked === "names" && !!here.data?.waiting && <p><b>{count(here.data.waiting)} {here.data.waiting === 1 ? "name waits" : "names wait"}</b> for the check now.</p>}
        </Ask>
      )}
    </Part>
  );
}

/** For somebody who can't change the settings: the same, to read. */
export function ChecksSeen() {
  const { at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  return <Loaded from={setup} height="20rem">{(data) => <AiChecks setup={data} reload={setup.reload} />}</Loaded>;
}

const SAYS: Record<TryPart, Partial<Record<Tried["result"], [is: "good" | "warn" | "bad", words: string]>>> = {
  names: { ok: ["good", "Public"], unsure: ["warn", "Public, and on your list"], refuse: ["bad", "Refused"] },
  messages: { ok: ["good", "No mark"], marked: ["warn", "Marked"] },
  texts: { ok: ["good", "ok"], unsure: ["warn", "unsure"], refuse: ["bad", "refuse"] },
};
const MADE_UP = { names: "A made-up name", messages: "A made-up message", texts: "A made-up text" };
/** By name, because the list shows names. */
const PLACES = COUNTRIES.map((code) => ({ value: code, about: countryName(code) })).sort((a, b) => a.about.localeCompare(b.about, "en"));
/** A country as it was typed: its code or its English name. */
const codeOf = (text: string) => countryOf(text.trim()) ?? PLACES.find(({ about }) => about.toLowerCase() === text.trim().toLowerCase())?.value ?? null;
/** When it goes on, for a person. */
const after = (seconds: number) => (seconds >= 5400 ? `${Math.ceil(seconds / 3600)} hours` : seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : "a minute");

/** One try of the wording on the page, beside ours. A result goes as soon as something it was about changes. */
function Try({ part, words, fits, ready, country: used }: { part: TryPart; words: object | null; fits: boolean; ready: boolean; country: boolean }) {
  const { app, at } = useApp();
  const [text, setText] = useState("");
  const [where, setWhere] = useState("");
  const [said, setSaid] = useState<{ about: string; is?: WordingTried }>();
  const country = part === "names" ? codeOf(where) : null;
  const about = JSON.stringify([words, text.trim(), country]);
  const ask = useAct(async () => {
    setSaid({ about });
    setSaid({ about, is: await api<WordingTried>(`${at}/checks/try`, { method: "POST", body: { part, words, text: text.trim(), ...(country && { country }) } }) });
  }, null);
  const long = text.trim().length > TRY_LENGTH[part] ? `Use ${count(TRY_LENGTH[part])} characters or fewer.` : undefined;
  const lost = where.trim() && !country ? "Pick a country from the list." : undefined;
  const now = said?.about === about ? said : undefined;
  const no = app.for_children ? "An app made for children can't use AI checks, so you can't try a wording here." : ready ? undefined : "You can't try it here, because this copy has no AI model.";
  const line = (name: ReactNode, { result, kind, at_home }: Tried) => {
    const [is, words] = SAYS[part][result]!;
    return (
      <div>
        <dt>{name}</dt>
        <dd>
          <State is={is}>{part === "texts" ? <code>{words}</code> : words}</State>{kind && <span className="quiet">, counts as {KIND[kind]}</span>}
          {at_home && <p className="quiet small">It may be an ordinary word where the player lives.</p>}
        </dd>
      </div>
    );
  };
  return (
    <section className="stack">
      <div className="stack tight">
        <h4>Try it before you save</h4>
        {no ? <p className="quiet small">{no}</p> : app.test_of ? (
          <p className="quiet small">This is a test app, so no model is asked. Write <code>test_refuse</code> or <code>test_unsure</code> to see each result.</p>
        ) : (
          <p className="quiet small">{words && "Nobody has tested your wording but you. "}A try uses a little of the day's amount for AI checks, and we don't keep what you type.{part === "names" && " It asks only the model, not the word lists. A name that our list stops is judged more strictly than here."}</p>
        )}
      </div>
      {!no && (
        <form className="stack" onSubmit={(e) => (e.preventDefault(), fits && !long && !lost && text.trim() && void ask.act())}>
          <Field label={MADE_UP[part]} value={text} onChange={setText} wrong={long} autoComplete="off" spellCheck={false} rows={part === "names" ? undefined : 3} />
          {part === "names" && <Suggest label="Country of the player, if you like" hint={used ? undefined : "The check itself doesn't use it while the switch for the country is off."} value={where} onChange={setWhere} wrong={lost} choices={PLACES} />}
          <div className="row">
            <Button type="submit" icon="magnifying-glass" {...ask.button} failed={!!ask.problem && !!now} disabled={!fits || !!long || !!lost || !text.trim()}>Try it</Button>
            {!fits && <p className="quiet small">Correct the marked fields first.</p>}
          </div>
          {ask.problem && now && <Wrong>{ask.problem.code === "checks_used_up" ? `The day's amount for AI checks is used up for now. Try again in ${after(Number(ask.problem.retry_after))}. What you typed stays here.` : ask.problem.message}</Wrong>}
          <div role="status">
            {now?.is && (
              <dl className="asks">
                {words && line("Your wording", now.is.yours)}
                {line("Our wording", now.is.ours)}
              </dl>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

/** One amount for all checks. The number of the limit is in the spending limits, and here is only what this app used of it. */
function Cost({ any, more, unseen }: { any: boolean; more: boolean; unseen: boolean }) {
  const { app, at } = useApp();
  const line = useData<AppLimits>(any && !app.test_of ? `${at}/limits` : null).data?.lines.find(({ product }) => product === "neurons");
  const most = line?.limit ?? line?.most ?? null;
  return (
    <section className="turn">
      <h3>What the checks cost</h3>
      <p className="quiet">Nothing at first. Cloudflare gives each account 10,000 neurons a day for free, and the checks stop there unless the limit was raised.</p>
      {app.test_of && <p className="small">This is a test app, so nothing goes to a model and nothing is used. <a href="/docs/checks#send">What it answers</a></p>}
      {line && line.used !== null && (
        <div className="used">
          <p><b className="mono">{amount("neurons", line.used, false)}</b> <span className="quiet">{most !== null && `of ${amount("neurons", most, false)} `}neurons used by this app today</span></p>
          {most !== null && <Meter at={most ? line.used / most : 1} />}
        </div>
      )}
      <Fold title="When the day's amount is used up">
        <ul className="dots small quiet">
          <li><b>Names:</b> {unseen ? "New names from players wait until there is room again. Names from your server show and are checked later, except those that the word check stops." : "New names wait until there is room again."}</li>
          <li><b>Feedback:</b> It still arrives, and gets its mark later.</li>
          <li><b>Texts and pictures:</b> The call says when to try again. Until then let a person look, or let it wait.</li>
        </ul>
      </Fold>
      <Fold title="What a neuron is"><p className="quiet small">Cloudflare's unit for AI work. A name takes about 1 to 7.{more && " The player's country or a longer wording makes that more."} A new day starts at midnight UTC.</p></Fold>
      <p className="small"><Link to={`/app/${app.id}/settings/limits`} state={{ view: true }}>See the spending limits</Link></p>
    </section>
  );
}

/** The names that are here from before the check. It is on the page of the players, and only while the check is on. */
export function NamesCheck() {
  const { app, at } = useApp();
  const [asked, setAsked] = useState(false);
  const from = useData<NameChecks>(`${at}/names/check`, 10_000);
  const start = useAct(async () => {
    await api<NameChecks>(`${at}/names/check`, { method: "POST", body: {} });
    await from.reload();
    setAsked(false);
  }, "The check has started. You can leave this page.");
  if (!from.data?.on) return null;
  const { waiting, running, left } = from.data;
  return (
    <Part sign="check" title="AI check of names">
      <p className="quiet">New names are checked by themselves. Names from before the check was on are only checked when you ask for it.</p>
      {waiting > 0 && <p><State is="wait">{count(waiting)} new {waiting === 1 ? "name waits" : "names wait"}</State> <span className="quiet small">Nobody else sees {waiting === 1 ? "it" : "them"} until the check is done.</span></p>}
      {running && <p role="status">Checking the names that are here. <b className="mono">{count(left)}</b> to go.</p>}
      {!running &&
        (app.may.manage ? (
          app.status === "live" && <div><Button onClick={() => setAsked(true)}>Check the names that are here</Button></div>
        ) : (
          <p className="quiet small">An owner or an admin of {app.workspace.name} can start that.</p>
        ))}
      {asked && (
        <Ask title="Check the names that are here?" yes="Check the names" calm busy={start.busy} problem={start.problem} onYes={start.act} onNo={() => (setAsked(false), start.clear())}>
          <p>The model looks at every public name of a player or a team, except those that you kept or allowed, and those on your list that may be ordinary where the player lives. A name that it refuses leaves your boards, and you can allow it on this page.</p>
          {app.test_of ? (
            <p>This is a test app, so nothing goes to a model and it costs nothing.</p>
          ) : (
            <p>It uses up to half of the day's amount for AI checks. With the 10,000 neurons that Cloudflare gives for free, that's about 750 to 3,300 names a day at no cost, or fewer with a longer wording. If you have more, it goes on by itself the next day.</p>
          )}
        </Ask>
      )}
    </Part>
  );
}
