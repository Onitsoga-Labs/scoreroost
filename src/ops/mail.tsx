import { type ReactNode, createContext, useContext, useState } from "react";
import type { MailNow, MailWhy, OpsMail, TestMail } from "../../worker/contract";
import { Words } from "../app";
import { type Problem, api, isProblem, useAct } from "../api";
import { CodeStep } from "../shared";
import { useUnsaved } from "../unsaved";
import { Button, Field, Icon, State, When, Wrong, focusIt } from "../ui";

/* Who sends the mails of the copy, who gets its alerts, and whether email works. The settings and the first setup show the same form. */

type Read = { data?: OpsMail; problem?: Problem; reload: () => Promise<void> };
/** One read for the whole desk (src/ops.tsx): the line over each page, the first setup and the settings. */
export const MailContext = createContext<Read>({ reload: async () => {} });
export const useMail = () => useContext(MailContext);

const SAID: Record<MailNow["state"], ["good" | "warn" | "bad", string]> = { works: ["good", "works"], not_tested: ["warn", "not tested yet"], no_sender: ["warn", "not set up"], fails: ["bad", "fails"] };
export const MailState = ({ of }: { of: MailNow["state"] }) => <State is={SAID[of][0]}>{SAID[of][1]}</State>;

const CODE_LASTS = 10 * 60_000;
const isAddress = (text: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text);
const wrongAddress = (text: string) => (text.trim() && !isAddress(text.trim()) ? "Write one whole email address." : undefined);

/** A first idea for the sender, on the domain of this copy. Nobody can send from workers.dev, and what is left of studio.co.uk is nobody's domain. */
function idea() {
  const parts = location.hostname.split(".");
  const domain = parts.slice(parts.length > 2 ? 1 : 0);
  return /(\.workers\.dev|localhost|\.\d+)$/.test(location.hostname) || domain[0]!.length < 4 ? "" : `scores@${domain.join(".")}`;
}

/** What stopped a mail, and the page of Cloudflare where it is put right. `now`: it is the answer to a press. */
const Why = ({ title, now, why: { says, next, link }, children }: { title: string; now?: boolean; why: MailWhy | MailNow; children?: ReactNode }) => (
  <div className="note bad" role={now ? "alert" : undefined}>
    <Icon name="warning-circle" />
    <div className="stack tight">
      <p><b>{title}</b> {says}</p>
      {next && <p><Words>{next}</Words></p>}
      {children}
      {link && <div><a className="button" href={link.url} target="_blank" rel="noreferrer">Open {link.name}<span className="sr"> at Cloudflare, in a new tab</span></a></div>}
    </div>
  </div>
);

/**
 * The sender, who gets the alerts, and the test mail that proves both. An address for alerts counts only after its code.
 * `onward`: in the first setup, where one press leads on. `skip` stands beside that press.
 */
export function AlertMail({ it, reload, onward, skip }: { it: OpsMail; reload: () => Promise<void>; onward?: () => Promise<unknown>; skip?: ReactNode }) {
  const { mail, from, owner, alert_to, alert_to_fails, tests_left } = it;
  const now = alert_to ?? owner;
  const [sender, setSender] = useState(() => from ?? idea());
  const [text, setText] = useState(now);
  const [sent, setSent] = useState<{ to: string; at?: number }>(); // Without `at` the person has a code from before, and we do not know its age.
  const [code, setCode] = useState("");
  const [why, setWhy] = useState<MailWhy | null>(null);
  const [moves, setMoves] = useState(0); // What was pressed is gone then, so the keyboard goes to the line that says where the alerts go.
  const to = text.trim().toLowerCase();
  const by = sender.trim().toLowerCase();
  useUnsaved(!sent && (to !== now || (!!from && by !== from)));
  const send = useAct(
    async (to: string) => {
      setWhy(null);
      const said = await api<TestMail>("/api/ops/mail/test", { method: "POST", body: { to, ...(by !== from && { from: by }) } });
      await reload();
      if (said.sent) (setSent({ to, at: Date.now() }), setCode(""), check.clear());
      else (setSent(undefined), setWhy(said.why));
      return said.sent;
    },
    // One that did not go out stands on the page, with what to do.
    (sent) => (!sent ? undefined : by === from ? "The test mail is sent." : `Mail now comes from ${by}. The test mail is sent.`),
  );
  const leave = () => (setSent(undefined), setMoves(moves + 1));
  const on = useAct(async () => onward?.(), null); // The first setup says it.
  const check = useAct(async () => {
    try {
      await api("/api/ops/mail/confirm", { method: "POST", body: { to: sent!.to, code: code.trim() } });
    } catch (problem) {
      // The server gives one answer for a wrong code and for an old one. This page knows when it asked for it.
      if (isProblem(problem) && problem.code === "wrong_code" && sent!.at && Date.now() - sent!.at > CODE_LASTS) throw { ...problem, message: "This code is too old. Each one works for 10 minutes, so send a new one." };
      throw problem;
    }
    await reload();
    setText(sent!.to);
    leave();
    if (onward) void on.act(); // Not a part of this try: the code is used up, and "Go on" can be pressed again.
  }, () => `Alerts go to ${sent!.to}.`);
  const back = useAct(async () => {
    await api("/api/ops/mail/alert-to", { method: "DELETE" });
    await reload();
    setText(owner);
    setMoves(moves + 1);
  }, "Alerts go to your sign-in address.");
  const none = tests_left <= 0;
  const left = none ? "You sent every test mail of today. You can send more after midnight UTC." : tests_left <= 3 ? `You can send ${tests_left === 1 ? "1 more test mail" : `${tests_left} more test mails`} today.` : null;
  const works = mail.state === "works";
  const goes = from && (works || !onward || moves > 0) && (
    <p key={moves} tabIndex={-1} ref={moves ? focusIt : undefined}>
      Mail comes from <b className="long">{from}</b>. Alerts go to <b className="long">{now}</b>
      {alert_to ? ". If a mail there fails, your sign-in address gets it." : ", the address you sign in with."}
    </p>
  );
  const own = alert_to && (
    <>
      <div><Button {...back.button} onClick={back.act}>Use my sign-in address</Button></div>
      {back.problem && <Wrong>{back.problem.message}</Wrong>}
    </>
  );

  if (sent)
    return (
      <CodeStep
        code={code}
        onCode={(typed) => (setCode(typed), check.clear())}
        digits
        check={check}
        yes={onward ? "Confirm and go on" : "Send alerts here"}
        back="Another address"
        onBack={() => (leave(), check.clear(), send.clear())}
        more={<Button kind="plain" {...send.button} disabled={none} onClick={() => send.act(sent.to)}>Send a new code</Button>}
        last={skip}
      >
        <p role="status">{sent.at ? <>A mail with a code of 6 digits is on its way to <b className="long">{sent.to}</b>. The code works for 10 minutes. If you don't see the mail, look in your spam folder.</> : <>Type the newest code that <b className="long">{sent.to}</b> got. It works for 10 minutes.</>}</p>
        {send.problem ? <Wrong>{send.problem.message}</Wrong> : left && <p className="quiet small">{left}</p>}
      </CodeStep>
    );
  const ready = isAddress(to) && isAddress(by) && !none;
  return (
    <>
      {goes}
      {why ? <Why now title="The test mail didn't go out." why={why}>{from && from !== by && <p>Until a test mail goes out from the new address, mail still comes from <b className="long">{from}</b>.</p>}</Why> : mail.state === "fails" && <Why title="Email from this copy fails." why={mail} />}
      {alert_to_fails && !why && mail.state !== "fails" && <Why title="The last alert didn't go to this address. Your sign-in address got it." why={alert_to_fails} />}
      {!why && mail.state === "fails" && mail.since && <p className="quiet small">The first mail that failed was <When time={mail.since} />.</p>}
      {mail.codes && <p><State is="warn">Codes to other people</State> <span className="small">{mail.codes}</span></p>}
      <form className="stack" onSubmit={(e) => (e.preventDefault(), ready && void send.act(to))}>
        <Field label="Send from" hint="Any address on a domain that you have at Cloudflare. It needs no mailbox." type="email" value={sender} onChange={(typed) => (setSender(typed), setWhy(null), send.clear())} placeholder="scores@example.com" autoComplete="off" spellCheck={false} maxLength={254} wrong={wrongAddress(sender)} />
        <Field label="Send alerts to" hint="Your own inbox. Type the code from its test mail to confirm it." type="email" value={text} onChange={(typed) => (setText(typed), setWhy(null), send.clear())} autoComplete="email" spellCheck={false} maxLength={254} wrong={wrongAddress(text)} />
        {!from && <p className="quiet small">Without a domain at Cloudflare, your copy can't send email. Everything that goes wrong still shows here on the desk.</p>}
        <div className="row">
          {onward && works && <Button kind="main" {...on.button} onClick={on.act}>Go on</Button>}
          <Button type="submit" kind={onward && !works ? "main" : undefined} icon="envelope-simple" busy={send.busy} failed={!!send.problem || !!why} disabled={!ready}>{by === from ? "Send a test mail" : "Save and send a test mail"}</Button>
          {from && tests_left < 10 && <Button kind="plain" disabled={!isAddress(to)} onClick={() => (setSent({ to }), setSender(from), setCode(""), setWhy(null))}>I have a code</Button>}
          {!works && skip}
        </div>
        {send.problem ? <Wrong>{send.problem.message}</Wrong> : left && <p className="quiet small">{left}</p>}
        {on.problem && <Wrong>{on.problem.message}</Wrong>}
      </form>
      {own}
      {!onward && from && <PlayersFrom key={it.players_from} it={it} to={now} reload={reload} moved={() => setMoves((n) => n + 1)} />}
    </>
  );
}

/** Another sender for the codes that players get. It counts once a mail went out from it, so it needs no code. `moved`: what was pressed is gone. */
function PlayersFrom({ it: { from, players_from, tests_left }, to, reload, moved }: { it: OpsMail; to: string; reload: () => Promise<void>; moved: () => void }) {
  const [text, setText] = useState(players_from ?? "");
  const [why, setWhy] = useState<MailWhy | null>(null);
  const by = text.trim().toLowerCase();
  useUnsaved(by !== (players_from ?? ""));
  const save = useAct(
    async () => {
      setWhy(null);
      const said = await api<TestMail>("/api/ops/mail/test", { method: "POST", body: { to, players_from: by } });
      setWhy(said.why);
      await reload();
      if (said.sent) moved();
      return said.sent;
    },
    (sent) => (sent ? `Players get their codes from ${by}. A test mail is on its way to ${to}.` : undefined),
  );
  const share = useAct(async () => {
    await api("/api/ops/mail/players-from", { method: "DELETE" });
    await reload();
    moved();
  }, "Players get their codes from the same address as all other mail.");
  const ready = isAddress(by) && by !== from && by !== players_from && tests_left > 0;
  return (
    <details open={!!players_from || undefined}>
      <summary>Codes to players from another address</summary>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), ready && void save.act())}>
        <p className="quiet">If your games let players sign in with a code by email, those codes come from <b className="long">{players_from ?? from}</b>. With an address on another domain, a player who marks a code as spam doesn't harm your own mail.</p>
        {why && <Why now title="The test mail didn't go out, so nothing changed." why={why} />}
        <Field label="Send players' codes from" type="email" value={text} onChange={(typed) => (setText(typed), setWhy(null), save.clear())} placeholder="codes@example.com" autoComplete="off" spellCheck={false} maxLength={254} wrong={wrongAddress(text)} />
        <div className="row">
          <Button type="submit" icon="envelope-simple" busy={save.busy} failed={!!save.problem || !!why} disabled={!ready}>Save and send a test mail</Button>
          {players_from && <Button kind="plain" {...share.button} onClick={share.act}>Use the usual sender</Button>}
        </div>
        {(save.problem ?? share.problem) && <Wrong>{(save.problem ?? share.problem)!.message}</Wrong>}
      </form>
    </details>
  );
}
