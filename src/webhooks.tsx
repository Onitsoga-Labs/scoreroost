import { useEffect, useState } from "react";
import type { MessageLine, WebhookLine, Webhooks as Said } from "../worker/contract";
import { RULES } from "../worker/numbers";
import type { WEBHOOK_EVENTS } from "../worker/schemas";
import { useApp } from "./app";
import { type Problem, api, useAct, useData } from "./api";
import { useRows } from "./motion";
import { Need } from "./privacy";
import "./settings.css";
import { Ask, Button, Check, Code, Empty, Field, Icon, Loaded, Part, Sign, State, Switch, When, Wrong, count, useTell } from "./ui";
import { type Health, advice, healthOf } from "./webhook-health";

/** What we tell a developer's server of, in words. A kind without words here is a type error. */
const KINDS: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  "period.closed": "A board's period closed",
  "streak.at_risk": "A streak is about to end",
  "goal.done": "An achievement or a quest was reached",
  "level.up": "A player reached a level",
  "league.moved": "A player went up or down a league",
  "rule.tell": "A rule of yours tells your server",
  "feedback.sent": "A player sent you a message",
  "message.gift_taken": "A player took a gift from a message",
  "score.waiting": "A score waits for your server",
  "room.finished": "A match ended",
  "room.move": "Judge the moves of a match",
  "player.deleted": "A player was deleted",
  "gift_code.redeemed": "A player redeemed a gift code",
  "purchase.counted": "A purchase counted",
  "purchase.refunded": "A purchase was refunded",
  "invite.sent": "A player invited a friend to play",
  "referral.done": "A new player from an invite link was confirmed",
  "crash.opened": "The game reported a new crash",
  "experiment.ended": "An A/B test ended",
  "creation.waiting": "A creation waits for a person",
  "creation.reported": "A creation was reported",
  "creation.decided": "A creation was kept or taken down",
  "tournament.round": "A round of a tournament started",
  "tournament.ended": "A tournament ended",
};
/** A line from the server names its kind as text. */
const wordsFor = (kind: string) => (kind === "test" ? "A test from here or your server" : ((KINDS as Record<string, string>)[kind] ?? kind));
const JUDGES = "room.move"; // The one event that is a question. It never waits in the list of messages.
const MOST = 3;
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

/** The webhook as it is now. A save writes all of it, so what a person did not change comes from here, or a newer change would be lost. */
const freshHook = async (at: string, hook: WebhookLine) => (await api<Said>(`${at}/webhooks`)).webhooks.find(({ id }) => id === hook.id) ?? hook;

/** Whether it arrives, as a sign and words. */
const HEALTH: Record<Health, [is: "good" | "warn" | "bad" | "none" | "wait", words: string]> = {
  on: ["good", "Arriving"],
  failing: ["warn", "Not arriving"],
  stopped: ["bad", "Turned off by us"],
  off: ["none", "Off"],
  waiting: ["wait", "No answer yet"],
  quiet: ["none", "No messages lately"],
};

const TAKEN = "one_rules_webhook";
/** The refusal in the words of this page. The server names the event by its code. */
const inWords = (problem?: Problem) => (problem?.code === TAKEN ? { ...problem, message: `Another webhook judges the moves already, and only one can. Take “${KINDS[JUDGES]}” from that one first.` } : problem);

/** The address and the kinds, for a new webhook and for a change. `judge`: another webhook that judges the moves. */
function HookFields({ url, events, onUrl, onEvents, wrong, judge }: { url: string; events: string[]; onUrl: (url: string) => void; onEvents: (events: string[]) => void; wrong?: string; judge?: WebhookLine }) {
  const box = (kind: string, about: string, disabled?: boolean) => <Check key={kind} label={wordsFor(kind)} about={about} disabled={disabled} checked={events.includes(kind)} onChange={(checked) => onEvents(checked ? [...events, kind] : events.filter((one) => one !== kind))} />;
  return (
    <>
      <Field label="Address on your server" hint="An https address with a domain name." className="mono" inputMode="url" value={url} onChange={onUrl} maxLength={500} autoComplete="off" spellCheck={false} placeholder="https://game.example/hooks/scoreroost" wrong={wrong} />
      <Need of="webhooks" />
      <fieldset className="field">
        <legend>Tell it when</legend>
        <div>{Object.keys(KINDS).map((kind) => kind !== JUDGES && box(kind, kind))}</div>
      </fieldset>
      <fieldset className="field">
        <legend>Ask it to</legend>
        <div>{box(JUDGES, judge ? `${JUDGES}. ${hostOf(judge.url)} does this already, and only one webhook can.` : `${JUDGES}. We ask during a match and wait for the answer. Only one webhook can do this.`, !!judge && !events.includes(JUDGES))}</div>
      </fieldset>
    </>
  );
}

/** `onRead` hears what each read says, for the line at the top of the page. */
export function Webhooks({ onRead }: { onRead?: (webhooks: WebhookLine[]) => void }) {
  const { app, at } = useApp();
  const manage = app.may.manage;
  const live = app.status === "live";
  const [tests, setTests] = useState<Record<string, number>>({}); // The number of the last test to each webhook.
  const [fast, setFast] = useState(false);
  const data = useData<Said>(`${at}/webhooks`, fast ? 2000 : 10_000);
  // While a test is on its way the page asks more often.
  const waiting = !!data.data?.messages.some((one) => one.state === "waiting" && !one.tries && Object.values(tests).includes(one.number));
  if (waiting !== fast) setFast(waiting);
  useEffect(() => void (data.data && onRead?.(data.data.webhooks)), [data.data]);
  const tell = useTell();
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [asked, setAsked] = useState<{ hook: WebhookLine; what: "change" | "secret" | "remove" }>();
  const [changed, setChanged] = useState({ url: "", events: [] as string[] });
  const post = <T,>(path: string, body: object) => api<T>(`${at}/webhooks${path}`, { method: "POST", body });

  const act = useAct(async ({ hook, what }: NonNullable<typeof asked>) => {
    if (what === "change") await post("", { id: hook.id, url: changed.url.trim(), events: changed.events, off: (await freshHook(at, hook)).off });
    else if (what === "remove") await post("/remove", { id: hook.id });
    else {
      const { secret } = await post<{ secret: string }>("/new-secret", { id: hook.id });
      setSecrets((all) => ({ ...all, [hook.id]: secret }));
    }
    await data.reload();
    setAsked(undefined);
    tell(what === "change" ? "The webhook is saved." : what === "remove" ? "The webhook is removed." : "The new secret is shown under the webhook.");
  });
  const close = () => (setAsked(undefined), act.clear());
  const judge = data.data?.webhooks.find(({ events }) => events.includes(JUDGES));

  return (
    <Part sign="webhook" title="Webhooks" side={<a href="/docs/webhooks#check">How to check the signature</a>}>
      <p className="quiet">We send a signed message to your server when something happens that it did not ask about.</p>
      <Loaded from={data} height="16rem">
        {({ webhooks, messages }) => (
          <>
            {webhooks.length ? (
              <ul className="hooks">
                {webhooks.map((hook) => (
                  <Hook
                    key={hook.id}
                    hook={hook}
                    messages={messages}
                    test={tests[hook.id]}
                    onTest={(number) => setTests((all) => ({ ...all, [hook.id]: number }))}
                    secret={secrets[hook.id]}
                    onSecret={(secret) => setSecrets(({ [hook.id]: _, ...rest }) => (secret === undefined ? rest : { ...rest, [hook.id]: secret }))}
                    onAsk={(what) => (setChanged({ url: hook.url, events: hook.events }), setAsked({ hook, what }))}
                    reload={data.reload}
                  />
                ))}
              </ul>
            ) : (
              <Empty title="No webhook yet">
                <p className="quiet">{manage ? "Add the address of your server, and choose what it hears of." : `An owner or an admin of ${app.workspace.name} can add one.`}</p>
              </Empty>
            )}
            {manage && live && webhooks.length > 0 && <p className="quiet small">“Send a test” sends a made-up message that names no player. It counts as one event.</p>}
            {manage &&
              live &&
              (webhooks.length >= MOST ? (
                <p className="quiet small">An app has {MOST} webhooks at most.</p>
              ) : webhooks.length ? (
                <details>
                  <summary>Add another webhook</summary>
                  <NewHook judge={judge} reload={data.reload} />
                </details>
              ) : (
                <NewHook judge={judge} reload={data.reload} />
              ))}
            {webhooks.length > 0 && <Messages messages={messages} webhooks={webhooks} reload={data.reload} />}
          </>
        )}
      </Loaded>
      {asked?.what === "change" && (
        <Ask sign="change" title="Change the webhook" calm yes="Save the webhook" disabled={!changed.url.trim() || !changed.events.length} busy={act.busy} problem={inWords(act.problem)} onYes={() => act.act(asked)} onNo={close}>
          <HookFields judge={judge?.id === asked.hook.id ? undefined : judge} url={changed.url} events={changed.events} onUrl={(url) => setChanged((old) => ({ ...old, url }))} onEvents={(events) => setChanged((old) => ({ ...old, events }))} />
        </Ask>
      )}
      {asked?.what === "secret" && (
        <Ask sign="key" title="Make a new secret?" calm yes="Make a new secret" busy={act.busy} problem={act.problem} onYes={() => act.act(asked)} onNo={close}>
          <p>
            For 24 hours each message to <code className="long">{hostOf(asked.hook.url)}</code> is signed with both, the old one and the new one. Put the new one on your server within that time. If you make another one today, the old one still counts.
          </p>
        </Ask>
      )}
      {asked?.what === "remove" && (
        <Ask sign="delete" title="Remove this webhook?" yes="Remove the webhook" busy={act.busy} problem={act.problem} onYes={() => act.act(asked)} onNo={close}>
          <p>
            We send nothing to <code className="long">{hostOf(asked.hook.url)}</code> any more. Its messages go too, also the ones that have not arrived.
          </p>
        </Ask>
      )}
    </Part>
  );
}

function NewHook({ judge, reload }: { judge?: WebhookLine; reload: () => Promise<void> }) {
  const { at } = useApp();
  const tell = useTell();
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const make = useAct(async () => {
    await api(`${at}/webhooks`, { method: "POST", body: { url: url.trim(), events } });
    setUrl("");
    setEvents([]);
    await reload();
    tell("The webhook is added. Its secret is behind “Show the secret”.");
  });
  const taken = make.problem?.code === TAKEN; // Every other refusal is about the address.
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), url.trim() && events.length && make.act())}>
      <HookFields url={url} events={events} onUrl={setUrl} onEvents={setEvents} judge={judge} wrong={taken ? undefined : make.problem?.message} />
      {taken && <Wrong>{inWords(make.problem)!.message}</Wrong>}
      <div>
        <Button type="submit" icon="plus" {...make.button} disabled={!url.trim() || !events.length}>
          Add the webhook
        </Button>
      </div>
    </form>
  );
}

type HookProps = {
  hook: WebhookLine;
  messages: MessageLine[];
  test?: number;
  onTest: (number: number) => void;
  secret?: string;
  onSecret: (secret?: string) => void;
  onAsk: (what: "change" | "secret" | "remove") => void;
  reload: () => Promise<void>;
};

/** One webhook: whether it arrives, then what can be done. */
function Hook({ hook, messages, test, onTest, secret, onSecret, onAsk, reload }: HookProps) {
  const { app, at } = useApp();
  const manage = app.may.manage;
  const live = app.status === "live";
  const tell = useTell();
  const post = <T,>(path: string, body: object) => api<T>(`${at}/webhooks${path}`, { method: "POST", body });
  const show = useAct(async () => onSecret((await post<{ secret: string }>("/secret", { id: hook.id })).secret));
  const send = useAct(async () => {
    onTest((await post<{ number: number }>("/test", { id: hook.id })).number);
    await reload();
  });
  // The switch moves at once. It goes back when the server says no.
  const [wanted, setWanted] = useState<boolean>();
  const turn = useAct(async (off: boolean, back: boolean) => {
    const { id, url, events } = await freshHook(at, hook);
    await post("", { id, url, events, off });
    await reload();
    tell(off ? "The webhook is off." : "The webhook is on again.", back ? undefined : { label: "Undo", run: () => void change(off, true) });
  });
  const change = async (on: boolean, back = false) => {
    setWanted(on);
    await turn.act(!on, back);
    setWanted(undefined);
  };
  const { is, arrived, failed, lost } = healthOf(hook, messages);
  const [state, words] = HEALTH[is];
  const told = hook.events.filter((kind) => kind !== JUDGES);
  const problem = show.problem ?? turn.problem ?? send.problem;
  return (
    <li className="hook">
      <header>
        <div>
          <h3 className="long">{hostOf(hook.url)}</h3>
          <code className="long quiet">{hook.url}</code>
        </div>
        {manage && <Switch label="Send messages" checked={wanted ?? !hook.off} disabled={!live || turn.busy} onChange={change} />}
      </header>
      <div className="stack tight">
        <p className="health">
          <State is={state}>{words}</State>
        </p>
        {is === "on" && arrived && (
          <p className="quiet">
            The newest message that arrived is from <When time={arrived.created_at} ahead={app.ahead} />.
          </p>
        )}
        {is === "failing" && (
          <p>
            The first failure was <When time={hook.failing_since} />, and nothing arrived since. {failed && advice(failed.status)} After 3 days without a message that arrives, we turn it off.
          </p>
        )}
        {is === "stopped" && (
          <p>
            Nothing arrived for 3 days, so we turned it off. The first failure was <When time={hook.failing_since} />. {failed && advice(failed.status)} Turn it on when your server is well, and send the messages
            again.
          </p>
        )}
        {is === "off" && <p className="quiet">It was turned off here or by your server.</p>}
        {(is === "quiet" || is === "waiting") && manage && live && <p className="quiet">Send a test to see that it arrives.</p>}
        {lost > 0 && (is === "on" || is === "off") && (
          <p className="small">
            {lost === 1 ? "1 of the last messages did not arrive." : `${lost} of the last messages did not arrive.`} {failed && advice(failed.status)}
          </p>
        )}
        <div role="status">{test !== undefined && <Tested message={messages.find((one) => one.number === test)} />}</div>
      </div>
      {hook.events.includes(JUDGES) && <Judge hook={hook} />}
      {secret && <Code what="the secret" wrap>{secret}</Code>}
      {manage && (
        <div className="row hook-acts">
          {live && !hook.off && (
            <Button icon="pulse" {...send.button} aria-label={`Send a test to ${hostOf(hook.url)}`} onClick={send.act}>
              Send a test
            </Button>
          )}
          {secret ? (
            <Button onClick={() => onSecret()}>Hide the secret</Button>
          ) : (
            <Button icon="key" {...show.button} onClick={show.act}>
              Show the secret
            </Button>
          )}
          {live && (
            <>
              <Button kind="plain" icon="pencil-simple" onClick={() => onAsk("change")}>Change</Button>
              <Button kind="plain" onClick={() => onAsk("secret")}>New secret</Button>
            </>
          )}
          <Button kind="danger" icon="trash" onClick={() => onAsk("remove")}>Remove</Button>
        </div>
      )}
      {problem && <Wrong>{problem.message}</Wrong>}
      {told.length > 0 && <p className="quiet small">Told when: {told.map(wordsFor).join(", ")}.</p>}
    </li>
  );
}

const KB = 1024;
const WORD = `a reason has 1 to ${RULES.word} small letters, numbers or _.`;
/** What was wrong with a field of an answer, by its name in worker/schemas.ts and in `misfit` of worker/live-room/rules.ts. The first that fits counts, and one inside a field goes by that field. */
const FIELDS: [name: string, says: string][] = [
  ["turn.n", "It has to be a whole number that never goes down. After the start of a match, and after a turn whose time ran out, it has to be higher than before."],
  ["turn.seats", "Give the seats of players who are still in the match, each one once. Computer players never get a turn: your server makes their moves by itself."],
  ["turn.seconds", `Use a whole number from ${count(RULES.turn.least)} to ${count(RULES.turn.most)}, or leave it out.`],
  ["turn", "Unless the match is over, each answer needs the turn that comes next, with its number and its seats."],
  ["state", `It was missing or larger than ${RULES.bytes.state / KB} KB. Unless the match is over, send the whole state in each answer.`],
  ["views", `Send one for each player who is still in the match, up to ${RULES.bytes.view / KB} KB each. If your game has no secrets, you can send one view for all.`],
  ["view", `It was larger than ${RULES.bytes.view / KB} KB. Send only what a player needs to see.`],
  ["result", "Name every seat once, with a place from 1. Leave out seats that no one took."],
  ["no", `Only a move can be refused, and ${WORD}`],
  ["void", `To end a match that counts for no one, give a reason: ${WORD}`],
];
/** What was wrong with the last answer that failed, and what to do. */
function whatFailed({ because, status }: NonNullable<WebhookLine["rules_fault"]>) {
  if (because === "no_answer") return `We got no whole answer in time. Your server has ${RULES.seconds.usual} seconds, or ${RULES.seconds.days} in a match over days.`;
  if (because === "status") return advice(status).replace("a status from 200 to 299", "status 200"); // Here only 200 is a yes.
  if (because === "too_large") return `The answer was larger than ${RULES.bytes.answer / KB} KB. Keep less in the state and in the views.`;
  if (because === "not_json") return "The answer wasn't a JSON object. Look for an error page or an empty answer.";
  const [, says] = FIELDS.find(([name]) => because === name || because.startsWith(`${name}.`)) ?? [];
  return <>The field <code>{because}</code> didn't fit. {says}</>;
}

/** The webhook that judges the moves of matches: how that differs from a message, and the last answer that failed. */
function Judge({ hook: { off, rules_fault: fault } }: { hook: WebhookLine }) {
  return (
    <div className="stack tight">
      <p><b>Judges the moves of matches</b></p>
      <p className="quiet small">We ask it during a match and wait for the answer. If players can leave a team behind for others, we also ask it before the game saves one. These questions never show under “Last messages”, and only one webhook can get them. <a href="/docs/match-rules">How your server judges a match</a></p>
      {off && <p>While it's off, no new match of these room kinds can start. A match that is being played stands still at the next move. It ends without counting {RULES.silent.usual} seconds later, or {RULES.silent.days / 86_400} days later in a match over days.</p>}
      {fault && (
        <div className="stack tight tested">
          <State is="warn">An answer in a match failed</State>
          <p className="small">{whatFailed(fault)}</p>
          <p className="quiet small">That was <When time={fault.at} />. We don't keep what was in an answer, so look in your server's log. This is the last one that failed, and it still shows after you fixed it.</p>
        </div>
      )}
    </div>
  );
}

/** What became of the test that was just sent. */
function Tested({ message }: { message?: MessageLine }) {
  if (!message || (message.state === "waiting" && !message.tries)) return <State is="wait">test on its way</State>;
  const [is, words] = message.state === "sent" ? (["good", "test arrived"] as const) : (["bad", message.tries ? "test did not arrive" : "test not sent"] as const);
  return (
    <div className="stack tight tested">
      <State is={is}>{words}</State>
      <p className="small">
        {!message.tries ? "The webhook went off before we could send it." : message.status === null ? "We got no answer from your server." : `Your server answered ${message.status}.`}
        {message.next_try_at && (
          <>
            {" "}
            We try again <When time={message.next_try_at} />.
          </>
        )}
      </p>
    </div>
  );
}

const SHOWN = 8;

function Messages({ messages, webhooks, reload }: { messages: MessageLine[]; webhooks: WebhookLine[]; reload: () => Promise<void> }) {
  const [all, setAll] = useState(false);
  const rows = useRows<HTMLUListElement>();
  const hooks = new Map(webhooks.map((hook) => [hook.id, hook]));
  if (!messages.length) return <p className="quiet">No message yet. The last 50 show here, with what your server answered.</p>;
  return (
    <div className="stack">
      <div className="stack tight">
        <h3><Sign of="email" />Last messages</h3>
        <p className="quiet small">The last 50. We keep one for 7 days after it arrived, a warning about a streak for 1 day, and for 30 days when it did not arrive. Open one to see what it says.</p>
      </div>
      <ul className="messages" ref={rows}>
        {(all ? messages : messages.slice(0, SHOWN)).map((message) => (
          <Message key={message.number} message={message} hook={hooks.get(message.webhook)} reload={reload} />
        ))}
      </ul>
      {messages.length > SHOWN && (
        <div>
          <Button kind="plain" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${messages.length}`}
          </Button>
        </div>
      )}
    </div>
  );
}

/** One line of the list. It opens to what was sent and what came back. */
function Message({ message, hook, reload }: { message: MessageLine; hook?: WebhookLine; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const manage = app.may.manage;
  const tell = useTell();
  const [opened, setOpened] = useState(false); // What it says is read when a person first opens it, and then kept.
  const again = useAct(async () => {
    await api(`${at}/webhooks/send-again`, { method: "POST", body: { number: message.number } });
    await reload();
    tell("It is on its way again.");
  });
  const may = manage && app.status === "live" && message.state !== "waiting" && hook && !hook.off;
  const send = may && (
    <Button {...again.button} aria-label={`Send the message about “${wordsFor(message.type)}” number ${message.number} again`} onClick={again.act}>
      Send again
    </Button>
  );
  return (
    <li>
      <details onToggle={(e) => e.currentTarget.open && setOpened(true)}>
        <summary>
          <Icon name="arrow-right" />
          <span className="message-state">{message.state === "sent" ? <State is="good">arrived</State> : message.state === "failed" ? <State is="bad">failed</State> : <State is="wait">{message.tries ? "trying again" : "waiting"}</State>}</span>
          <span className="message-what">{wordsFor(message.type)}</span>
          <code className="long quiet">{hook ? hostOf(hook.url) : "removed"}</code>
          <span className="quiet small">
            <When time={message.created_at} ahead={app.ahead} />
          </span>
        </summary>
        <div className="stack message-body">
          <p>
            {message.status !== null ? `Your server answered ${message.status}.` : message.tries ? "We got no answer from your server." : message.state === "waiting" ? "It is not sent yet." : "It was never sent."}
            {message.tries > 1 && ` That took ${message.tries} tries.`}
            {message.state === "waiting" && message.next_try_at && !!message.tries && (
              <>
                {" "}
                We try again <When time={message.next_try_at} />.
              </>
            )}
          </p>
          {message.state === "sent" && send && <div>{send}</div>}
          {!manage ? <p className="quiet">An owner or an admin of {app.workspace.name} can read what it says, and send it again.</p> : opened && <WasSent number={message.number} />}
        </div>
      </details>
      {message.state === "failed" && send}
      {again.problem && <Wrong>{again.problem.message}</Wrong>}
    </li>
  );
}

/** The text of one message, as it is sent. */
function WasSent({ number }: { number: number }) {
  const { at } = useApp();
  const [text, setText] = useState<string>();
  const read = useAct(async () => {
    const { sent } = await api<{ sent: string }>(`${at}/webhooks/message`, { method: "POST", body: { number } });
    setText(JSON.stringify(JSON.parse(sent), null, 2));
  });
  useEffect(() => void read.act(), []);
  return (
    <Loaded from={{ data: text, problem: read.problem, reload: () => void read.act() }} height="9rem">
      {(text) => (
        <div className="stack tight">
          <Code what="the message" wrap>{text}</Code>
          <p className="quiet small">Shown with line breaks. We send it on one line, and sign that exact text.</p>
        </div>
      )}
    </Loaded>
  );
}
