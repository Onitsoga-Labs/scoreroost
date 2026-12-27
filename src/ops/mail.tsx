import { type ReactNode, createContext, useContext, useState } from "react";
import type { MailNow, MailWhy, OpsMail, TestMail } from "../../worker/contract";
import { Words } from "../app";
import { type Problem, api, isProblem, useAct } from "../api";
import { CodeStep } from "../shared";
import { Button, Field, Icon, State, When, Wrong, focusIt, useTell } from "../ui";

/* Whether email works, and who gets the alerts of the copy. The settings and the first setup show the same form. */

type Read = { data?: OpsMail; problem?: Problem; reload: () => Promise<void> };
/** One read for the whole desk (src/ops.tsx): the line over each page, the first setup and the settings. */
export const MailContext = createContext<Read>({ reload: async () => {} });
export const useMail = () => useContext(MailContext);

const SAID: Record<MailNow["state"], ["good" | "warn" | "bad", string]> = { works: ["good", "works"], not_tested: ["warn", "not tested yet"], no_sender: ["warn", "no sender yet"], fails: ["bad", "fails"] };
export const MailState = ({ of }: { of: MailNow["state"] }) => <State is={SAID[of][0]}>{SAID[of][1]}</State>;

const CODE_LASTS = 10 * 60_000;
const isAddress = (text: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text);

/** What stopped a mail, and the page of Cloudflare where it is put right. `now`: it is the answer to a press. */
const Why = ({ title, now, why: { says, next, link } }: { title: string; now?: boolean; why: MailWhy | MailNow }) => (
  <div className="note bad" role={now ? "alert" : undefined}>
    <Icon name="warning-circle" />
    <div className="stack tight">
      <p><b>{title}</b> {says}</p>
      {next && <p><Words>{next}</Words></p>}
      {link && <div><a className="button" href={link.url} target="_blank" rel="noreferrer">Open {link.name}<span className="sr"> at Cloudflare, in a new tab</span></a></div>}
    </div>
  </div>
);

/**
 * Who gets the alerts, and the test mail that proves it. An address counts only after its code.
 * `onward`: in the first setup, where one press leads on. `skip` stands beside that press.
 */
export function AlertMail({ it, reload, onward, skip }: { it: OpsMail; reload: () => Promise<void>; onward?: () => Promise<unknown>; skip?: ReactNode }) {
  const { mail, owner, alert_to, alert_to_fails, tests_left } = it;
  const now = alert_to ?? owner;
  const tell = useTell();
  const [text, setText] = useState(now);
  const [sent, setSent] = useState<{ to: string; at?: number }>(); // Without `at` the person has a code from before, and we do not know its age.
  const [code, setCode] = useState("");
  const [why, setWhy] = useState<MailWhy | null>(null);
  const [moves, setMoves] = useState(0); // What was pressed is gone then, so the keyboard goes to the line that says where the alerts go.
  const to = text.trim().toLowerCase();
  const send = useAct(async (to: string) => {
    setWhy(null);
    const said = await api<TestMail>("/api/ops/mail/test", { method: "POST", body: { to } });
    await reload();
    if (said.sent) (setSent({ to, at: Date.now() }), setCode(""), check.clear());
    else (setSent(undefined), setWhy(said.why));
  });
  const leave = () => (setSent(undefined), setMoves(moves + 1));
  const on = useAct(async () => onward?.());
  const check = useAct(async () => {
    try {
      await api("/api/ops/mail/confirm", { method: "POST", body: { to: sent!.to, code: code.trim() } });
    } catch (problem) {
      // The server gives one answer for a wrong code and for an old one. This page knows when it asked for it.
      if (isProblem(problem) && problem.code === "wrong_code" && sent!.at && Date.now() - sent!.at > CODE_LASTS) throw { ...problem, message: "This code is too old. Each one works for 10 minutes, so send a new one." };
      throw problem;
    }
    tell(`Alerts go to ${sent!.to}.`);
    await reload();
    setText(sent!.to);
    leave();
    if (onward) void on.act(); // Not a part of this try: the code is used up, and "Go on" can be pressed again.
  });
  const back = useAct(async () => {
    await api("/api/ops/mail/alert-to", { method: "DELETE" });
    await reload();
    setText(owner);
    setMoves(moves + 1);
    tell("Alerts go to your sign-in address.");
  });
  const none = tests_left <= 0;
  const left = none ? "You sent every test mail of today. You can send more after midnight UTC." : tests_left <= 3 ? `You can send ${tests_left === 1 ? "1 more test mail" : `${tests_left} more test mails`} today.` : null;
  const goes = (
    <p key={moves} tabIndex={-1} ref={moves ? focusIt : undefined}>
      Alerts go to <b className="long">{now}</b>
      {alert_to ? ". If a mail there fails, your sign-in address gets it." : ", the address you sign in with."}
    </p>
  );
  const own = alert_to && (
    <>
      <div><Button {...back.button} onClick={back.act}>Use my sign-in address</Button></div>
      {back.problem && <Wrong>{back.problem.message}</Wrong>}
    </>
  );

  if (mail.state === "no_sender")
    return (
      <>
        <div className="stack tight">
          <p><b>{mail.says}</b></p>
          <p className="quiet"><Words>{mail.next!}</Words></p>
        </div>
        {own && goes}
        {own}
        <div className="row">
          <a className={`button ${onward ? "main" : ""}`} href={mail.link!.url} target="_blank" rel="noreferrer">Open {mail.link!.name}<span className="sr"> at Cloudflare, in a new tab</span></a>
          <a href="/docs/your-own-copy#email">How to set up email</a>
          {skip}
        </div>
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
  const works = mail.state === "works";
  return (
    <>
      {goes}
      {why ? <Why now title="The test mail didn't go out." why={why} /> : mail.state === "fails" && <Why title="Email from this copy fails." why={mail} />}
      {alert_to_fails && !why && mail.state !== "fails" && <Why title="The last alert didn't go to this address. Your sign-in address got it." why={alert_to_fails} />}
      {mail.state === "fails" && mail.since && <p className="quiet small">The first mail that failed was <When time={mail.since} />.</p>}
      {mail.codes && <p><State is="warn">Codes to other people</State> <span className="small">{mail.codes}</span></p>}
      <form className="stack" onSubmit={(e) => (e.preventDefault(), isAddress(to) && !none && void send.act(to))}>
        <Field label="Address for alerts" hint="A new address counts once you type the code from its test mail." type="email" value={text} onChange={(typed) => (setText(typed), setWhy(null), send.clear())} autoComplete="email" spellCheck={false} maxLength={254} wrong={text.trim() && !isAddress(to) ? "Write one whole email address." : undefined} />
        <div className="row">
          {onward && works && <Button kind="main" {...on.button} onClick={on.act}>Go on</Button>}
          <Button type="submit" kind={onward && !works ? "main" : undefined} icon="envelope-simple" busy={send.busy} failed={!!send.problem || !!why} disabled={!isAddress(to) || none}>Send a test mail</Button>
          {tests_left < 10 && <Button kind="plain" disabled={!isAddress(to)} onClick={() => (setSent({ to }), setCode(""), setWhy(null))}>I have a code</Button>}
          {!works && skip}
        </div>
        {send.problem ? <Wrong>{send.problem.message}</Wrong> : left && <p className="quiet small">{left}</p>}
        {on.problem && <Wrong>{on.problem.message}</Wrong>}
      </form>
      {own}
    </>
  );
}
