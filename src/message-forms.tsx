import { type FormEvent, type ReactNode, Suspense, lazy, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { MessageGift, MessagesSent, NewsLine, NewsList, Rewards, SavedRewards, TemplateLine } from "../worker/contract";
import { INBOX_DAYS } from "../worker/end-dates";
import { iconPath, pictureIn } from "../worker/looks";
import { MESSAGE_LIMITS, MOST_BEFORE, TRIGGER, USUAL, fillText, namesInTexts, ownOf, takesADay, textIn } from "../worker/messages";
import { idForm } from "../worker/numbers";
import type { Texts } from "../worker/texts";
import { useApp } from "./app";
import { type Problem, api, useAct, useCheck, useData } from "./api";
import { Token } from "./badge";
import { Rules } from "./boards";
import { Gifts, type Goods, draftsOf, giftWords, readGifts } from "./gift-picker";
import { useAddress } from "./logo-field";
import { BannerField, type Chosen, useUpload } from "./looks";
import {
  EXAMPLE, MOMENTS, type Moment, aboutText, OFFERED, idsIn, inUtc, isMoment, lacksText, languageName, languagesOf, local, readsIn, readyFor, textsOf, thingsFor, withText, wrongNames, wrongText, wrongTimes, writtenOf,
} from "./message-draft";
import "./messages.css";
import { Reach, Sound, useNewsPush, useTextPush } from "./push-fields";
import { wrongName } from "./reward-kit";
import { Gone } from "./shared";
import { SaveRow, useUnsaved } from "./unsaved";
import { Ask, Button, Check, Field, Go, Icon, Loaded, Num, Page, Pick, Sign, Wrong, count, wrongNumber } from "./ui";

/* The forms for what players read: news, a text that the app sends by itself, and a message to a few players. Beside each is what a player reads, in the language that the person looks at. */

const IconField = lazy(() => import("./icon-field")); // It has the words of every drawing.

type Old = { title: Texts | null; text: Texts; friend?: Texts; icon?: string | null; picture?: string | null };

const back = (app: string) => `/app/${app}/messages`;
const None = ({ title = "Messages", text }: { title?: string; text: string }) => <Gone title={title} text={text} to={back(useApp().app.id)} label="See the messages" />;

/** Why this person cannot write here now, or nothing. */
function useClosed(right: "boards" | "manage") {
  const { app } = useApp();
  if (!app.may[right]) return `Your role in ${app.workspace.name} does not allow you to change this. Ask its owner or an admin.`;
  return app.status === "live" ? undefined : "This app takes no change now.";
}

const MARKED = 12; // From here on the languages are a menu, and a mark there says which ones are still empty.
/** The words, the icon and the picture of one message. */
function useWriting(languages: string[], old?: Old) {
  const [all] = useState(() => languagesOf(languages, old));
  const [written, setWritten] = useState(() => writtenOf(all, old));
  const [language, setLanguage] = useState(all[0]!);
  const [icon, setIcon] = useState<Chosen>({ value: old?.icon ?? null });
  const [picture, setPicture] = useState<Chosen>({ value: old?.picture ?? null });
  const upload = useUpload();
  const [iconAt, pictureAt] = [useAddress(icon.file), useAddress(picture.file)];
  const words = written[language]!;
  const set = (some: Partial<typeof words>) => setWritten((now) => ({ ...now, [language]: { ...now[language]!, ...some } }));
  const reads = readsIn(written, language);
  const first = written[all[0]!]!;
  const hasIcon = !!icon.file || icon.value !== null;
  const at = icon.file ? iconAt : hasIcon ? iconPath(icon.value, "goal") : undefined;
  return {
    all,
    language,
    written,
    lacks: lacksText(written),
    empty: !Object.values(written).some(({ title, text }) => title.trim() || text.trim()),
    /** Puts ready words in the first language. */
    fill: (ready: { title: string; text: string }) => (setLanguage(all[0]!), setWritten((now) => ({ ...now, [all[0]!]: { title: ready.title, text: ready.text } }))),
    texts: () => textsOf(written),
    looks: { icon: icon.value, picture: picture.value },
    /** All that was typed or chosen here, to tell if something is not saved. */
    now: [written, icon.value, picture.value, !!icon.file, !!picture.file],
    withPictures: async () => ({ icon: await upload("icon", icon), picture: await upload("banner", picture) }),
    fields: (hint: ReactNode, wrong?: string) => (
      <>
        {all.length > 1 && <Pick label="Language" hint="You see one at a time, here and in the preview." value={language} onChange={setLanguage} options={all.map((value) => ({ value, label: `${languageName(value)}${all.length > MARKED && readsIn(written, value) !== value ? " (no text yet)" : ""}` }))} />}
        <Field key={`title ${language}`} label="Title" value={words.title} onChange={(title) => set({ title })} autoComplete="off" lang={language} wrong={wrongText(words.title, MESSAGE_LIMITS.title)} />
        <Field key={`text ${language}`} label="Text" hint={hint} rows={4} value={words.text} onChange={(text) => set({ text })} wrong={wrongText(words.text, MESSAGE_LIMITS.text) ?? wrong} />
        {reads !== null && reads !== language && <p className="quiet small">There is no text in {languageName(language)} yet, so these players read {languageName(reads)}.</p>}
      </>
    ),
    more: (
      <details open={!!old?.icon || !!old?.picture}>
        <summary>Icon and picture</summary>
        <div className="stack wide">
          {hasIcon ? (
            <div className="stack">
              <Suspense fallback={<div role="status" className="loading" style={{ height: "32rem" }}><span className="sr">Loading</span></div>}>
                <IconField value={icon.value} file={icon.file} kind="goal" preview={(icon) => <Token icon={icon} levels={0} />} onChange={(value, file) => setIcon({ value, file })} />
              </Suspense>
              <div><Button kind="plain" icon="trash" onClick={() => setIcon({ value: null })}>Take the icon away</Button></div>
            </div>
          ) : (
            <div className="stack tight">
              <h3>Icon</h3>
              <p className="quiet small">Optional. A small drawing beside the title.</p>
              <div><Button icon="plus" onClick={() => setIcon({ value: "medal" })}>Add an icon</Button></div>
            </div>
          )}
          <div className="stack tight">
            <h3>Picture</h3>
            <BannerField shown={picture.value && `/picture/${pictureIn(picture.value)}`} file={picture.file} hint="Optional. A wide picture above the title." onChange={(file) => setPicture({ value: null, file })} />
          </div>
        </div>
      </details>
    ),
    /** `values`: what the names in brackets become. */
    preview: (values: Record<string, string | number> = {}, gift?: string) => {
      const shown = written[reads ?? all[0]!] ?? first;
      const wide = pictureAt ?? (picture.value && `/picture/${pictureIn(picture.value)}`);
      return (
        <div className="shown-message" lang={reads ?? undefined}>
          {wide && <img src={wide} alt="" width="1200" height="400" />}
          <div className="head">
            {at && <Token icon={at} levels={0} size={40} />}
            <b dir="auto">{shown.title.trim() ? fillText(shown.title, values) : <span className="unwritten">Your title</span>}</b>
          </div>
          <p dir="auto">{shown.text.trim() ? fillText(shown.text, values) : <span className="unwritten">Your text</span>}</p>
          {gift && <p className="gift"><Icon name="gift" />{gift}</p>}
        </div>
      );
    },
    /** What the preview is, for the heading over it. */
    seen: all.length > 1 ? `What a player reads in ${languageName(language)}` : "What a player reads",
  };
}

/** What the player takes in the message, or null for nothing. */
function useGift(goods: Goods, old?: MessageGift[] | null) {
  const [drafts, setDrafts] = useState(() => draftsOf(old ?? []));
  const gift = readGifts(goods, drafts) as MessageGift[] | null; // The form offers no achievement.
  return {
    gift,
    drafts,
    wrong: drafts.length > 0 && !gift,
    fields: <Gifts label="Gift" hint={`Optional, up to ${MESSAGE_LIMITS.gifts} things. The player takes it in the message, and each player gets it once.`} goods={goods} kinds={["currency", "item"]} bundles most={MESSAGE_LIMITS.gifts} drafts={drafts} onChange={setDrafts} />,
  };
}

/** The form at the left, and beside it what a player reads and the buttons. The question has a form of its own, and a form can't hold another one. */
const Sheet = ({ title, onSubmit, side, ask, children }: { title: string; onSubmit: () => void; side: ReactNode; ask?: ReactNode; children: ReactNode }) => (
  <Page logo={<Sign of="message" />} title={title}>
    <form className="sheet" onSubmit={(e: FormEvent) => (e.preventDefault(), onSubmit())}>
      <div className="stack wide">{children}</div>
      <aside className="reads">{side}</aside>
    </form>
    {ask}
  </Page>
);

/* ---- News ---- */

export function EditNews() {
  const { news: id } = useParams();
  const { at } = useApp();
  const closed = useClosed("boards");
  const setup = useData<Rewards>(`${at}/setup`);
  const news = useData<NewsList>(`${at}/messages`);
  if (closed) return <None text={closed} />;
  const from = { data: setup.data && news.data && { setup: setup.data, news: news.data }, problem: setup.problem ?? news.problem, reload: () => (void setup.reload(), void news.reload()) };
  return (
    <Loaded from={from} height="60vh">
      {({ setup, news }) => {
        const old = news.news.find((one) => String(one.id) === id);
        if (!setup.messages) return <None text="Messages to players are off. Turn them on first." />;
        if (id && !old) return <None title="No news here" text="This news is not there any more. It may be deleted." />;
        if (old?.state === "ended") return <None text="This news has ended, so it cannot change any more. Write a new one." />;
        return <NewsForm key={id ?? ""} old={old} setup={setup} rows={news.gift_rows} />;
      }}
    </Loaded>
  );
}

const WEEK = 7 * 86_400_000;

function NewsForm({ old, setup, rows }: { old?: NewsLine; setup: Rewards; rows: NewsList["gift_rows"] }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const now = Date.now() + (app.ahead ?? 0);
  const live = old?.state === "live";
  const begun = live && Date.parse(old.starts) <= now ? Date.parse(old.starts) : undefined;
  const writing = useWriting(setup.languages, old?.message);
  const gifts = useGift(setup, old?.message.gift);
  const [segment, setSegment] = useState(old?.segment ?? "");
  const [from, setFrom] = useState(old?.from ?? "signed_in");
  const [starts, setStarts] = useState(old && begun === undefined && Date.parse(old.starts) > now ? local(Date.parse(old.starts)) : null);
  const [ends, setEnds] = useState(() => local(old ? Date.parse(old.ends) : now + WEEK));
  const [asked, setAsked] = useState(false);
  const wrong = wrongTimes({ starts, ends }, now, INBOX_DAYS, begun);
  const gift = segment ? null : gifts.gift;
  const push = useNewsPush(setup, !!gift, ends, old);
  const lacks = writing.lacks ?? (!segment && gifts.wrong ? "One part of the gift is not right yet." : starts === "" ? "Choose when it starts." : !ends ? "Choose when it ends." : wrong.starts || wrong.ends ? "One of the times is not right yet." : push.lacks);
  const segments = setup.segments.filter(({ key, off }) => !off || key === segment);
  const mayPublish = (!gift && !push.rings) || app.may.manage; // As for points: who may not give those writes a draft. A push rings on every device.

  const typed = JSON.stringify([writing.now, gifts.drafts, segment, from, starts, ends, push.sent]);
  const [began] = useState(typed);
  const dirty = typed !== began;
  useUnsaved(dirty && !live); // The row of a live one says it itself.

  const send = async (draft: boolean) => {
    const message = { ...writing.texts(), data: old?.message.data ?? null, group: old?.message.group ?? null, ...push.look, ...(await writing.withPictures()), gift };
    const news = { message, ...push.sent, segment: segment || null, from, ...(begun === undefined && starts && { starts: new Date(starts).toISOString() }), ends: new Date(ends).toISOString() };
    const { id } = await api<{ id: number }>(`${at}/news${draft ? "/save" : ""}`, { method: "POST", body: { ...(old && { id: old.id }), news } });
    go(`${back(app.id)}#news-${id}`);
  };
  const publish = useAct(() => send(false), live ? "The news is saved." : starts ? "The news is set. It starts by itself." : "The news is published.");
  const keep = useAct(() => send(true), "The draft is saved. No player sees it.");
  const problem: Problem | undefined = asked ? undefined : (publish.problem ?? keep.problem);
  const at_ = (text: string) => (text ? `This is ${inUtc(new Date(text).getTime())}.` : "In your time zone.");

  return (
    <Sheet
      title={live ? "Change news" : old ? "Continue the draft" : "Write news"}
      onSubmit={() => !lacks && mayPublish && (live ? void publish.act() : setAsked(true))}
      ask={
        asked && (
          <Ask title="Publish this news?" yes="Publish it" calm busy={publish.busy} problem={publish.problem} onYes={publish.act} onNo={() => (setAsked(false), publish.clear())}>
            <p>{segment ? `Players in “${segments.find(({ key }) => key === segment)?.title ?? segment}”` : "All players"} {push.onlyRings ? "hear it once, and it isn't in the inbox" : `see it ${starts ? `from ${inUtc(new Date(starts).getTime())}` : "from now on"}`}. You can change or end it later, but it can't go back to a draft.</p>
            {push.rings && <Reach />}
            {gift && <p>{from === "everyone" ? "Every player, and every guest from before the start," : "Every player who signed in"} can take {giftWords(setup, gift)} once. You can't take a gift back from everyone at once.</p>}
            {gift && <p>About {count(takesADay(rows[from], gift.length))} players can take it in your game on one day, with the limits of this app. The others can take it the next day, until the news ends.</p>}
          </Ask>
        )
      }
      side={
        <>
          <h2>{writing.seen}</h2>
          {writing.preview({}, gift ? giftWords(setup, gift) : undefined)}
          <p className="quiet small">Your game draws the message itself, so it can look different there.</p>
          <p role="status">{lacks ?? (!mayPublish && `Only an owner or an admin of ${app.workspace.name} can ${live ? "change" : "publish"} news ${gift ? "with a gift" : "that rings"}.${live ? "" : " You can save it as a draft."}`)}</p>
          {problem && <Wrong>{problem.message}</Wrong>}
          {live ? (
            <>
              <SaveRow dirty={dirty} {...publish.button} disabled={!!lacks || !mayPublish}>Save the news</SaveRow>
              <div><Go to={back(app.id)} kind="plain">Cancel</Go></div>
            </>
          ) : (
            <div className="row">
              <Button type="submit" kind="main" disabled={!!lacks || !mayPublish || keep.busy}>Publish</Button>
              <Button {...keep.button} disabled={!!lacks || publish.busy} onClick={() => keep.act()}>Save as a draft</Button>
              <Go to={back(app.id)} kind="plain">Cancel</Go>
            </div>
          )}
        </>
      }
    >
      {writing.fields("Plain text, with line breaks if you like.")}
      {segments.length > 0 && (
        <Pick
          label="Who sees it"
          hint={gifts.gift && !segment ? "News with a gift is for every player, so a segment needs one without." : "A segment is a group of players that you described under Players."}
          value={segment}
          onChange={setSegment}
          options={[{ value: "", label: "Every player" }, ...segments.map(({ key, title }) => ({ value: key, label: title, disabled: !!gifts.gift && key !== segment }))]}
        />
      )}
      {!segment && gifts.fields}
      {gift && (
        <Pick
          label="Who can take the gift in the game"
          value={from}
          onChange={setFrom}
          options={[
            { value: "signed_in", label: "Players who signed in", about: "Anyone can make new guests without end, so this is the safer choice." },
            { value: "everyone", label: "Guests too", about: "Only guests who played before the news starts." },
          ]}
        />
      )}
      {begun === undefined ? (
        <>
          <Pick label="When it starts" value={starts === null ? "now" : "later"} onChange={(to) => setStarts(to === "now" ? null : local(now + 3_600_000))} options={[{ value: "now", label: "When I publish it" }, { value: "later", label: "At a set time" }]} />
          {starts !== null && <Field label="Start" hint={at_(starts)} type="datetime-local" value={starts} onChange={setStarts} wrong={wrong.starts} />}
        </>
      ) : (
        <p className="quiet">It started on {inUtc(begun)}, so the start can't change any more.</p>
      )}
      <Field label="End" hint={`${at_(ends)} Up to ${INBOX_DAYS} days after the start.`} type="datetime-local" value={ends} onChange={setEnds} wrong={wrong.ends} />
      {push.fields}
      {writing.more}
    </Sheet>
  );
}

/* ---- A text that the app sends by itself ---- */

export function EditText() {
  const { key } = useParams();
  const { at } = useApp();
  const closed = useClosed("manage");
  const setup = useData<Rewards>(`${at}/setup`);
  if (closed) return <None text={closed} />;
  return (
    <Loaded from={setup} height="60vh">
      {(data) => {
        const old = data.templates.find((one) => one.key === key);
        if (!data.messages) return <None text="Messages to players are off. Turn them on first." />;
        if (key && (!old || !isMoment(old.on))) return <None title="No text here" text="This app has no text with that key that you can change here." />;
        if (!key && data.templates.length >= MESSAGE_LIMITS.templates) return <None text={`An app can have ${MESSAGE_LIMITS.templates} texts. Change one that you no longer need.`} />;
        return <TextForm key={key ?? ""} old={old} setup={data} />;
      }}
    </Loaded>
  );
}

function freeKey(on: Moment, taken: { key: string }[]) {
  const name = on.replaceAll(".", "-");
  let key = name;
  for (let n = 2; taken.some((one) => one.key === key); n++) key = `${name}-${n}`;
  return key;
}

function TextForm({ old, setup }: { old?: TemplateLine; setup: Rewards }) {
  const { app, at } = useApp();
  const go = useNavigate();
  // Another page can link to a new text for one moment, such as the rooms.
  const [query] = useSearchParams();
  const asked = query.get("on") ?? "";
  const chosen = !old && isMoment(asked); // Then the long list of moments is no question any more.
  const [on, setOn] = useState<Moment>(old && isMoment(old.on) ? old.on : isMoment(asked) ? asked : "goal.done");
  const [of, setOf] = useState(old?.of ?? (TRIGGER[on].of instanceof Array && TRIGGER[on].of.includes(query.get("of") ?? "") ? query.get("of")! : ""));
  const [own, setOwn] = useState<string>();
  const [top, setTop] = useState(String(old?.top ?? USUAL.top));
  const [before, setBefore] = useState(String(old?.hours_before ?? USUAL.hours_before));
  const [gone, setGone] = useState(old?.ends_hours ? String(old.ends_hours) : "");
  const [off, setOff] = useState(old?.off ?? false);
  const writing = useWriting(setup.languages, old);
  const { names } = TRIGGER[on];
  const extra = ownOf(on, of);
  const moment = MOMENTS[on];
  const things = thingsFor(on, { ...setup, boards: app.boards });
  const key = old?.key ?? own ?? freeKey(on, setup.templates);
  const taken = !old && setup.templates.some((one) => one.key === key);
  const wrong = wrongNames(on, writing.written);
  const numbers = (extra === "top" && !!wrongNumber(top, 1, 1000)) || (extra === "hours_before" && !!wrongNumber(before, 1, MOST_BEFORE)) || !!wrongNumber(gone, 1, 720, true);
  const push = useTextPush(setup, on, writing, old);
  const lacks = writing.lacks ?? push.lacks ?? (wrong ? "A name in the text is not right." : !key || wrongName(key) || taken ? "Write another key." : numbers || (extra === "top" && !top.trim()) || (extra === "hours_before" && !before.trim()) ? "One number is not right yet." : undefined);
  const item = (looks: { icon: string | null; picture: string | null }) => ({
    key, on, of: of || null, ...writing.texts(), data: old?.data ?? null, ...looks, group: old?.group ?? null, ends_hours: gone.trim() ? Number(gone) : null,
    ...(extra === "top" && { top: Number(top) }), ...(extra === "hours_before" && { hours_before: Number(before) }),
    ...push.sent, off,
  });
  const inbox_days = setup.messages!.inbox_days;
  // The server explains it, so that this page and the engine cannot disagree.
  const { said, wrong: refused } = useCheck<SavedRewards>(`${at}/setup`, lacks ? "" : JSON.stringify({ messages: { inbox_days, templates: [item(writing.looks)] }, check: true }));
  const no = lacks ? undefined : refused;
  const reads = said?.templates?.[0]?.reads ?? old?.reads;
  const typed = JSON.stringify([writing.now, on, of, own, top, before, gone, off, push.sent]);
  const [began] = useState(typed);
  const dirty = typed !== began;
  useUnsaved(dirty && !old);
  const save = useAct(async () => {
    const sent = item(await writing.withPictures());
    const now = await api<Rewards>(`${at}/setup`); // Somebody may have changed another text of this kind since.
    await api(`${at}/setup`, { method: "POST", body: { messages: { inbox_days: now.messages?.inbox_days ?? inbox_days, templates: withText(now.templates, sent) }, check: false } });
    go(`${back(app.id)}/+texts#text-${key}`);
  }, `The text is ${old ? "saved" : "made"}.`);
  const values = { ...EXAMPLE, title: typeof TRIGGER[on].of !== "string" ? EXAMPLE.title! : things.find((one) => one.key === of)?.title ?? things[0]?.title ?? EXAMPLE.title! };
  return (
    <Sheet
      title={old ? `Change ${old.key}` : "New text"}
      onSubmit={() => !lacks && !no && void save.act()}
      side={
        <>
          <h2>{writing.seen}</h2>
          {writing.preview(names ? values : {})}
          {names && names.length > 0 && <p className="quiet small">The names in brackets are filled in here with made-up values.</p>}
          <div aria-live="polite">{no ? <Wrong>{no}</Wrong> : reads && !lacks && <Rules reads={reads} />}</div>
          <p role="status">{lacks}</p>
          {save.problem && <Wrong>{save.problem.message}</Wrong>}
          {old ? (
            <>
              <SaveRow dirty={dirty} {...save.button} disabled={!!lacks || !!no}>Save the text</SaveRow>
              <div><Go to={`${back(app.id)}/+texts`} kind="plain">Cancel</Go></div>
            </>
          ) : (
            <div className="row">
              <Button type="submit" kind="main" {...save.button} disabled={!!lacks || !!no}>Make the text</Button>
              <Go to={`${back(app.id)}/+texts`} kind="plain">Cancel</Go>
            </div>
          )}
        </>
      }
    >
      {old ? (
        <>
          <p className="quiet">{moment.about}</p>
          <p className="quiet">A change also shows in messages that players have already.{names === null && " If you add a new name in brackets, those messages show the brackets. Make a new text for that."}</p>
        </>
      ) : chosen ? (
        <p>{aboutText({ on, of: of || null })}</p>
      ) : (
        <Pick label="When it is sent" value={on} onChange={(to) => (setOn(to), setOf(""))} options={OFFERED.map((value) => ({ value, label: MOMENTS[value].label, about: MOMENTS[value].about }))} />
      )}
      {moment.thing && !(chosen && of) &&
        (things.length || of ? (
          <Pick label={`For which ${moment.thing}`} hint={`A text for one of them is sent before one for all.${on === "room" ? " A reminder before a turn ends, and news that someone played against what they left behind, only go out with a text of their own." : ""}`} value={of} onChange={setOf} options={[{ value: "", label: on === "room" ? "All but the two that need their own text" : "All of them" }, ...(of && !things.some(({ key }) => key === of) ? [{ value: of, label: of }] : []), ...things.map(({ key, title }) => ({ value: key, label: title }))]} />
        ) : (
          <p className="quiet">This app has no {moment.thing} yet that fits, so nothing is sent until there is one.</p>
        ))}
      {writing.empty && <div><Button onClick={() => writing.fill(readyFor(on, of))}>Start from our text</Button></div>}
      {writing.fields(names === null ? <>Your server fills in names in curly brackets, such as <code>{"{city}"}</code>.</> : names.length ? <>It can use {names.map((name, i) => <span key={name}>{i > 0 && " and "}<code>{`{${name}}`}</code></span>)}.</> : undefined, wrong)}
      {extra === "top" && <Num label="How many places get it" hint="From 1 to 1000." least={1} most={1000} value={top} onChange={setTop} />}
      {extra === "hours_before" && <Num label="Hours before" hint={on === "room" ? `From 1 to ${MOST_BEFORE}, before the time for the turn is over. In a turn shorter than twice that, it's sent when half the time is left.` : `From 1 to ${MOST_BEFORE}.`} least={1} most={MOST_BEFORE} value={before} onChange={setBefore} />}
      {push.fields}
      <Num label="Hours until it is deleted" hint={`Optional, from 1 to 720. Empty means after ${inbox_days} ${inbox_days === 1 ? "day" : "days"}, as in the settings.`} least={1} most={720} optional value={gone} onChange={setGone} />
      {writing.more}
      {!old && <Field label="Key" hint="Its short name in your code and in the API. You can't change it later." className="mono" value={key} onChange={setOwn} maxLength={32} autoComplete="off" spellCheck={false} wrong={taken ? "This app has one with that key." : wrongName(key)} />}
      {old && (
        <fieldset className="field">
          <legend>On or off</legend>
          <Check label="On" about="While it's off, nothing new is sent with it. Players keep the messages they have, and see your changes in them." checked={!off} onChange={(on) => setOff(!on)} />
        </fieldset>
      )}
    </Sheet>
  );
}

/* ---- A message to a few players ---- */

export function SendMessage() {
  const { at } = useApp();
  const closed = useClosed("manage");
  const setup = useData<Rewards>(`${at}/setup`);
  const [round, setRound] = useState(0);
  if (closed) return <None text={closed} />;
  return (
    <Loaded from={setup} height="60vh">
      {(data) => (data.messages ? <SendForm key={round} setup={data} again={() => setRound(round + 1)} /> : <None text="Messages to players are off. Turn them on first." />)}
    </Loaded>
  );
}

const PLAYER = idForm(128);
type Sent = MessagesSent | { duplicate: true; sent?: undefined; ringing?: undefined };
const LEFT = { unknown: "This app doesn't know them", full: "Their inbox is full of gifts that they haven't taken", restricted: "You restricted them, so nothing is sent", off: "They turned this text off" } as const;

function SendForm({ setup, again }: { setup: Rewards; again: () => void }) {
  const { app, at } = useApp();
  const ready = setup.templates.filter(({ on, off }) => on === "server" && !off);
  const [people, setPeople] = useState("");
  const [template, setTemplate] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [asked, setAsked] = useState(false);
  const [ring, setRing] = useState(false);
  const [sound, setSound] = useState(true);
  const [sent, setSent] = useState<Sent>();
  const last = useRef<{ about: string; key: string }>(undefined);
  const writing = useWriting(setup.languages);
  const gifts = useGift(setup);
  const ids = idsIn(people);
  const bad = ids.find((id) => !PLAYER.test(id));
  const wrong = bad ? `“${bad.slice(0, 40)}” is not a player id.` : ids.length > MESSAGE_LIMITS.players ? `Send to ${MESSAGE_LIMITS.players} players or fewer at once. These are ${count(ids.length)}.` : undefined;
  const chosen = ready.find((one) => one.key === template);
  const names = chosen ? namesInTexts(chosen.title, chosen.text) : [];
  const filled = Object.fromEntries(names.map((name) => [name, (values[name] ?? "").trim()]));
  const lacks = !ids.length ? "Add a player." : wrong ? "One of the ids is not right." : chosen ? (names.some((name) => !filled[name]) ? "Fill in every name of the text." : undefined) : (writing.lacks ?? (gifts.wrong ? "One part of the gift is not right yet." : undefined));
  const typed = JSON.stringify([writing.now, gifts.drafts, people, template, values, ring, sound]);
  const [began] = useState(typed);
  useUnsaved(typed !== began && !sent);
  const send = useAct(async () => {
    const what = chosen ? { template, ...(names.length && { values: filled }) } : { message: { ...writing.texts(), ...(await writing.withPictures()), gift: gifts.gift, ...(ring && !sound && { sound: false }) }, ...(ring && { push: true }) };
    const sending = { players: ids, ...what };
    // The same key for every try of one message, so that a lost answer sends nothing twice. A changed message gets a key of its own, or nobody would get it.
    const about = JSON.stringify(sending);
    if (last.current?.about !== about) last.current = { about, key: crypto.randomUUID() };
    const said = await api<Sent>(`${at}/messages`, { method: "POST", body: { key: last.current.key, send: sending } });
    setAsked(false);
    setSent(said);
    return said;
  }, (said) => (said.sent === undefined ? "It was sent already." : said.sent ? `Sent to ${count(said.sent)} ${said.sent === 1 ? "player" : "players"}.` : "Nobody got it."));
  if (sent) return <WasSent sent={sent} again={again} />;
  const many = `${count(ids.length)} ${ids.length === 1 ? "player" : "players"}`;
  return (
    <Sheet
      title="Message a few players"
      onSubmit={() => !lacks && setAsked(true)}
      ask={
        asked && (
          <Ask title={`Send this to ${many}?`} yes="Send it" calm busy={send.busy} problem={send.problem} onYes={send.act} onNo={() => (setAsked(false), send.clear())}>
            <p>They see it the next time your game reads the inbox.{!chosen && ring && " It also rings on the devices of those who said yes to push."} You can't change it or take it back here.</p>
            {!chosen && gifts.gift && <p>Each of them can take {giftWords(setup, gifts.gift)}.</p>}
          </Ask>
        )
      }
      side={
        <>
          <h2>{chosen ? "What a player reads" : writing.seen}</h2>
          {chosen ? (
            <div className="shown-message">
              <div className="head"><b dir="auto">{fillText(textIn(chosen.title, null, setup.languages), onlyFilled(filled))}</b></div>
              <p dir="auto">{fillText(textIn(chosen.text, null, setup.languages), onlyFilled(filled))}</p>
            </div>
          ) : (
            writing.preview({}, gifts.gift ? giftWords(setup, gifts.gift) : undefined)
          )}
          <p role="status">{lacks}</p>
          <div className="row">
            <Button type="submit" kind="main" disabled={!!lacks}>Send</Button>
            <Go to={back(app.id)} kind="plain">Cancel</Go>
          </div>
        </>
      }
    >
      <Field label="Player ids" hint={`Your own ids, one on each line. Up to ${MESSAGE_LIMITS.players}. Never an email address or a name.`} rows={4} className="mono" value={people} onChange={setPeople} wrong={wrong} />
      {ready.length > 0 && <Pick label="What to send" value={template} onChange={setTemplate} options={[{ value: "", label: "Write it now" }, ...ready.map(({ key }) => ({ value: key, label: key }))]} />}
      {chosen ? (
        names.map((name) => <Field key={name} label={`{${name}}`} hint="Never an email address or a real name." value={values[name] ?? ""} onChange={(text) => setValues((now) => ({ ...now, [name]: text }))} maxLength={80} autoComplete="off" />)
      ) : (
        <>
          {writing.fields("Plain text, with line breaks if you like.")}
          {gifts.fields}
          {setup.messages!.push && <Check label="Ring on their devices too" about="Only for players who said yes to push, and not in their quiet hours." checked={ring} onChange={setRing} />}
          {setup.messages!.push && ring && <Sound on={sound} onChange={setSound} />}
          {writing.more}
        </>
      )}
    </Sheet>
  );
}
const onlyFilled = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).filter(([, text]) => text));

function WasSent({ sent, again }: { sent: Sent; again: () => void }) {
  const { app } = useApp();
  const { sent: many } = sent;
  const left = many === undefined ? [] : (Object.keys(LEFT) as (keyof typeof LEFT)[]).filter((why) => sent[why].length);
  return (
    <Page logo={<Sign of="message" />} title={many === undefined ? "It was sent already" : many === 0 ? "Nobody got it" : `Sent to ${count(many)} ${many === 1 ? "player" : "players"}`}>
      <div className="stack wide">
        {many === undefined && <p className="quiet">An earlier try had reached the app, so nobody got it twice.</p>}
        {!!sent.ringing && <p className="quiet">It rings for {count(sent.ringing)} of them now.</p>}
        {left.length > 0 && (
          <div className="ids-lists">
            <h2>Who did not get it</h2>
            {left.map((why) => (
              <div key={why} className="stack tight">
                <h3>{LEFT[why]}</h3>
                <ul>{(sent as MessagesSent)[why].map((id) => <li key={id} className="mono">{id}</li>)}</ul>
              </div>
            ))}
          </div>
        )}
        {many !== 0 && <p className="quiet small">Messages to a few players aren't listed on the page Messages.</p>}
        <div className="row">
          <Go to={back(app.id)}>Back to Messages</Go>
          <Button onClick={again}>Write another one</Button>
        </div>
      </div>
    </Page>
  );
}
