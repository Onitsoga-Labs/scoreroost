import { type ClipboardEvent, type CSSProperties, type FormEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { AgentAsks, CloudflareLogin, CodeSent, Door, Puzzle } from "../worker/contract";
import { ownPage } from "../worker/own-page";
import { PARTS, solve } from "../worker/puzzle";
import { REASONS } from "../worker/reasons";
import { api, toSignIn, useAct, useData } from "./api";
import { Words } from "./app";
import "./door.css";
import { Gate, IN, OPEN, RunBy, SHUT } from "./gate";
import { keptInvite } from "./invite";
import { Button, Field, Icon, Loaded, Pick, Sign, Trouble, Wrong, focusIt } from "./ui";

/* The pages outside the app: sign in, and let an agent in. */

/** Why a sign-in stopped, in our words. The first two come from Better Auth, for an agent. The others come from worker/cloudflare-login.ts. */
const STOPPED: Record<string, string> = {
  wrong_question: "Your agent asked for something that we do not offer. Update the agent, or remove ScoreRoost from it and add it again.",
  invalid_client: "Your agent uses a connection that ended long ago. Remove ScoreRoost from the agent, add it again, and it asks anew.",
  not_guarded: REASONS.not_guarded,
  login_not_set_up: REASONS.login_not_set_up,
  wrong_cloudflare_token: REASONS.wrong_cloudflare_token,
  cloudflare_unavailable: REASONS.cloudflare_unavailable,
  sign_up_closed: REASONS.sign_up_closed,
  slow_down: REASONS.slow_down,
  internal: "Something failed on our side. Try again in a moment.",
};
const EXPIRED = "That sign-in took too long or was already used. Start again from your agent.";

/** The signed question of an agent that waits for this person, to hand on with the sign-in. The word of a refusal is not part of it, and would break the seal. */
const question = (query = new URLSearchParams(location.search)) => (query.delete("error"), query.has("client_id") ? { oauth_query: `${query}` } : {});
/** The browser is leaving. The button stays busy until it has, or until Back shows this page again as it was. */
const leave = async (url: string) => {
  location.assign(url);
  await new Promise((resolve) => addEventListener("pageshow", resolve, { once: true }));
};

export function SignIn() {
  const [query] = useSearchParams();
  const error = query.get("error");
  const agent = query.has("client_id");
  // Somebody who comes back without `next` may still have an invite that waits.
  const next = ownPage(query.get("next") ?? (!agent && keptInvite() ? "/invite" : null));
  const invited = !agent && next === "/invite";
  const door = useData<Door>("/api/door");
  const [open, setOpen] = useState(0);
  const [spare, setSpare] = useState<boolean>(); // With Cloudflare's login: whether the person has a code. False once they came back from there.
  const [own, setOwn] = useState(false); // With our codes: whether the owner uses the setup password, for the day on which no code arrives.
  const trouble = error ? (Object.hasOwn(STOPPED, error) ? STOPPED[error]! : EXPIRED) : door.data?.cloudflare?.team === null && REASONS.login_not_set_up;
  useEffect(() => void (document.title = "Sign in | ScoreRoost"), []);
  // Somebody who is signed in has nothing to do here, unless a new sign-in is asked for: by an agent's question, or by the page that deletes an account.
  const through = !!door.data?.signed_in && !agent && !error && !query.has("again");
  useEffect(() => void (through && location.replace(next)), [through, next]);
  const full = door.data?.ready && !door.data.open;
  return (
    <Gate open={full && !open ? SHUT / 2 : open}>
      {trouble && (
        <div className="note bad" role="alert">
          <Icon name="warning-circle" />
          <p><Words>{trouble}</Words></p>
        </div>
      )}
      <Loaded from={through ? { ...door, data: undefined } : door} height="29rem">
        {({ ready, open: places, again, invites, cloudflare, setup }) => {
          const title = agent ? "Sign in to let your agent in" : invited ? "Sign in to see your invite" : "Sign in";
          const then = agent ? "Your agent's question comes next." : invited ? "Your invite comes next." : next.startsWith("/app") ? "Your apps come next." : "Your page comes next.";
          return cloudflare && !spare ? (
            <ByCloudflare
              {...cloudflare}
              title={title}
              about={`${invited ? "Use the email address that the invite was made for." : cloudflare.team ? "Cloudflare asks who you are." : ""}${cloudflare.team ? "" : " Only a code works at the moment."} ${then}`.trim()}
              to={`/auth/cloudflare?${question(new URLSearchParams(query)).oauth_query ?? new URLSearchParams({ next })}`}
              invited={invited}
              out={query.has("out")}
              back={spare === false}
              onCode={() => setSpare(true)}
            />
          ) : setup && (own || !ready) ? (
            <BySetup state={setup} next={next} title={title} then={then} onOpen={setOpen} back={cloudflare ? "Sign in with Cloudflare" : ready ? "Sign in with a code" : undefined} onBack={() => (setSpare(false), setOwn(false))} />
          ) : (
            <ByEmail
              mails={ready}
              closed={places ? undefined : again ? `New accounts are full for now, and open again ${whenIs(again)}. An invite still works.` : invites ? "A new account needs an invite." : "We take no new accounts at the moment."}
              next={next}
              title={title}
              about={`${agent ? "Next, you choose what it may do." : invited ? "Use the email address that the invite was made for." : places ? "" : "You sign in with a code."}${places && !invited ? " New here? The same code makes your account." : ""}`.trim()}
              then={then}
              onOpen={setOpen}
              onBack={cloudflare && (() => setSpare(false))}
              onSetup={setup === "open" ? () => setOwn(true) : undefined}
            />
          );
        }}
      </Loaded>
      {!through && open !== IN && <RunBy by={door.data?.run_by} />}
    </Gate>
  );
}

/** Cloudflare asks who somebody is, on its own page. A link, and nothing here opens it by itself: a sign-out or a refusal must end on this page. */
const ByCloudflare = ({ team, title, about, to, invited, out, back, onCode }: CloudflareLogin & { title: string; about: string; to: string; invited: boolean; out: boolean; back: boolean; onCode: () => void }) => (
  <div className="way">
    <div className="upper">
      <div className="stack tight">
        <h1 ref={back ? focusIt : undefined} tabIndex={-1}>{title}</h1>
        <p className="quiet">{about}</p>
      </div>
      {out && team && (
        <div className="note">
          <Icon name="sign-out" />
          <p>You are signed out here. Cloudflare still knows you in this browser. <a href={`https://${team}/cdn-cgi/access/logout`}>Sign out there too</a>, and you leave every other site that you open through it.</p>
        </div>
      )}
      {invited && team && (
        <div className="note">
          <Icon name="envelope-simple" />
          <p>No code from Cloudflare? Then whoever runs this copy has to let your address in first.</p>
        </div>
      )}
    </div>
    {team && <a className="button main" href={to}>Continue with Cloudflare</a>}
    <div className="stack tight">
      <p className="quiet small">We keep your email address for your account. No password, no name.</p>
      <div className="row"><Button kind="plain" onClick={onCode}>I have a code</Button></div>
    </div>
  </div>
);

/** Where the owner of a copy finds the two values that they typed when they made it. The docs have their names, and this page links there: the script of a page holds no name of a setting. */
const AT_CLOUDFLARE = "Workers & Pages > your Worker > Settings > Variables and Secrets";
const SETUP: Record<Exclude<Door["setup"], undefined | "open">, string> = {
  no_owner: `This copy has no owner yet. If it is yours, open Cloudflare, go to ${AT_CLOUDFLARE}, and add your email address and a setup password.`,
  short: `The setup password of this copy is too short to work. If it is yours, open Cloudflare, go to ${AT_CLOUDFLARE}, and set one with 12 characters or more.`,
  used: `The setup password of this copy has done its one sign-in. If it is yours, open Cloudflare, go to ${AT_CLOUDFLARE}, and set a new one. It works once too.`,
};

/** The owner of a copy that came from Cloudflare's deploy button: worker/setup-password.ts. A copy that sends codes shows it only to somebody who asks. `back` names the usual way, if there is one. */
function BySetup({ state, next, title, then, onOpen, back: usual, onBack }: { state: NonNullable<Door["setup"]>; next: string; title: string; then: string; onOpen: (open: number) => void; back?: string; onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [missing, setMissing] = useState<{ email?: string; password?: string }>({});
  const [through, setThrough] = useState(false);
  const enter = useAct(async () => {
    const { url } = await api<{ url: string }>("/auth/setup", { method: "POST", body: { email: email.trim().toLowerCase(), password, ...question() } });
    setThrough(true);
    onOpen(IN);
    await leave("oauth_query" in question() ? url : next);
    setThrough(false);
    onOpen(0);
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (enter.busy) return;
    const wrong = { email: wrongAddress(email.trim().toLowerCase()) || undefined, password: password ? undefined : "Type the password." };
    setMissing(wrong);
    if (wrong.email || wrong.password) event.currentTarget.querySelectorAll("input")[wrong.email ? 0 : 1]!.focus();
    else void enter.act();
  };
  const back = usual && <div className="row"><Button kind="plain" onClick={onBack}>{usual}</Button></div>;
  return state === "open" ? (
    <>
      <form className="way" onSubmit={submit} noValidate inert={through}>
        <div className="upper">
          <div className="stack tight">
            <h1>{title}</h1>
            <p className="quiet">Type the two values that you gave Cloudflare when you made this copy.</p>
          </div>
          <Field label="Email address" type="email" name="email" autoComplete="email" spellCheck={false} autoFocus readOnly={enter.busy} value={email} wrong={missing.email} onChange={(typed) => (setEmail(typed), setMissing({}), enter.clear())} />
          <Field label="Setup password" type="password" name="password" autoComplete="off" spellCheck={false} readOnly={enter.busy} value={password} wrong={missing.password ?? enter.problem?.message} onChange={(typed) => (setPassword(typed), setMissing({}), enter.clear())} />
        </div>
        <Button type="submit" kind="main" busy={enter.busy}>{enter.busy ? "Signing in" : "Sign in"}</Button>
        <div className="stack tight">
          <p className="quiet small">The password works once. <a href="/docs/your-own-copy#button">What comes after it</a></p>
          {back}
        </div>
      </form>
      {through && <Welcome then={then} />}
    </>
  ) : (
    <div className="way">
      <div className="upper">
        <h1>{title}</h1>
        <div className="note">
          <Icon name="key" />
          <p>{SETUP[state]} <a href="/docs/your-own-copy#button">How to do it</a></p>
        </div>
      </div>
      <Button kind="main" onClick={() => location.reload()}>Look again</Button>
      {back}
    </div>
  );
}

const WAIT = 30; // Seconds before a new code can be asked for.
const LETTERS = 8;
/** The day only when it is another one: a reader far from UTC gets the new places in the middle of their day. */
const whenIs = (time: number) => {
  const then = new Date(time);
  const clock = then.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
  return then.toDateString() === new Date().toDateString() ? `at ${clock}` : `tomorrow at ${clock}`;
};
/** As the server reads an address, so that nobody solves a puzzle for one that it refuses. */
const wrongAddress = (email: string) =>
  !/^[^@]+@[^@]+\.[^@]+$/.test(email)
    ? "Type your whole email address."
    : !/^(?!\.)(?!.*\.\.)([\w'+\-.]*)[\w+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(email) && "We cannot use this address. Look for a space, two dots in a row or a letter with a mark.";

/** First the address, then the code, on this page. Without `mails` this copy cannot send a code, so the person brings one that `bun run code` made (scripts/install.ts). `onBack` leads to the login of Cloudflare, where that is the usual way. `onOpen` hears how far the door is open: a little more with each part of the puzzle, and all the way with the right code. */
function ByEmail({ mails, closed, next, title, about, then, onOpen, onBack, onSetup }: { mails: boolean; closed?: string; next: string; title: string; about: string; then: string; onOpen: (open: number) => void; onBack?: () => void; onSetup?: () => void }) {
  const [email, setEmail] = useState("");
  // Where the code went, which is not always what stands in the field now. `times` is 0 for somebody who came back with a code that they have.
  const [sent, setSent] = useState<{ to: string; throwaway: boolean; times: number }>();
  const [code, setCode] = useState("");
  const [parts, setParts] = useState(0);
  const [through, setThrough] = useState(false);
  const [wait, setWait] = useState(0);
  const [missing, setMissing] = useState<string>();
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  // A door that one code opened stays open while the next one is on its way.
  const open = through ? IN : sent?.times ? OPEN : (parts / PARTS) * OPEN;
  useEffect(() => onOpen(open), [open, onOpen]);

  const typed = email.trim().toLowerCase(); // As the server reads it. The puzzle is for this very text.
  const send = useAct(async () => {
    const to = sent?.to ?? typed;
    setParts(0);
    try {
      const { puzzle, bits } = await api<Puzzle>("/auth/puzzle");
      const { throwaway } = await api<CodeSent>("/auth/code", { method: "POST", body: { email: to, puzzle, guesses: await solve(puzzle, to, bits, setParts) } });
      setSent({ to, throwaway, times: (sent?.times ?? 0) + 1 });
      setCode("");
      setWait(WAIT);
    } finally {
      setParts(0);
    }
  });
  // The code comes as an argument: the eighth letter sends it before the page is drawn again.
  const check = useAct(async (code: string) => {
    const { url } = await api<{ url: string }>("/auth/code/check", { method: "POST", body: { email: sent!.to, code, ...question() } });
    setThrough(true); // The door opens while the browser is on its way. Nothing waits for it.
    await leave("oauth_query" in question() ? url : next);
    setThrough(false);
  });
  /** Says what is wrong with the form, and puts the keyboard there. */
  const refuse = (wrong: string | false, form: HTMLFormElement | null) => {
    setMissing(wrong || undefined);
    if (wrong) form?.querySelector("input")?.focus();
    return !!wrong;
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (send.busy || check.busy) return;
    const wrong = sent ? code.length < LETTERS && `Type all ${LETTERS} letters and digits of the code.` : wrongAddress(typed);
    if (!refuse(wrong, event.currentTarget)) void (sent ? check.act(code) : mails ? send.act() : toCode());
  };
  const toCode = () => (send.clear(), setSent({ to: typed, throwaway: false, times: 0 }));
  /** For somebody whose page is new and whose code is not: a phone drops a page while they read their mail. */
  const have = (event: MouseEvent<HTMLButtonElement>) => {
    if (!refuse(wrongAddress(typed), event.currentTarget.form)) toCode();
  };
  const change = () => (setSent(undefined), setCode(""), setMissing(undefined), check.clear(), send.clear());
  const type = (now: string) => {
    if (check.busy || now === code) return;
    setCode(now);
    setMissing(undefined);
    check.clear();
    if (now.length === LETTERS) void check.act(now);
  };
  const working = parts < PARTS ? `Solving the puzzle, ${parts} of ${PARTS}` : "Sending your code";

  return (
    <>
      {sent ? (
        <form key="code" className="way" onSubmit={submit} noValidate inert={through}>
          <div className="upper">
            <div className="stack tight">
              <h1>{sent.times ? "Check your email" : "Type your code"}</h1>
              <p role="status">
                {!mails ? <>It is the last one that was made for <b>{sent.to}</b>.</> : !sent.times ? <>It is in the last mail we sent to <b>{sent.to}</b>.</> : <>{sent.times > 1 ? "Another code" : "A code"} is on its way to <b>{sent.to}</b>{sent.times > 1 ? ". If none comes, try the last one you got." : ", if that address can sign in."}</>}
              </p>
            </div>
            {sent.throwaway && (
              <div className="note warn">
                <Icon name="warning-circle" />
                <p>This looks like a temporary address. It cannot open a new account, so use one that you keep.</p>
              </div>
            )}
            {/* A new field after each send takes the focus, which the button loses while it waits. */}
            <CodeField key={sent.times} value={code} onChange={type} busy={check.busy} wrong={missing ?? check.problem?.message} again={!!check.problem && check.problem.code !== "offline"} />
          </div>
          <Button type="submit" kind="main" busy={check.busy}>{check.busy ? "Signing in" : "Sign in"}</Button>
          <div className="stack tight">
            <p className="quiet small">{mails ? "The code works once, for as long as the mail says. No new mail after a minute? Use the newest code you got, or look in the spam folder." : "The code works once, for 10 minutes."}</p>
            {send.problem && <Wrong>{send.problem.message}</Wrong>}
            <div className="row">
              {mails && <Button busy={send.busy} disabled={wait > 0 || check.busy} onClick={() => send.act()}>{send.busy ? (parts < PARTS ? `Solving, ${parts} of ${PARTS}` : "Sending") : wait ? `New code in ${wait} s` : "Send a new code"}</Button>}
              <Button kind="plain" disabled={send.busy || check.busy} onClick={change}>Change the address</Button>
            </div>
          </div>
        </form>
      ) : (
        <form key="address" className="way" onSubmit={submit} noValidate>
          <div className="upper">
            <div className="stack tight">
              <h1>{title}</h1>
              <p className="quiet">{about}</p>
            </div>
            {!mails && (
              <div className="note">
                <Icon name="key" />
                <p>This copy of ScoreRoost sends no code by email. Ask whoever runs it for one. They make it with <code>bun run code</code> and your address.</p>
              </div>
            )}
            {mails && closed && (
              <div className="note">
                <Icon name="clock" />
                <p>{closed} If you have an account, sign in as always.</p>
              </div>
            )}
            <Field label="Email address" type="email" name="email" autoComplete="email" spellCheck={false} autoFocus readOnly={send.busy} value={email} wrong={missing ?? send.problem?.message} onChange={(typed) => (setEmail(typed), setMissing(undefined), send.clear())} />
            {!(missing ?? send.problem) && <Parts done={send.busy ? parts : undefined} />}
          </div>
          <Button type="submit" kind="main" icon={mails ? "envelope-simple" : undefined} busy={send.busy}>{send.busy ? working : mails ? "Send me a code" : "I have a code"}</Button>
          <div className="stack tight">
            <p className="quiet small">{send.busy ? "Your browser solves a small puzzle first. It slows down programs that ask for many codes." : "We keep this address for your account. No password, no name."}</p>
            {mails && <div className="row"><Button kind="plain" disabled={send.busy} onClick={have}>I have a code</Button>{onSetup && <Button kind="plain" disabled={send.busy} onClick={onSetup}>Use the setup password</Button>}</div>}
            {onBack && <div className="row"><Button kind="plain" onClick={onBack}>Sign in with Cloudflare</Button></div>}
          </div>
        </form>
      )}
      <p className="sr" role="status">{send.busy && "Your browser solves a small puzzle, then we send the code."}</p>
      {through && <Welcome then={then} />}
    </>
  );
}

/** What the box says while the page behind it opens. */
const Welcome = ({ then }: { then: string }) => (
  <div className="welcome">
    <h1 ref={focusIt} tabIndex={-1}>You are in</h1>
    <p>{then}</p>
  </div>
);

/** The eight parts of the puzzle, as the browser really solves them. Without a number it only keeps the place. */
const Parts = ({ done }: { done?: number }) => (
  <div className="parts" {...(done !== undefined && { role: "progressbar", "aria-label": "The puzzle", "aria-valuemin": 0, "aria-valuemax": PARTS, "aria-valuenow": done })}>
    {done !== undefined && Array.from({ length: PARTS }, (_, i) => <i key={i} className={i < done ? "done" : ""} />)}
  </div>
);

const clean = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** One real field over eight boxes. Its letters are clear and have the pitch of the boxes, so the caret, a press and a selection land where they should. */
function CodeField({ value, onChange, busy, wrong, again }: { value: string; onChange: (value: string) => void; busy: boolean; wrong?: string; again: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [[start, end], setAt] = useState<[number, number]>([0, 0]); // What is selected, or where the caret stands.
  const [had, setHad] = useState(0); // How many letters stood here before the last change. A pasted code lands from there, one after the other.
  // After a wrong code the next letter starts again. An arrow key keeps what is there.
  useEffect(() => {
    if (again) (ref.current?.focus(), ref.current?.select(), setAt([0, LETTERS]));
  }, [again]);
  const take = (text: string, spot: number) => {
    const field = ref.current!;
    field.value = text; // Before React does it, so that the caret stays where the person types.
    field.setSelectionRange(spot, spot);
    setAt([spot, spot]);
    setHad([...text].findIndex((letter, i) => letter !== value[i]));
    onChange(text);
  };
  const type = (field: HTMLInputElement) => {
    const all = clean(field.value);
    const spot = clean(field.value.slice(0, field.selectionStart ?? undefined)).length;
    if (value.length === LETTERS && all.length > LETTERS) return take(value, Math.min(spot, LETTERS)); // No room for a ninth.
    take(all.slice(0, LETTERS), Math.min(spot, LETTERS));
  };
  /** A whole code takes the place of what stands here. */
  const paste = (event: ClipboardEvent) => {
    const text = clean(event.clipboardData.getData("text"));
    if (text.length !== LETTERS || busy) return;
    event.preventDefault();
    take(text, LETTERS);
  };
  const here = (i: number) => (start === end ? i === Math.min(start, LETTERS - 1) : i >= start && i < end);
  return (
    <div className="field">
      <label htmlFor="code">Code</label>
      <p className="hint" id="code-hint">8 letters and digits. The last one signs you in.</p>
      <div className={`eight ${wrong ? "no" : ""}`}>
        {Array.from({ length: LETTERS }, (_, i) => (
          <span key={i} aria-hidden="true" className={`${value[i] ? "full" : ""} ${here(i) ? "here" : ""}`}>
            {value[i] && <b key={value[i]} style={{ "--late": `${Math.max(0, i - had) * 30}ms` } as CSSProperties}>{value[i]}</b>}
          </span>
        ))}
        <input
          ref={ref}
          id="code"
          name="code"
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          readOnly={busy}
          value={value}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={`code-hint${wrong ? " code-wrong" : ""}`}
          onChange={(event) => type(event.currentTarget)}
          onPaste={paste}
          onSelect={({ currentTarget: { selectionStart, selectionEnd } }) => setAt([selectionStart ?? 0, selectionEnd ?? 0])}
        />
      </div>
      {wrong ? <Wrong id="code-wrong">{wrong}</Wrong> : <Parts />}
    </div>
  );
}

/** Where the answer goes, from the signed question. An agent can choose its name, and cannot choose this. */
function goesTo(address: string | null) {
  try {
    const url = new URL(address ?? "");
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return { text: "a program on this computer", detail: url.host };
    if (url.protocol === "https:") return { text: url.host, detail: "a website" };
    if (!["http:", "javascript:", "data:", "vbscript:", "blob:", "file:"].includes(url.protocol)) return { text: "an app on this computer", detail: url.protocol.slice(0, -1) };
  } catch {}
  return null;
}

const CLOSING = "It is closing, so an agent can only read there, and stop or remove things.";

export function Connect() {
  const [query] = useSearchParams();
  const client = query.get("client_id");
  const target = goesTo(query.get("redirect_uri"));
  const mayWrite = query.get("scope")?.split(" ").includes("write");
  const about = useData<AgentAsks>(client && target ? `/api/agents/${encodeURIComponent(client)}` : null);
  const [may, setMay] = useState<"manage" | "write" | "read">(mayWrite ? "write" : "read");
  const [chosen, setChosen] = useState("");
  const [unpicked, setUnpicked] = useState(false);
  const [answered, setAnswered] = useState<"yes" | "no">();
  useEffect(() => void (document.title = "Let an agent in | ScoreRoost"), []);
  useEffect(() => {
    if (about.problem?.code === "signed_out") location.replace(`/signin${location.search}`);
  }, [about.problem]);

  const studios = about.data?.studios ?? [];
  const studio = studios.length === 1 ? studios[0]!.id : chosen;
  const answer = useAct(async (accept: boolean) => {
    const scope = (query.get("scope") ?? "").split(" ").filter((name) => (name !== "write" || may !== "read") && (name !== "manage" || may === "manage")).join(" ");
    try {
      const { url } = await api<{ url: string }>("/auth/oauth2/consent", { method: "POST", body: { accept, oauth_query: location.search.slice(1), ...(accept && { scope, studio }) } });
      if (!goesTo(url)) throw { code: "bad_address", message: "The agent gave an address that we do not open. Nothing was allowed." };
      setAnswered(accept ? "yes" : "no");
      location.assign(url);
    } catch (problem) {
      if ((problem as { code?: string }).code === "signed_out") return toSignIn();
      throw problem;
    }
  });

  return (
    <Gate open={answered === "yes" ? OPEN : answered === "no" ? SHUT : 0} long={!!client && !!target}>
        {!client || !target ? (
          <>
            <h1>Start from your agent</h1>
            <p className="quiet">This page answers an agent that asks to come in. Ask yours to connect to ScoreRoost, and it opens the page with its question.</p>
            <div>
              <a className="button" href="/app/account">See your agents</a>
            </div>
          </>
        ) : answered ? (
          <>
            <h1 ref={focusIt} tabIndex={-1}>{answered === "yes" ? "Your agent is in" : "You kept it out"}</h1>
            <p className="quiet">{answered === "yes" ? "Go back to it and carry on. You can close this page." : "Nothing changed. You can close this page."}</p>
          </>
        ) : (
          <Loaded from={about} height="22rem">
            {({ name, email, studios, refused }) => (
              <>
                <h1>Let this agent in?</h1>
                <dl className="asks">
                  <div>
                    <dt><Sign of="agent" />It calls itself</dt>
                    <dd>{name || "nothing"}</dd>
                  </div>
                  <div>
                    <dt><Icon name="arrow-right" />The answer goes to</dt>
                    <dd>{target.text} <span className="mono quiet">{target.detail}</span></dd>
                  </div>
                  <div>
                    <dt><Sign of="email" />You are</dt>
                    <dd className="mono">{email}</dd>
                  </div>
                  {studios.length === 1 && (
                    <div>
                      <dt><Sign of="studio" />It gets into</dt>
                      <dd>{studios[0]!.name}{studios[0]!.state === "closing" && <span className="quiet"> {CLOSING}</span>}</dd>
                    </div>
                  )}
                </dl>
                {refused ? (
                  <Trouble problem={{ code: "refused", message: refused }} />
                ) : (
                  <>
                    <div className="note warn">
                      <Icon name="warning-circle" />
                      <p>Any program can choose that name. Say yes only if you started this yourself, just now.</p>
                    </div>
                    {studios.length > 1 && (
                      <div>
                        <Pick
                          label="Which studio it gets into"
                          hint="It reaches this one only."
                          value={chosen}
                          onChange={(id) => (setChosen(id), setUnpicked(false))}
                          options={studios.map(({ id, name, logo, role, state, refused }) => ({ value: id, label: name, logo: { id, name, logo }, about: refused ?? (state === "closing" ? CLOSING : `Your role: ${role}.`), disabled: !!refused }))}
                        />
                        {unpicked && <Wrong>Pick a studio first.</Wrong>}
                      </div>
                    )}
                    <Pick
                      label="What it may do"
                      value={may}
                      onChange={setMay}
                      options={[
                        { value: "read", label: "Only read", sign: "viewer", about: "See apps, boards, rewards, key names and results. It changes nothing, and it gets no player ids and no secret keys." },
                        { value: "write", label: "Set up and read", sign: "change", about: "Create apps, boards, rewards and webhooks. Add and stop keys. Make a board public. See results. With a key or a webhook that it sets up, it can also reach player ids and delete players.", disabled: !mayWrite },
                        { value: "manage", label: "Manage everything", sign: "appSettings", about: "All of that, and also: change the settings and the spending limits of the studio and its apps, publish news, turn push on, add your keys at Apple, Google and Steam, and save webhook secrets and gift codes on your computer. We tell it to ask you first when something costs money, reaches players or cannot be taken back. An agent can ignore that, so pick this for one that you trust.", disabled: !mayWrite },
                      ]}
                    />
                    <p className="quiet">It reaches every app of that studio. The AI service behind it receives what it reads. You can stop it at any time under Agents.</p>
                  </>
                )}
                {answer.problem && <Trouble problem={answer.problem} />}
                <div className="row">
                  {!refused && <Button kind="main" busy={answer.busy} onClick={() => (studio ? answer.act(true) : setUnpicked(true))}>Let it in</Button>}
                  {!studios.length && <a className="button main" href="/app">Join or make a studio</a>}
                  <Button busy={answer.busy} onClick={() => answer.act(false)}>Keep it out</Button>
                </div>
              </>
            )}
          </Loaded>
        )}
    </Gate>
  );
}
