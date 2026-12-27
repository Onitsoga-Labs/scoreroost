import { useState } from "react";
import { useLocation } from "react-router";
import type { NewsLine, NewsList, Rewards, TemplateLine } from "../worker/contract";
import { INBOX_DAYS, NEWS_DAYS } from "../worker/end-dates";
import { MESSAGE_LIMITS, MOST_LANGUAGES, USUAL, textIn } from "../worker/messages";
import { Words, useApp } from "./app";
import { api, useAct, useData } from "./api";
import { giftWords } from "./gift-picker";
import { MOMENTS, byMoment, isMoment, languageName, stateOf, toSave, withText } from "./message-draft";
import "./messages.css";
import { Need } from "./privacy";
import { NewsRang } from "./push-fields";
import { arrive } from "./shared";
import { Ask, Button, Empty, Field, Go, Loaded, Num, Page, Part, Sign, State, Switch, When, Wrong, count, useNextLine, useTell, wrongNumber } from "./ui";

/*
 * What the developer writes to players: news for all of them, texts that the app sends by itself, and messages to a few.
 * Nothing here says what one player got or read. That is only in the copy of the player's own data.
 */

type Setup = Rewards;

export function Messages() {
  const { app, at } = useApp();
  const live = app.status === "live";
  const setup = useData<Setup>(`${at}/setup`, 30_000);
  const news = useData<NewsList>(`${at}/messages`, 30_000);
  const on = !!setup.data?.messages;
  const from = { data: setup.data && news.data && { setup: setup.data, news: news.data.news }, problem: setup.problem ?? news.problem, reload: () => (void setup.reload(), void news.reload()) };
  return (
    <Page
      title="Messages"
      about="What you write to players. They read it in an inbox inside your game."
      action={
        on && live && app.may.boards && (
          <div className="row">
            {app.may.manage && <Go to="+send">Message a few players</Go>}
            <Go to="+new" icon="plus">Write news</Go>
          </div>
        )
      }
    >
      <Loaded from={from} height="24rem">
        {({ setup: data, news: lines }) =>
          data.messages ? (
            <div className="stack wide">
              <NewsPart lines={lines} setup={data} reload={news.reload} />
              <TextsPart setup={data} reload={setup.reload} />
              <HowItWorks key={`${data.messages.inbox_days} ${data.languages}`} setup={data} reload={setup.reload} />
            </div>
          ) : (
            <div className="stack wide">
              <Off texts={data.templates.filter(({ off }) => !off).length} drafts={lines.filter(({ state }) => state === "draft").length} live={lines.filter(({ state }) => state === "live").length} reload={setup.reload} />
              {lines.some(({ state }) => state === "live") && <NewsPart lines={lines.filter(({ state }) => state === "live")} setup={data} reload={news.reload} />}
            </div>
          )
        }
      </Loaded>
    </Page>
  );
}

/** The first look. One press turns it on, and nothing is sent by that alone, unless texts from before are there. */
function Off({ texts, drafts, live: open, reload }: { texts: number; drafts: number; live: number; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const tell = useTell();
  const live = app.status === "live";
  const turn = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { messages: { inbox_days: USUAL.inbox_days }, check: false } });
    await reload();
    tell("Messages are on.");
  });
  return (
    <Empty sign="message" title="Messages to players are off">
      <p className="quiet">Write news for everyone, remind a player before a streak ends, or answer someone who sent you feedback. Any of it can have a gift. Your game shows the messages, so build an inbox into it first.</p>
      {(texts > 0 || drafts > 0) && <p className="quiet">From before, {[texts && `${texts} ${texts === 1 ? "text" : "texts"} that the app sends by itself`, drafts && `${drafts} ${drafts === 1 ? "draft" : "drafts"}`].filter(Boolean).join(" and ")} will be back when you turn it on.</p>}
      {open > 0 && <p>Players will also see your news again that has not ended yet, and can take its gifts. It is in the list below. End what they should not see.</p>}
      <Need of="inbox" />
      {app.may.manage && live ? (
        <div><Button kind="main" {...turn.button} onClick={turn.act}>Turn on messages</Button></div>
      ) : (
        <p className="quiet">{app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can turn them on.`}</p>
      )}
      {turn.problem && <Wrong>{turn.problem.message}</Wrong>}
      <p><a href="/docs/messages">How to build the inbox</a></p>
    </Empty>
  );
}

/* ---- News ---- */

function NewsPart({ lines, setup, reload }: { lines: NewsLine[]; setup: Setup; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const tell = useTell();
  const [asked, setAsked] = useState<NewsLine>();
  const end = useAct(async ({ id, state }: NewsLine) => {
    await api(`${at}/news/delete`, { method: "POST", body: { id } });
    await reload();
    setAsked(undefined);
    tell(state === "draft" ? "The draft is deleted." : "The news has ended.");
  });
  const next = useNextLine("news", end.busy);
  const open = lines.filter(({ state }) => state !== "ended");
  const over = lines.filter(({ state }) => state === "ended");
  const change = app.may.boards && app.status === "live";
  const line = (one: NewsLine, i: number) => <News key={one.id} one={one} setup={setup} change={change} onEnd={() => (next.from(i), setAsked(one))} />;
  return (
    <Part id="news" title={setup.messages ? "News" : "News from before"}>
      {open.length > 0 ? (
        <ul className="holds news-lines" ref={next.list}>{open.map(line)}</ul>
      ) : lines.length > 0 ? (
        <p className="quiet">No news is live now.</p>
      ) : (
        <Empty sign="message" title="Nothing sent yet">
          <p className="quiet">Write your first news, or let a streak remind its player.</p>
          {change ? <div><Go to="+new" kind="main" icon="plus">Write news</Go></div> : <p className="quiet">{app.may.boards ? "This app takes no change now." : `A member, an admin or an owner of ${app.workspace.name} can write it.`}</p>}
        </Empty>
      )}
      {over.length > 0 && (
        <details>
          <summary>{count(over.length)} that ended</summary>
          <ul className="holds news-lines">{over.map(line)}</ul>
          <p className="quiet small">Ended news goes from this list after {NEWS_DAYS} days.</p>
        </details>
      )}
      {asked && (
        <Ask
          sign="delete"
          title={asked.state === "draft" ? "Delete this draft?" : "End this news now?"}
          yes={asked.state === "draft" ? "Delete the draft" : "End the news"}
          busy={end.busy}
          problem={end.problem}
          onYes={() => end.act(asked)}
          onNo={() => (setAsked(undefined), end.clear())}
        >
          <p><b className="long" dir="auto">{textIn(asked.message.title, null, setup.languages)}</b></p>
          <p>{asked.state === "draft" ? "No player has seen it. You cannot undo it." : `Players no longer see it${asked.message.gift ? ", and nobody can take its gift any more. Who has it already keeps it" : ""}. You cannot undo it.`}</p>
        </Ask>
      )}
    </Part>
  );
}

const STATES = { draft: ["none", "draft"], waits: ["wait", "not started"], live: ["good", "live"], ended: ["none", "ended"] } as const;

function News({ one, setup, change, onEnd }: { one: NewsLine; setup: Setup; change: boolean; onEnd: () => void }) {
  const { app } = useApp();
  const place = useLocation();
  const named = place.hash === `#news-${one.id}`;
  const now = stateOf(one, Date.now() + (app.ahead ?? 0));
  const [is, says] = setup.messages || now === "draft" ? STATES[now] : (["none", "hidden while messages are off"] as const);
  const over = Date.parse(one.ends) <= Date.now() + (app.ahead ?? 0);
  const title = textIn(one.message.title, null, setup.languages);
  const { gift } = one.message;
  return (
    <li id={`news-${one.id}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
      <div className="stack tight">
        <h3 dir="auto">{title}</h3>
        <div className="row small">
          <State is={is}>{says}</State>
          {now === "waits" && <span className="quiet">starts <When time={one.starts} ahead={app.ahead} /></span>}
          <span className="quiet">{over ? "ended" : "ends"} <When time={one.ends} ahead={app.ahead} /></span>
          {one.segment && <span className="quiet">for {setup.segments.find(({ key }) => key === one.segment)?.title ?? one.segment}</span>}
          {one.template && <span className="quiet">made by the app from <code>{one.template}</code></span>}
        </div>
        {now === "draft" && over && <p className="quiet small">Its end is over. Choose a new one to publish it. A draft is deleted {NEWS_DAYS} days after its end.</p>}
        {gift && <p className="small"><Sign of="gives" /> {giftWords(setup, gift)}{now !== "draft" && <span className="quiet">, taken by {count(one.taken)} {one.taken === 1 ? "player" : "players"}</span>}</p>}
        <NewsRang one={one} />
      </div>
      {change && now !== "ended" && (
        <div className="row">
          {setup.messages && <Go to={String(one.id)}>{now === "draft" ? "Continue" : "Change"}<span className="sr"> {title}</span></Go>}
          <Button kind="plain" icon={now === "draft" ? "trash" : undefined} onClick={onEnd}>{now === "draft" ? "Delete" : "End"}<span className="sr"> {title}</span></Button>
        </div>
      )}
    </li>
  );
}

/* ---- Texts that the app sends by itself ---- */

function TextsPart({ setup, reload }: { setup: Setup; reload: () => Promise<void> }) {
  const { app } = useApp();
  const change = app.may.manage && app.status === "live";
  const { templates } = setup;
  return (
    <Part id="texts" title="Sent by the app" side={change && templates.length > 0 && templates.length < MESSAGE_LIMITS.templates && <Go to="text/+new" icon="plus">New text</Go>}>
      {templates.length > 0 ? (
        <>
          <ul className="holds news-lines">{byMoment(templates).map((one) => <Text key={one.key} one={one} setup={setup} change={change} reload={reload} />)}</ul>
          <p className="quiet small">
            {templates.length} of {MESSAGE_LIMITS.templates} texts.
            {change ? " You can turn a text off, but not remove it." : ` ${app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can change them.`}`}
          </p>
        </>
      ) : (
        <>
          <p className="quiet">The app can send a text when something happens to a player, for example when a streak ends soon or a counter is full again.</p>
          {change ? <div><Go to="text/+new" icon="plus">New text</Go></div> : <p className="quiet small">{app.may.manage ? "This app takes no change now." : `An owner or an admin of ${app.workspace.name} can add one.`}</p>}
        </>
      )}
    </Part>
  );
}

function Text({ one, setup, change, reload }: { one: TemplateLine; setup: Setup; change: boolean; reload: () => Promise<void> }) {
  const { at } = useApp();
  const tell = useTell();
  const place = useLocation();
  const named = place.hash === `#text-${one.key}`;
  const [wanted, setWanted] = useState<boolean>(); // What the person wants, until the server said yes or no.
  const turn = useAct(async (off: boolean) => {
    setWanted(off);
    try {
      // The page's copy can be old, and a save writes the whole text.
      const { messages, templates } = await api<Setup>(`${at}/setup`);
      const fresh = templates.find(({ key }) => key === one.key) ?? one;
      await api(`${at}/setup`, { method: "POST", body: { messages: { inbox_days: messages?.inbox_days ?? USUAL.inbox_days, templates: withText(templates, { ...toSave(fresh), off }) }, check: false } });
      await reload();
      tell(`The text ${one.key} is ${off ? "off" : "on"}.`);
    } finally {
      setWanted(undefined);
    }
  });
  const off = wanted ?? one.off;
  const label = isMoment(one.on) ? MOMENTS[one.on].label : one.on;
  return (
    <li id={`text-${one.key}`} ref={named ? (row) => arrive(row, place.key) : undefined} tabIndex={named ? -1 : undefined}>
      <div className="stack tight">
        <h3>{label}</h3>
        <p className="long" dir="auto">{textIn(one.title, null, setup.languages)}</p>
        <p className="quiet small long"><code>{one.key}</code>. <Words>{one.reads}</Words></p>
        {turn.problem && <Wrong>{turn.problem.message}</Wrong>}
      </div>
      <div className="row">
        {change ? <Switch label={off ? "Off" : "On"} checked={!off} disabled={turn.busy} onChange={(on) => turn.act(!on)} /> : <State is={off ? "none" : "good"}>{off ? "off" : "on"}</State>}
        {change && isMoment(one.on) && <Go to={`text/${one.key}`}>Change<span className="sr"> {one.key}</span></Go>}
      </div>
    </li>
  );
}

/* ---- How it works in this app ---- */

const TAG = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;
export const tagsIn = (text: string) => text.toLowerCase().split(/[\s,;]+/).filter(Boolean);
export function wrongTags(text: string) {
  const tags = tagsIn(text);
  const wrong = tags.find((tag) => !TAG.test(tag));
  if (wrong) return `“${wrong}” is not a language. Write its short form, such as en or pt-br.`;
  if (new Set(tags).size < tags.length) return "Name each language once.";
  return !tags.length ? "Name at least one language." : tags.length > MOST_LANGUAGES ? `Use ${MOST_LANGUAGES} languages or fewer.` : undefined;
}

function HowItWorks({ setup, reload }: { setup: Setup; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const tell = useTell();
  const now = setup.messages!;
  const [languages, setLanguages] = useState(setup.languages.join(", "));
  const [days, setDays] = useState(String(now.inbox_days));
  const [asked, setAsked] = useState(false);
  const wrong = wrongTags(languages);
  const same = tagsIn(languages).join() === setup.languages.join() && Number(days) === now.inbox_days;
  const fits = !wrong && !!days.trim() && !wrongNumber(days, 1, INBOX_DAYS);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { messages: { inbox_days: Number(days) }, languages: tagsIn(languages), check: false } });
    await reload();
    tell("The settings for messages are saved.");
  });
  const off = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { messages: null, check: false } });
    setAsked(false);
    await reload();
    tell("Messages are off.");
  });
  if (!app.may.manage || app.status !== "live")
    return (
      <Part title="Settings">
        <p className="quiet">You write in {setup.languages.map(languageName).join(", ")}. A message without an end of its own is deleted after {now.inbox_days} {now.inbox_days === 1 ? "day" : "days"}.</p>
      </Part>
    );
  return (
    <Part title="Settings" id="settings">
      <form className="stack" onSubmit={(e) => (e.preventDefault(), fits && !same && save.act())}>
        <Field label="Languages you write in" hint="Short forms with commas between them, such as en, de, pt-br. A player who reads none of them gets the first one." className="mono" value={languages} onChange={setLanguages} autoComplete="off" autoCapitalize="none" spellCheck={false} wrong={wrong} />
        <Num label="Days until a message is deleted" hint={`Counted from the day it was sent, from 1 to ${INBOX_DAYS}. A message can have an end of its own.`} least={1} most={INBOX_DAYS} value={days} onChange={setDays} />
        {save.problem && <Wrong>{save.problem.message}</Wrong>}
        <div><Button type="submit" {...save.button} disabled={!fits || same}>Save the settings</Button></div>
      </form>
      <Need of="inbox" />
      <div><Button kind="plain" onClick={() => setAsked(true)}>Turn messages off</Button></div>
      {asked && (
        <Ask title="Turn messages off?" yes="Turn messages off" busy={off.busy} problem={off.problem} onYes={off.act} onNo={() => (setAsked(false), off.clear())}>
          <p>Nothing new is sent, and players no longer see your news. They can still read and delete the messages they have, but not take a gift.</p>
          {now.push && <p>Push goes off too, and every player's devices are deleted. If you turn it on again, each game has to send them again.</p>}
          <p>Your texts, drafts and news stay here. If you turn messages on again, players see all news again that has not ended by then. End it first if they should not.</p>
        </Ask>
      )}
    </Part>
  );
}
