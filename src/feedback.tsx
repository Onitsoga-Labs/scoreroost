import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { FeedbackDone, FeedbackKind, FeedbackLine, FeedbackList, FeedbackMessage, PlayerInfo, Rewards } from "../worker/contract";
import { FEEDBACK_DAYS } from "../worker/end-dates";
import { MESSAGE_LIMITS } from "../worker/messages";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { useStudio } from "./shell";
import { usePaged } from "./shared";
import { tell, tellProblem } from "./tell";
import { Ask, Button, Empty, Field, Fold, Go, Icon, Loaded, Page, Part, Pick, State, Switch, When, Wrong, count } from "./ui";
import "./feedback.css";

/*
 * What players wrote to the developer. Every text here is by a stranger: it shows as plain text, with no HTML, no Markdown and no link made out of it.
 */

const KIND: Record<FeedbackKind, string> = { bug: "Bug", idea: "Idea", other: "Other" };
const STATES = { new: "New", done: "Done", all: "All" };
type State = keyof typeof STATES;
const NONE: Record<State, string> = { new: "No new message", done: "No message is done", all: "No message yet" };

/** One message. `who`: whose it is, where the page is not about that player. */
export function Message({ one, who, children }: { one: FeedbackMessage; who?: ReactNode; children?: ReactNode }) {
  const { app } = useApp();
  return (
    <li>
      <p className="msg-top">
        <b>{KIND[one.kind]}</b>
        {one.done_at && <State is="good">done</State>}
        {one.answered_at && <State is="good" icon="chat-text">answered</State>}
        {one.marked && <State is="warn">may be rude or spam</State>}
        <span className="quiet"><When time={one.sent_at} ahead={app.ahead} /></span>
        {one.version && <span className="quiet long">version <span className="mono">{one.version}</span></span>}
        {who}
      </p>
      <p className="msg-text" dir="auto">{one.text}</p>
      <div className="msg-acts">
        <p className="quiet small">Deleted <When time={one.ends_at} ahead={app.ahead} /></p>
        {children && <div className="row">{children}</div>}
      </div>
    </li>
  );
}

/** What can be done with one message, for the page of all messages and for that of one player. `after` reads again. `answers`: whether the app has an inbox for an answer. */
export function useMessages(after: () => Promise<unknown>, answers: boolean) {
  const { app, at, reload } = useApp();
  const live = app.status === "live";
  const [on, setOn] = useState(""); // The message that is worked on, or that the last try was about.
  const [asked, setAsked] = useState<FeedbackMessage>();
  const [answering, setAnswering] = useState<FeedbackMessage>();
  const [text, setText] = useState("");
  const [textOf, setTextOf] = useState(""); // Whose answer it is. It stays while the question is closed.
  const again = async () => (await after(), void reload()); // The number in the navigation too.
  const finish = useAct(async (id: string, done: boolean) => {
    setOn(id);
    await api<FeedbackDone>(`${at}/feedback/done`, { method: "POST", body: { id, done } });
    await again();
    tell(done ? "The message is done." : "The message is new again.", { label: "Undo", run: () => void undo(id, !done) });
  }, null);
  // By itself and not through `finish`: the line may have left the list, and a refusal would show nowhere.
  const undo = (id: string, done: boolean) =>
    api<FeedbackDone>(`${at}/feedback/done`, { method: "POST", body: { id, done } })
      .then(() => (tell(done ? "The message is done." : "The message is new again."), again()))
      .catch(tellProblem);
  const remove = useAct(async (id: string) => {
    await api(`${at}/feedback/delete`, { method: "POST", body: { id } });
    await again();
    setAsked(undefined);
  }, () => "The message is deleted.");
  const stop = useAct(async (player: string, no: boolean) => {
    await api(`${at}/players/feedback`, { method: "POST", body: { player, stop: no } });
    await after();
    tell(no ? "This player can send you no more feedback." : "This player can send you feedback again.", { label: "Undo", run: () => void stop.act(player, !no) });
  }, null);
  const long = text.trim().length > MESSAGE_LIMITS.text;
  const answer = useAct(async (id: string) => {
    await api(`${at}/feedback/answer`, { method: "POST", body: { id, text: text.trim() } });
    await again();
    setAnswering(undefined);
    setText("");
  }, () => "Your answer is in the player's inbox.");
  return {
    finish,
    stop,
    problem: stop.problem,
    /** `more`: what else can be done, for the few times that somebody needs it. */
    acts: (one: FeedbackMessage, more?: ReactNode) => (
      <>
        {app.may.boards && live && (
          <Button icon={one.done_at ? undefined : "check"} busy={finish.busy && on === one.id} failed={!!finish.problem && on === one.id} disabled={finish.busy && on !== one.id} onClick={() => finish.act(one.id, !one.done_at)}>
            {one.done_at ? "Not done" : "Done"}
          </Button>
        )}
        {app.may.boards && live && answers && !one.answered_at && <Button onClick={() => (textOf !== one.id && setText(""), setTextOf(one.id), answer.clear(), setAnswering(one))}>Answer</Button>}
        {(app.may.clear || more) && (
          <Fold title={<>More<span className="sr"> for this message</span></>}>
            <div className="row">
              {more}
              {app.may.clear && <Button kind="plain" icon="trash" onClick={() => setAsked(one)}>Delete</Button>}
            </div>
          </Fold>
        )}
        {finish.problem && on === one.id && <Wrong>{finish.problem.message}</Wrong>}
      </>
    ),
    question: answering ? (
      <Ask title="Answer this player" yes="Send the answer" calm busy={answer.busy} problem={answer.problem} disabled={!text.trim() || long} onYes={() => answer.act(answering.id)} onNo={() => (setAnswering(undefined), answer.clear())}>
        <p className="msg-text cut" dir="auto">{answering.text}</p>
        <Field label="Your answer" hint="Plain text. The player reads it in your game and can't reply. Leave out email addresses and names." rows={4} value={text} onChange={setText} wrong={long ? `Use ${MESSAGE_LIMITS.text} characters or fewer. These are ${text.trim().length}.` : undefined} />
        <p>Each message can have one answer, and you can't change it later.</p>
      </Ask>
    ) : asked && (
      <Ask sign="delete" title="Delete this message?" yes="Delete the message" busy={remove.busy} problem={remove.problem} onYes={() => remove.act(asked.id)} onNo={() => (setAsked(undefined), remove.clear())}>
        <p className="msg-text cut" dir="auto">{asked.text}</p>
        <p>The player does not see it any more either. You cannot undo it.</p>
      </Ask>
    ),
  };
}

export function Feedback() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(app.may.messages ? `${at}/setup` : null).data;
  const [query, setQuery] = useSearchParams();
  const asked = query.get("state");
  const state: State = asked === "done" || asked === "all" ? asked : "new";
  const kind = (["bug", "idea", "other"] as const).find((one) => one === query.get("kind"));
  const clean = query.get("marked") === "hide"; // Without those that the AI check marked.
  const show = (next: { state?: State; kind?: string; clean?: boolean }) => {
    const all = { state, kind: kind ?? "", clean, ...next };
    setQuery({ ...(all.state !== "new" && { state: all.state }), ...(all.kind && { kind: all.kind }), ...(all.clean && { marked: "hide" }) }, { replace: true });
  };
  if (!app.may.messages)
    return (
      <Page title="Feedback" about="What players write to the developer from inside the game.">
        <Empty sign="feedback" title={app.feedback ? `${count(app.feedback)} new ${app.feedback === 1 ? "message" : "messages"}` : "No new message"}>
          <p className="quiet">You see the number only. An owner or an admin of {app.workspace.name} can let viewers read what players write, in the studio's settings.</p>
        </Empty>
      </Page>
    );
  return (
    <Page title="Feedback" about="What players write to you from inside your game.">
      <div className="msg-sift">
        <Pick label="Which messages" hideLabel value={state} onChange={(state) => show({ state })} options={(Object.keys(STATES) as State[]).map((value) => ({ value, label: STATES[value] }))} />
        <Pick label="What kind" hideLabel value={kind ?? "every"} onChange={(kind) => show({ kind: kind === "every" ? "" : kind })} options={[{ value: "every", label: "Every kind" }, { value: "bug", label: "Bugs" }, { value: "idea", label: "Ideas" }, { value: "other", label: "Other" }]} />
        {(clean || setup?.checks.feedback) && <Switch label="Hide marked messages" checked={clean} onChange={(clean) => show({ clean })} />}
      </div>
      <Messages key={`${state} ${kind} ${clean}`} state={state} kind={kind} clean={clean} setup={setup} />
    </Page>
  );
}

function Messages({ state, kind, clean, setup }: { state: State; kind?: FeedbackKind; clean: boolean; setup?: Rewards }) {
  const { app, at } = useApp();
  const { studio } = useStudio();
  const path = (from?: string) => `${at}/feedback?${new URLSearchParams({ state, ...(kind && { kind }), ...(clean && { marked: "hide" }), ...(from && { from }) })}`;
  const pages = usePaged(path, ({ list }: FeedbackList) => list, ({ id }) => id, 30_000);
  const { rows } = pages;
  // A message that is done leaves the list, with the button that had the keyboard.
  const place = useRef(-1);
  const messages = useMessages(pages.again, !!setup?.messages);
  useEffect(() => {
    if (place.current < 0 || document.activeElement !== document.body || !rows.current?.childElementCount) return;
    const line = rows.current.children[Math.min(place.current, rows.current.childElementCount - 1)]!;
    line.querySelector<HTMLElement>(".msg-acts button")?.focus({ preventScroll: true });
  }, [pages.first.data, pages.more]);
  const live = app.status === "live";
  return (
    <Loaded from={pages.first} height="24rem">
      {(data) => {
        const list = pages.list(data);
        const off = setup?.feedback === false;
        if (!list.length && clean && data.marked > 0)
          return (
            <Empty sign="feedback" title="Only marked messages here">
              <p className="quiet">The AI check marked {data.marked === 1 ? "the one message" : `all ${count(data.marked)}`} as rude or spam. It makes mistakes, so look at them before you delete them.</p>
            </Empty>
          );
        if (!list.length)
          return off ? (
            <Empty sign="feedback" title="Feedback is off">
              <p className="quiet">Build a form into your game, and a list where players see and delete what they sent. Then turn feedback on.</p>
              {app.may.manage ? <div><Go to={`/app/${app.id}/settings/players#feedback`} kind="main">Open the settings</Go></div> : <p className="quiet">An owner or an admin of {app.workspace.name} can turn it on.</p>}
              <p><a href="/docs/feedback">How to build it</a></p>
            </Empty>
          ) : (
            <Empty sign="feedback" title={kind ? "No message fits" : NONE[state]}>
              <p className="quiet">{state === "new" ? "A new message shows here by itself." : state === "done" ? `A message that you mark as done stays here for ${FEEDBACK_DAYS.done} days at most.` : "Players write from inside your game, with the form that you built."}</p>
              <p><a href="/docs/feedback">How players send a message</a></p>
            </Empty>
          );
        return (
          <div className="stack wide">
            {off && (
              <div className="note">
                <Icon name="prohibit" />
                <p>Feedback is off, so nothing new arrives. These stay until their last day.{app.may.manage && <> <Link to={`/app/${app.id}/settings/players#feedback`}>Turn it on again</Link></>}</p>
              </div>
            )}
            {setup && !setup.messages && app.may.boards && <p className="quiet small">To answer players, turn on <Link to={`/app/${app.id}/messages`}>messages to players</Link> first.</p>}
            <p className="quiet small" role="status">{count(data.of)} {data.of === 1 ? "message" : "messages"}, the newest first.{data.marked > 0 && ` The AI check marked ${count(data.marked)}${clean ? ", and they're hidden" : ""}.`}</p>
            {messages.problem && <Wrong>{messages.problem.message}</Wrong>}
            <ul className="msgs" ref={rows} onClickCapture={(e) => (place.current = [...rows.current!.children].findIndex((line) => line.contains(e.target as Node)))}>
              {list.map((one) => (
                <Message key={one.id} one={one} who={<From one={one} />}>
                  {messages.acts(one, app.may.manage && live && <Button kind="plain" icon={one.stopped ? undefined : "prohibit"} disabled={messages.stop.busy} onClick={() => messages.stop.act(one.player, !one.stopped)}>{one.stopped ? "Allow feedback" : "Stop this player"}<span className="sr">: {one.player}</span></Button>)}
                </Message>
              ))}
            </ul>
            {pages.foot(data)}
            <Fold title="Who reads these, and how long they stay">
              <p className="quiet">{studio?.viewer_messages ? `Everyone in ${app.workspace.name} reads these, viewers too.` : `The owner, admins and members of ${app.workspace.name} read these. Viewers see only how many are new.`}{setup?.messages && " You can answer each message once."}</p>
              <p className="quiet">A message is deleted {setup?.feedback_days ?? FEEDBACK_DAYS.sent} days after it was sent, and a done one after {FEEDBACK_DAYS.done} days at most.</p>
              {app.may.manage && (
                <p className="quiet">
                  Change it: {!off && <><Link to={`/app/${app.id}/settings/players#feedback`}>turn feedback off</Link>, </>}
                  <Link to={`/app/${app.id}/settings/privacy`}>how long it stays</Link>, <Link to={`/app/${app.id}/settings/checks`}>mark rude messages</Link>, <Link to={`/app/s/${encodeURIComponent(app.workspace.id)}/settings`}>what viewers can read</Link>.
                </p>
              )}
            </Fold>
            {app.may.clear && <Clear guests={data.empty_guests} after={pages.again} />}
            {messages.question}
          </div>
        );
      }}
    </Loaded>
  );
}

const From = ({ one }: { one: FeedbackLine }) => {
  const { app } = useApp();
  return (
    <>
      <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(one.player)}`}>{one.player}</Link>
      {one.stopped && <State is="none" icon="prohibit">feedback stopped</State>}
    </>
  );
};

/** Many at once: those of guests with nothing else, which is what a flood looks like, or all of them. */
function Clear({ guests, after }: { guests: number; after: () => Promise<unknown> }) {
  const { app, at, reload } = useApp();
  const [asked, setAsked] = useState<"all" | "empty_guests">();
  const remove = useAct(async (which: "all" | "empty_guests") => {
    const { removed } = await api<{ removed: number }>(`${at}/feedback/delete`, { method: "POST", body: { [which]: true } });
    await after();
    void reload();
    setAsked(undefined);
    return removed;
  }, (removed) => `${count(removed)} ${removed === 1 ? "message is" : "messages are"} deleted.`);
  return (
    <Fold title="Delete many at once" icon="trash" open={guests > 0}>
      {guests > 0 && <p className="quiet">{count(guests)} {guests === 1 ? "message is" : "messages are"} from guests that your game made and who have nothing else: no score, no points and no other progress. A flood of messages looks like that.</p>}
      <div className="row">
        {guests > 0 && <Button kind="danger" onClick={() => setAsked("empty_guests")}>Delete those of empty guests</Button>}
        <Button kind="danger" onClick={() => setAsked("all")}>Delete all messages</Button>
      </div>
      {asked && (
        <Ask
          sign="delete"
          title={asked === "all" ? "Delete all messages?" : `Delete ${count(guests)} ${guests === 1 ? "message" : "messages"} of empty guests?`}
          typed={asked === "all" ? app.name : undefined}
          yes={asked === "all" ? "Delete all messages" : "Delete these messages"}
          busy={remove.busy}
          problem={remove.problem}
          onYes={() => remove.act(asked)}
          onNo={() => (setAsked(undefined), remove.clear())}
        >
          <p>{asked === "all" ? "Every message of this app goes: new and done, of every kind, whatever this page shows now." : "New and done ones go, of every kind."} You cannot undo it.</p>
        </Ask>
      )}
    </Fold>
  );
}

/** What one player wrote, on the page of that player. It is there while there is a message, or while their messages are stopped. */
export function MessagesOf({ player, after }: { player: PlayerInfo; after: () => Promise<unknown> }) {
  const { app, at } = useApp();
  const { feedback = [], no_feedback } = player;
  const setup = useData<Rewards>(feedback.length ? `${at}/setup` : null).data;
  const messages = useMessages(after, !!setup?.messages);
  if (!feedback.length && !no_feedback) return null;
  return (
    <Part sign="feedback" title="Feedback from this player">
      {feedback.length > 0 && <ul className="msgs">{feedback.map((one) => <Message key={one.id} one={one}>{(app.may.clear || (app.may.boards && app.status === "live")) && messages.acts(one)}</Message>)}</ul>}
      {no_feedback && <p className="quiet">You stopped feedback from this player.{feedback.length > 0 && " What is here stays until its last day."}</p>}
      {app.may.manage && app.status === "live" && <div><Button {...messages.stop.button} onClick={() => messages.stop.act(player.player, !no_feedback)}>{no_feedback ? "Allow feedback" : "Stop feedback from this player"}</Button></div>}
      {messages.problem && <Wrong>{messages.problem.message}</Wrong>}
      {messages.question}
    </Part>
  );
}
