import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { CreationCounts, CreationFull, CreationList, CreationOpened, CreationsSetup, PlayerInfo, Rewards } from "../worker/contract";
import { CREATIONS_OFF_DAYS } from "../worker/end-dates";
import { CREATIONS, CREATION_REASONS, type CreationReason } from "../worker/numbers";
import { useApp } from "./app";
import { type Problem, api, isProblem, saveFile, useAct, useData } from "./api";
import { wrongNotice } from "./notice";
import { Turn } from "./player-settings";
import { CheckFirst, Need } from "./privacy";
import { Gone, usePaged } from "./shared";
import { SIGN } from "./signs";
import { Ask, Button, Empty, Field, Go, Id, Loaded, Named, Num, Page, Part, Pick, State, When, Wrong, count, goToPart, inKb, useTell, useWayTo, wrongNumber } from "./ui";
import "./feedback.css";
import "./settings.css";

/*
 * What players build and share. Every title and every content here is by a stranger. A title shows as plain text, and we never draw a content:
 * only the developer's game knows what it is. So a person opens it in the game, or saves it as a file.
 */

const REASON: Record<CreationReason, string> = { illegal: "Against the law", sexual: "Sexual", hate: "Hate", violence: "Violence", personal_data: "Personal data", stolen: "Stolen", broken: "Broken", cheating: "Cheating", other: "Other" };
const REASONS = Object.keys(REASON) as CreationReason[];
const LISTS = {
  waiting: { label: "Waiting", none: "Nothing is waiting", says: "Only the maker sees these until you let them show. The oldest is first." },
  reported: { label: "Reported", none: "Nothing is reported", says: "Players reported these since you last decided. The oldest is first." },
  held: { label: "Held", none: "Nothing is held", says: "Enough players reported these, so nobody but the maker sees them until you decide. The oldest is first." },
  shown: { label: "Shown", none: "Nothing is shown yet", says: "Others can open these, but for those with a mark that says why not. The newest is first." },
  down: { label: "Taken down", none: "Nothing is taken down", says: `Only the maker sees these. Each one is deleted ${CREATIONS.down} days after it was taken down. The newest is first.` },
} as const;
type ListName = keyof typeof LISTS;
const NAMES = Object.keys(LISTS) as ListName[];

const sum = (of: CreationFull["reasons"]) => Object.values(of).reduce((all, n) => all + n, 0);
/** "3 reports: 2 for hate, 1 for other". */
const reportsIn = ({ reasons }: CreationFull) => {
  const all = sum(reasons);
  return `${count(all)} ${all === 1 ? "report" : "reports"}: ${REASONS.filter((name) => reasons[name]).map((name) => `${REASON[name].toLowerCase()} ${count(reasons[name]!)}`).join(", ")}`;
};
const LOOK: Record<string, string> = { due: "The AI check still has to look at the title.", unsure: "The AI check isn't sure about the title.", refuse: "The AI check would refuse the title." };

function States({ one }: { one: CreationFull }) {
  return (
    <>
      {one.state === "waiting" && <State is="wait">waiting</State>}
      {one.state === "held" && <State is="warn">held</State>}
      {one.state === "shown" && <State is="good">shown</State>}
      {one.state === "down" && <State is="bad" icon={SIGN.stop}>taken down</State>}
      {one.hidden && <State is="none" icon={SIGN.hidden}>hidden by the maker</State>}
      {one.state === "shown" && !one.open && !one.hidden && <State is="none" icon={SIGN.hidden}>closed: the maker is hidden or only kept</State>}
    </>
  );
}

/** Whose it is, with the name that others see. */
function Maker({ one }: { one: CreationFull }) {
  const { app } = useApp();
  return (
    <span className="long">
      By <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(one.player)}`}>{one.player}</Link>
      {one.by?.name && <> <span className="quiet">shown as</span> <Named name={one.by.name} tag={one.by.tag} label={one.by.label} /></>}
      {!one.by && <span className="quiet">, who is hidden</span>}
    </span>
  );
}

/** What a yes does, by where the creation stands now. */
const YES = { waiting: "Let others see it", held: "Show it again", shown: "Keep it", down: "Bring it back" };

/** Both answers of a person, for the list and for the page of one. `after` reads again. `version` and `changed_at` go along, so nobody decides about a newer one than they saw. */
export function useDecide(after: () => Promise<unknown>) {
  const { app, at, reload } = useApp();
  const tell = useTell();
  const [on, setOn] = useState("");
  const [asked, setAsked] = useState<CreationFull>();
  const [reason, setReason] = useState<CreationReason>("illegal");
  const [note, setNote] = useState("");
  const wrong = note.trim().length > CREATIONS.note ? `Write up to ${CREATIONS.note} characters.` : undefined;
  const send = useAct(async ({ code, version, changed_at }: CreationFull, sent: { decision: "keep" } | { decision: "take_down"; reason: CreationReason; note?: string }) => {
    setOn(code);
    let now: CreationFull;
    try {
      now = await api<CreationFull>(`${at}/creations/decide`, { method: "POST", body: { code, version, changed_at, ...sent } });
    } catch (problem) {
      if (!isProblem(problem) || !["creation_changed", "unknown_creation"].includes(problem.code)) throw problem;
      await after(); // What is on the screen is old. The person looks again and decides about what is there now.
      setAsked(undefined);
      if (problem.code === "creation_changed") throw problem;
      return tell(problem.message); // Its line is gone.
    }
    await after();
    void reload(); // The number in the navigation.
    setAsked(undefined);
    tell(sent.decision === "keep" ? (now.open ? "Others can see it now." : now.hidden ? "It shows once its maker stops hiding it." : "It is kept. Others see it once its maker is not hidden from everyone or only kept any more.") : `It is taken down. You can bring it back for ${CREATIONS.down} days.`);
  });
  const may = app.may.boards && app.status === "live";
  return {
    acts: (one: CreationFull) =>
      may && (
        <>
          {(one.state !== "shown" || sum(one.reasons) > 0) && (
            <Button icon="check" busy={send.busy && on === one.code && !asked} failed={!!send.problem && on === one.code && !asked} disabled={send.busy && on !== one.code} onClick={() => send.act(one, { decision: "keep" })}>
              {YES[one.state]}
            </Button>
          )}
          {one.state !== "down" && <Button kind="plain" icon={SIGN.stop} disabled={send.busy} onClick={() => (send.clear(), setReason(REASONS.find((name) => one.reasons[name]) ?? "illegal"), setNote(""), setAsked(one))}>Take down</Button>}
          {send.problem && !asked && on === one.code && <Wrong>{send.problem.message}</Wrong>}
        </>
      ),
    busy: send.busy,
    question: asked && (
      <Ask sign="stop" title="Take this down?" yes="Take it down" disabled={!!wrong} busy={send.busy} problem={send.problem} onYes={() => send.act(asked, { decision: "take_down", reason, ...(note.trim() && { note: note.trim() }) })} onNo={() => (setAsked(undefined), send.clear())}>
        <p className="long" dir="auto"><b>{asked.title}</b></p>
        <Pick label="Why" value={reason} onChange={setReason} options={REASONS.map((value) => ({ value, label: REASON[value] }))} />
        <p className="quiet small" aria-live="polite">The maker reads: “{CREATION_REASONS[reason]}”</p>
        <Field label="A note for the maker" hint="Leave it empty if the reason says enough." rows={3} value={note} wrong={wrong} onChange={setNote} />
        <p>Only the maker sees it any more. After {CREATIONS.down} days it is deleted with its scores.</p>
      </Ask>
    ),
  };
}

const ABOUT = "What players build and share, such as levels.";

export function Creations() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const counts = useData<CreationCounts>(`${at}/creations/counts`, 30_000);
  useWayTo("settings");
  return (
    <Page title="Creations" about={ABOUT} action={app.may.manage && !!setup.data?.creations && <Button icon={SIGN.appSettings} onClick={() => goToPart("settings")}>Settings</Button>}>
      <Loaded from={setup} height="24rem">
        {({ creations, creations_end_at }) => {
          const settings = <Settings of={creations} ends={creations_end_at} reload={() => Promise.all([setup.reload(), counts.reload()])} />;
          if (!creations)
            return (
              <>
                <Empty sign="creation" title={creations_end_at ? "Creations are off" : "Players share nothing yet"}>
                  <p className="quiet">Players publish what they build in your game. Others find it in a list or by its code, play it, like it and report it. You decide what shows.</p>
                  {!app.may.manage && <p className="quiet">An owner or an admin of {app.workspace.name} can turn this on.</p>}
                  <p><a href="/docs/creations">How to build it</a></p>
                </Empty>
                {(app.may.manage || creations_end_at) && settings}
              </>
            );
          return (
            <>
              <Loaded from={counts} height="24rem">{(now) => <Now counts={now} words={app.may.messages} show={creations.show} after={counts.reload} />}</Loaded>
              {settings}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** The numbers, and the lists for who may read what players wrote. */
function Now({ counts, words, show, after }: { counts: CreationCounts; words: boolean; show: CreationsSetup["show"]; after: () => Promise<void> }) {
  const { app } = useApp();
  const [query, setQuery] = useSearchParams();
  const [first] = useState<ListName>(() => (counts.waiting ? "waiting" : counts.held ? "held" : counts.reported ? "reported" : show === "at_once" ? "shown" : "waiting")); // Only once: the list must not change under who empties it.
  const asked = NAMES.find((name) => name === query.get("state")) ?? first;
  const many: Partial<Record<ListName, number>> = { waiting: counts.waiting, reported: counts.reported, held: counts.held };
  return (
    <>
      <dl className="facts">
        <div><dt>Shown to everyone</dt><dd>{count(counts.shown)}</dd></div>
        {!words && NAMES.filter((name) => many[name] !== undefined).map((name) => <div key={name}><dt>{LISTS[name].label}</dt><dd>{count(many[name]!)}</dd></div>)}
        <div><dt>Oldest one waiting</dt><dd>{counts.oldest_waiting_at === null ? "none" : <When time={counts.oldest_waiting_at} ahead={app.ahead} />}</dd></div>
        <div><dt>Room used</dt><dd>{counts.room_percent}%</dd></div>
      </dl>
      {counts.room_percent >= 80 && <p><State is={counts.room_percent >= 100 ? "bad" : "warn"}>{counts.room_percent >= 100 ? "The room is full" : "The room is almost full"}</State> <span className="small">{counts.room_percent >= 100 ? "New and larger creations are refused." : "When it is full, new and larger creations are refused."} An owner or an admin can give it more in the settings.</span></p>}
      {words ? (
        <div className="stack wide">
          <Pick label="Which creations" hideLabel value={asked} onChange={(state) => setQuery({ state }, { replace: true })} options={NAMES.map((value) => ({ value, label: many[value] ? `${LISTS[value].label} ${count(many[value])}` : LISTS[value].label }))} />
          <List key={asked} name={asked} after={after} />
          <ByCode />
        </div>
      ) : (
        <p className="quiet">You see the numbers only. An owner or an admin of {app.workspace.name} can let viewers read what players write, in the studio's settings.</p>
      )}
    </>
  );
}

function List({ name, after }: { name: ListName; after: () => Promise<void> }) {
  const { app, at } = useApp();
  const pages = usePaged((cursor) => `${at}/creations?${new URLSearchParams({ state: name, ...(cursor && { cursor }) })}`, ({ creations }: CreationList) => creations, ({ code }) => code, 30_000);
  const { rows } = pages;
  const decide = useDecide(() => Promise.all([pages.again(), after()]));
  // An answer takes its line out of the list, with the button that had the keyboard.
  const place = useRef(-1);
  useEffect(() => {
    if (place.current < 0 || document.activeElement !== document.body || !rows.current?.childElementCount) return;
    rows.current.children[Math.min(place.current, rows.current.childElementCount - 1)]!.querySelector<HTMLElement>(".msg-acts button")?.focus({ preventScroll: true });
  }, [pages.first.data, pages.more]);
  return (
    <Loaded from={pages.first} height="20rem">
      {(data) => {
        const list = pages.list(data);
        if (!list.length)
          return (
            <Empty sign="creation" title={LISTS[name].none}>
              <p className="quiet">{name === "shown" ? "Players publish from inside your game, with the calls that you built in." : name === "down" ? "What you take down is here until its last day." : "A new one shows here by itself."}</p>
              {name === "shown" && <p><a href="/docs/creations">How players publish</a></p>}
            </Empty>
          );
        return (
          <>
            <p className="quiet small">{LISTS[name].says}</p>
            <ul className="msgs" ref={rows} onClickCapture={(e) => (place.current = [...rows.current!.children].findIndex((line) => line.contains(e.target as Node)))}>
              {list.map((one) => (
                <li key={one.code}>
                  <p className="msg-top">
                    <b className="long"><Link className="whole" dir="auto" to={`/app/${app.id}/creations/${one.code}`}>{one.title}</Link></b>
                    <States one={one} />
                    <span className="quiet"><When time={one.changed_at} ahead={app.ahead} /></span>
                  </p>
                  {sum(one.reasons) > 0 && <p><State is="warn">{reportsIn(one)}</State></p>}
                  {one.look && LOOK[one.look] && <p className="small">{LOOK[one.look]}</p>}
                  <div className="msg-acts">
                    <p className="small"><Maker one={one} /> <span className="quiet">· <span className="mono">{one.code}</span> · {inKb(one.bytes)}</span></p>
                    <div className="row">{decide.acts(one)}</div>
                  </div>
                </li>
              ))}
            </ul>
            {pages.foot(data)}
            {decide.question}
          </>
        );
      }}
    </Loaded>
  );
}

/** A player or a report names one by its code. */
function ByCode() {
  const { app } = useApp();
  const go = useNavigate();
  const [text, setText] = useState("");
  const code = text.toUpperCase().replace(/[\s-]/g, "");
  return (
    <form className="ask" onSubmit={(e) => (e.preventDefault(), code && go(`/app/${app.id}/creations/${encodeURIComponent(code)}`))}>
      <Field label="Open one by its code" className="mono" placeholder="8 letters and digits" autoComplete="off" spellCheck={false} maxLength={20} value={text} onChange={setText} />
      <Button type="submit" disabled={!code}>Open</Button>
    </form>
  );
}

export function OneCreation() {
  const { app, at } = useApp();
  const code = useParams().code!;
  const list = `/app/${app.id}/creations`;
  const read = useData<CreationOpened>(app.may.messages ? `${at}/creations/${encodeURIComponent(code)}` : null);
  if (!app.may.messages) return <Gone title="You see the numbers only" text={`An owner or an admin of ${app.workspace.name} can let viewers read what players write, in the studio's settings.`} to={list} label="See the numbers" />;
  if (["unknown_creation", "bad_request"].includes(read.problem?.code ?? "")) return <Gone title="No creation here" text="No creation has this code. Its maker or someone in your studio may have deleted it." to={list} label="See the creations" />;
  if (read.problem?.code === "part_off") return <Gone title="Creations are off" text="Nothing can be opened while creations are off." to={list} label="Go to creations" />;
  return (
    <Page title="One creation" action={<Go to={list} icon="arrow-left">Creations</Go>} about="We never show what is in it, because only your game can. Download it, or open it there by its code once it shows.">
      <Loaded from={read} height="24rem">{(one) => <One one={one} after={read.reload} />}</Loaded>
    </Page>
  );
}

function One({ one, after }: { one: CreationOpened; after: () => Promise<void> }) {
  const { app, at, reload } = useApp();
  const go = useNavigate();
  const tell = useTell();
  const decide = useDecide(after);
  const stop = useStop(after);
  const [asked, setAsked] = useState(false);
  const remove = useAct(async () => {
    await api(`${at}/creations/delete`, { method: "POST", body: { code: one.code } });
    void reload();
    tell("The creation is deleted.");
    go(`/app/${app.id}/creations`);
  });
  const reports = sum(one.reasons);
  return (
    <>
      <div className="stack">
        <h2 className="long" dir="auto">{one.title}</h2>
        <div className="row"><States one={one} />{one.tags.map((tag) => <code key={tag}>{tag}</code>)}</div>
        <p><Maker one={one} /></p>
        <dl className="facts">
          <div><dt>Code</dt><dd><Id what="code">{one.code}</Id></dd></div>
          <div><dt>Played by</dt><dd>{count(one.plays)}</dd></div>
          <div><dt>Likes</dt><dd>{count(one.likes)}</dd></div>
          <div><dt>Version</dt><dd>{one.version}</dd></div>
          <div><dt>Size</dt><dd>{inKb(one.bytes)}</dd></div>
          <div><dt>Made</dt><dd><When time={one.made_at} ahead={app.ahead} /></dd></div>
          <div><dt>Last change</dt><dd><When time={one.changed_at} ahead={app.ahead} /></dd></div>
        </dl>
        {one.look && LOOK[one.look] && <p>{LOOK[one.look]}</p>}
        {reports > 0 && (
          <div className="stack tight">
            <p><State is="warn">{reportsIn(one)}</State></p>
            <p className="quiet small">{one.reports === reports ? "All of them count" : `${count(one.reports)} of them ${one.reports === 1 ? "counts" : "count"}`} toward holding it. Reports by guests that your game made never do, and once you kept a version, nothing holds it.</p>
          </div>
        )}
        {one.state === "down" && one.reason && <p>The maker reads: “{CREATION_REASONS[one.reason]}”{one.note && <> Your note: <span className="long" dir="auto">{one.note}</span></>}</p>}
        <div className="row">
          <Button icon={SIGN.export} onClick={() => saveFile([one.content], "text/plain", `${one.code}.txt`)}>Download the content</Button>
          {decide.acts(one)}
        </div>
        <p className="quiet small">A player built this file, so don't run it or put it into a web page unchecked.</p>
      </div>
      {(app.may.clear || (app.may.manage && app.status === "live")) && (
        <Part sign="delete" title="If it goes too far">
          {app.may.manage && app.status === "live" && <p className="quiet">{one.stopped ? "You stopped this player from publishing and changing anything. What they published before is still there." : "You can stop the player from publishing and changing anything. What they published is still there, so take that down too."}</p>}
          {app.may.clear && <p className="quiet">Deleting removes this creation and its scores for good. To keep it for a while, take it down.</p>}
          <div className="row">
            {app.may.manage && app.status === "live" && <Button icon={SIGN.stop} {...stop.button} onClick={() => stop.act(one.player, !one.stopped)}>{one.stopped ? "Let them publish again" : "Stop this player"}</Button>}
            {app.may.clear && <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Delete for good</Button>}
          </div>
          {stop.problem && <Wrong>{stop.problem.message}</Wrong>}
        </Part>
      )}
      {decide.question}
      {asked && (
        <Ask sign="delete" title="Delete this creation for good?" yes="Delete it" busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={() => (setAsked(false), remove.clear())}>
          <p className="long" dir="auto"><b>{one.title}</b></p>
          <p>This also deletes its plays, its likes and every score on its boards. The maker isn't told why. You cannot undo it.</p>
        </Ask>
      )}
    </>
  );
}

/** Whether one player can publish and change. What they have stays as it is. */
function useStop(after: () => Promise<unknown>) {
  const { at } = useApp();
  const tell = useTell();
  const send = (player: string, stop: boolean) => api(`${at}/players/creations`, { method: "POST", body: { player, stop } });
  const say = (stop: boolean) => (stop ? "This player can publish nothing more." : "This player can publish again.");
  return useAct(async (player: string, stop: boolean) => {
    await send(player, stop);
    await after();
    // The undo comes later, maybe on another page, where a refusal would show nowhere.
    tell(say(stop), { label: "Undo", run: () => void send(player, !stop).then(() => (tell(say(!stop)), after())).catch((problem: Problem) => tell(problem.message)) });
  });
}

/** On the page of one player, and only while they are stopped: what they publish is on the page of all creations. */
export function StoppedCreations({ player, after }: { player: PlayerInfo; after: () => Promise<unknown> }) {
  const { app } = useApp();
  const stop = useStop(after);
  if (!player.no_creations) return null;
  return (
    <Part sign="creation" title="Creations">
      <p className="quiet">You stopped this player from publishing and changing creations. What they published before is still there.</p>
      {app.may.manage && app.status === "live" && <div><Button {...stop.button} onClick={() => stop.act(player.player, false)}>Let them publish again</Button></div>}
      {stop.problem && <Wrong>{stop.problem.message}</Wrong>}
    </Part>
  );
}

/* ---- Settings ---- */

const FROM: Record<CreationsSetup["from"], { label: string; about: string }> = {
  server: { label: "Only your server", about: "Your server publishes for a player who is signed in to your game." },
  signed_in: { label: "Players who signed in", about: "The game can publish too, for a player who signed in inside it. Guests can't." },
  everyone: { label: "Everyone", about: `Guests that the game made can publish too, up to ${CREATIONS.guest} each. Anyone can become such a guest, so look at what arrives.` },
};
const SHOW: Record<CreationsSetup["show"], { label: string; about: string }> = {
  after_person: { label: "After you looked", about: "Each new one waits here until someone in your studio lets it show." },
  after_check: { label: "After the AI check of the title", about: "A model looks at the title only, never at the content. If it isn't sure, the creation waits here." },
  at_once: { label: "At once", about: "Others see it before anyone looked. You see it here when players report it." },
};

const wrongContact = (text: string) => wrongNotice(text) ?? (text.trim() ? undefined : "Write the address of a page.");
/** One tag on each line, as "hard: Hard levels". The part before the colon is the key that the game sends. */
export function readTags(text: string): { tags: CreationsSetup["tags"]; wrong?: string } {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const tags = lines.map((line) => {
    const at = line.indexOf(":");
    return { key: (at < 0 ? line : line.slice(0, at)).trim(), title: (at < 0 ? line : line.slice(at + 1)).trim() };
  });
  const bad = tags.findIndex(({ key, title }) => !/^[A-Za-z0-9_-]{1,32}$/.test(key) || !title || title.length > 40);
  if (bad >= 0) return { tags, wrong: `Line ${bad + 1} needs a key of letters, digits, _ or -, a colon, and a title of up to 40 characters.` };
  if (tags.length > CREATIONS.setup_tags) return { tags, wrong: `Up to ${CREATIONS.setup_tags} tags fit.` };
  if (new Set(tags.map(({ key }) => key)).size < tags.length) return { tags, wrong: "Use each key once." };
  return { tags };
}

function Settings({ of, ends, reload }: { of: CreationsSetup | null; ends: string | null; reload: () => Promise<unknown> }) {
  const { app, at } = useApp();
  const tell = useTell();
  const live = app.status === "live";
  const [asked, setAsked] = useState<"on" | "off">();
  const [contact, setContact] = useState("");
  const turn = useAct(async (creations: { contact: string } | null) => {
    await api(`${at}/setup`, { method: "POST", body: { creations, check: false } });
    await reload();
    setAsked(undefined);
    tell(creations ? "Creations are on. Now build the calls into your game." : "Creations are off.");
  });
  const close = () => (setAsked(undefined), turn.clear());
  const last = new Date(Date.now() + (app.ahead ?? 0) + CREATIONS_OFF_DAYS * 86_400_000).toISOString().slice(0, 10);
  return (
    <Part sign="appSettings" title="Settings" id="settings">
      <div className="turns">
        {app.may.manage ? (
          <Turn id="creations" needs="creations" name="Players can share what they build" on={!!of} disabled={!live || turn.busy} onChange={(on) => setAsked(on ? "on" : "off")} about={<>Your game sends a title and a text of up to {inKb(CREATIONS.bytes)}, such as a level, and gets a code that others can open. No one checks the content. <a href="/docs/creations">How creations work</a></>}>
            <CheckFirst of="creations" />
            {of && <SettingsForm key={JSON.stringify(of)} of={of} live={live} reload={reload} />}
          </Turn>
        ) : (
          of && (
            <ul className="dots">
              <li>Who can publish: {FROM[of.from].label.toLowerCase()}.</li>
              <li>When others see a new one: {SHOW[of.show].label.toLowerCase()}.</li>
              <li>{of.reports} reports hold one until someone decides.</li>
              <li className="long">Players write to {of.contact}</li>
              <li>An owner or an admin of {app.workspace.name} can change this.</li>
            </ul>
          )
        )}
        {ends && <p>What players built is still here, and no one can open it. It is deleted <b><When time={ends} ahead={app.ahead} /></b>, on {ends.slice(0, 10)}. Turn creations on again before that day to keep it.</p>}
      </div>
      {asked === "on" && (
        <Ask sign="creation" title="Let players share what they build?" yes="Turn on creations" calm disabled={!!wrongContact(contact)} busy={turn.busy} problem={turn.problem} onYes={() => turn.act({ contact: contact.trim() })} onNo={close}>
          <p>At first only your server can publish, and nothing shows before someone in your studio looked at it. You can change both after this.</p>
          <Field label="Where can someone write to you about a creation?" hint="The address of a page that anyone can open, even without your game. Your game gets it with each creation." className="mono" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://game.example/report" value={contact} wrong={wrongNotice(contact)} onChange={setContact} />
        </Ask>
      )}
      {asked === "off" && (
        <Ask title="Turn off creations?" yes="Turn off creations" busy={turn.busy} problem={turn.problem} onYes={() => turn.act(null)} onNo={close}>
          <p>Players can no longer publish, find or open anything. Makers can still list and delete what is theirs.</p>
          <p>Everything that players built is deleted on <b>{last}</b>, with its scores and likes. Turn creations on again before that day to keep it.</p>
        </Ask>
      )}
    </Part>
  );
}

function SettingsForm({ of, live, reload }: { of: CreationsSetup; live: boolean; reload: () => Promise<unknown> }) {
  const { at } = useApp();
  const tell = useTell();
  const [from, setFrom] = useState(of.from);
  const [show, setShow] = useState(of.show);
  const [contact, setContact] = useState(of.contact);
  const [tags, setTags] = useState(() => of.tags.map(({ key, title }) => `${key}: ${title}`).join("\n"));
  const [reports, setReports] = useState(String(of.reports));
  const [room, setRoom] = useState(String(of.room_mb));
  const read = readTags(tags);
  const wrong = !!wrongContact(contact) || !!read.wrong || !!wrongNumber(reports, CREATIONS.hold.least, CREATIONS.hold.most) || !!wrongNumber(room, CREATIONS.room_mb.least, CREATIONS.room_mb.most);
  const next = { from, show, contact: contact.trim(), tags: read.tags, reports: Number(reports), room_mb: Number(room) };
  const same = JSON.stringify(next) === JSON.stringify({ from: of.from, show: of.show, contact: of.contact, tags: of.tags, reports: of.reports, room_mb: of.room_mb });
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { creations: next, check: false } });
    await reload();
    tell("The settings for creations are saved.");
  });
  const options = <T extends string>(from: Record<T, { label: string; about: string }>) => (Object.keys(from) as T[]).map((value) => ({ value, ...from[value], disabled: !live }));
  return (
    <form className="stack wide" onSubmit={(e) => (e.preventDefault(), !wrong && !same && save.act())}>
      <Pick label="Who can publish" value={from} onChange={setFrom} options={options(FROM)} />
      <Pick label="When others see a new one" hint="A change of the title or the content counts as new." value={show} onChange={setShow} options={options(SHOW)} />
      {show === "after_check" && <Need of="sent_checks" />}
      {show === "at_once" && of.show !== "at_once" && <p className="small"><State is="warn">No one looks first.</State> A player can put anything in front of all the others until enough of them report it.</p>}
      <Field label="Where someone can write to you about a creation" hint="Your game shows it beside the report button." className="mono" type="url" inputMode="url" autoComplete="off" spellCheck={false} disabled={!live} value={contact} wrong={wrongContact(contact)} onChange={setContact} />
      <Num label="Reports that hold a creation" hint={`From ${CREATIONS.hold.least} to ${CREATIONS.hold.most}, each by another player who signed in. It is then out of sight until you decide. After you kept a version, reports no longer hold it.`} least={CREATIONS.hold.least} most={CREATIONS.hold.most} value={reports} onChange={setReports} disabled={!live} />
      <Field label="Tags" hint={`One on each line, as hard: Hard levels. Your game sends the part before the colon. A creation can have up to ${CREATIONS.tags}.`} className="mono" rows={4} disabled={!live} value={tags} wrong={read.wrong} onChange={setTags} />
      <Num label="Room for all creations, in MB" hint={`From ${CREATIONS.room_mb.least} to ${count(CREATIONS.room_mb.most)}. Guests that your game made can use half of it.`} least={CREATIONS.room_mb.least} most={CREATIONS.room_mb.most} value={room} onChange={setRoom} disabled={!live} />
      <div><Button type="submit" {...save.button} disabled={!live || wrong || same}>Save the settings</Button></div>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </form>
  );
}
