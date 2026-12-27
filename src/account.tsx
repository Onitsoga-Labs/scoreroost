import { useState } from "react";
import { Link } from "react-router";
import type { Account, CodeSent, Door, MyAgents } from "../worker/contract";
import { AgentTable, StopAgent } from "./agents";
import { api, useAct, useData } from "./api";
import { WaysTo } from "./gate";
import { Leave } from "./people";
import { CodeStep } from "./shared";
import { useApps } from "./shell";
import { afterAccount, atStudio } from "./studios";
import { Ask, Button, Field, Go, Icon, Loaded, Logo, Page, Part, Sign, SignInAgain, Signed, State, Trouble, When, Wrong, count, useTell, useWayTo } from "./ui";

export function AccountPage() {
  const account = useData<Account>("/api/account");
  const by = useData<Door>("/api/door").data?.run_by;
  const apps = useApps();
  const tell = useTell();
  const [asked, setAsked] = useState(false);
  const others = useAct(async () => {
    const { ended } = await api<{ ended: number }>("/api/account/sign-out-others", { method: "POST", body: {} });
    tell(ended === 1 ? "1 other sign-in ended." : `${ended} other sign-ins ended.`);
    account.reload();
  });
  const remove = useAct(async (email: string) => {
    await api("/api/account", { method: "DELETE", body: { email } });
    location.assign("/signin?out");
  });
  // The logos are in the other list, which stays empty for somebody whom we stopped.
  const faced = ({ id, name }: { id: string; name: string }) => ({ id, name, logo: apps.data?.workspaces.find((one) => one.id === id)?.logo ?? null });
  return (
    <Page title="Account">
      <Loaded from={account} height="24rem">
        {({ email, created, studios, agents, sessions, sign_ins, may_change_email, fresh }) => (
          <>
            <dl className="asks">
              <div><dt><Sign of="email" />Email address</dt><dd className="mono">{email}</dd></div>
              <div><dt><Sign of="dates" />Member since</dt><dd><When time={created} /></dd></div>
              {by && <div><dt><Sign of="desk" />Who runs this copy</dt><dd>{by.name} <span className="quiet small"><WaysTo {...by} /></span></dd></div>}
            </dl>
            {may_change_email && <NewEmail now={email} fresh={fresh} onChanged={account.reload} />}
            {studios.length > 0 && (
              <Part sign="studio" title={studios.length === 1 ? "Your studio" : "Your studios"}>
                <ul className="holds">
                  {studios.map((studio) => (
                    <li key={studio.id}>
                      <Logo of={faced(studio)} size={40} />
                      <div className="stack tight">
                        <h3><Link className="whole" to={atStudio(studio.id)}>{studio.name}</Link></h3>
                        <p className="quiet small"><Signed of={studio.role}>Your role: {studio.role}</Signed></p>
                      </div>
                      {studio.role !== "owner" && <Leave id={studio.id} name={studio.name} onLeft={() => (apps.reload(), account.reload())} />}
                    </li>
                  ))}
                </ul>
              </Part>
            )}
            {agents > 0 && <YourAgents onStopped={account.reload} />}
            <Part sign="browser" title={sessions.length === 1 ? "Signed in only here" : `Signed in here and in ${sessions.length === 2 ? "1 other browser" : `${count(sessions.length - 1)} other browsers`}`} side={sessions.length > 1 && <Button icon="sign-out" {...others.button} onClick={others.act}>End all others</Button>}>
              {others.problem && <Trouble problem={others.problem} />}
              <details>
                <summary>{sessions.length === 1 ? "Since when, and until when" : "When each one began and ends"}</summary>
                <div className="stack">
                  <p className="quiet">We store no device and no place. If you do not know one of them, end the others.</p>
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Signed in</th>
                        <th scope="col">Ends</th>
                        <th scope="col">Which</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessions.map((session) => (
                        <tr key={session.created}>
                          <td data-name="Signed in"><When time={session.created} /></td>
                          <td data-name="Ends"><When time={session.ends} /></td>
                          <td data-name="Which">{session.here ? <State is="good">this browser</State> : <State is="none">another</State>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
              {sign_ins.length > 0 && (
                <details>
                  <summary>The last {sign_ins.length === 1 ? "sign-in" : `${sign_ins.length} sign-ins`}</summary>
                  <p className="quiet">Every time somebody signed in to this account, also where it ended since. If you do not know one, end the others{may_change_email ? " and check who can read your email" : ""}.</p>
                  <ul className="dots">{sign_ins.map((time) => <li key={time}><When time={time} /> <span className="quiet mono small">{new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC</span></li>)}</ul>
                </details>
              )}
            </Part>
            <Part sign="export" title="Your data">
              <p className="quiet">A file with all that we keep about you: the account, your studios, your agents and what you changed. The players of an app are in the export of that app.</p>
              <div>
                <a className="button" href="/api/account/copy" download>
                  <Icon name="download-simple" />
                  Download a copy
                </a>
              </div>
            </Part>
            <Part sign="delete" title="Delete your account">
              <p className="quiet">It goes at once.{agents > 0 && (agents === 1 ? " Your agent stops." : ` Your ${count(agents)} agents stop.`)} Nightly backups and Cloudflare's history of the database can hold older data for up to 30 days more. It can be longer while a backup or a restore is failing, or while the storage is full.</p>
              <p className="quiet">In studios of other people, the list of changes keeps a random id of your account for up to a year. It has no address. The list of the person who runs this copy can keep that id for up to a year too. A note with only the id stays for 60 days, so that a repaired database deletes the account again. If this account was stopped, a code made from your address stays for a year, so that nobody opens a new account with it.</p>
              {studios.length > 0 && (
                <ul className="holds">
                  {studios.map((studio) => (
                    <li key={studio.id}>
                      <Logo of={faced(studio)} size={40} />
                      <div className="stack tight">
                        <h3 className="long">{studio.name}</h3>
                        <p className="small">{afterAccount(studio)}</p>
                      </div>
                      {studio.then?.stays && <Go to={`${atStudio(studio.id)}/settings#owner`}>Hand it over first</Go>}
                    </li>
                  ))}
                </ul>
              )}
              {fresh ? (
                <div><Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Delete my account</Button></div>
              ) : (
                <SignInAgain />
              )}
            </Part>
            {asked && (
              <Ask sign="delete" title="Delete your account?" typed={email} yes="Delete everything" busy={remove.busy} problem={remove.problem} onYes={() => remove.act(email)} onNo={() => (setAsked(false), remove.clear())}>
                {studios.some(({ then }) => then) && (
                  <ul className="dots">
                    {studios.filter(({ then }) => then).map((studio) => <li key={studio.id}><b className="long">{studio.name}</b>: {afterAccount(studio)}</li>)}
                  </ul>
                )}
                {studios.some(({ then }) => then && !then.stays) && <p>Scores that went to Steam stay there. If you want them removed, disconnect the app from Steam first.</p>}
                <p>{agents > 0 && "Your agents stop. "}You cannot undo it.</p>
              </Ask>
            )}
          </>
        )}
      </Loaded>
    </Page>
  );
}

/** Another address for the account: a code goes there, and the old address hears of the change. */
function NewEmail({ now, fresh, onChanged }: { now: string; fresh: boolean; onChanged: () => Promise<void> }) {
  const tell = useTell();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string>(); // Where the code went.
  const [code, setCode] = useState("");
  const to = email.trim().toLowerCase();
  const fits = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) && to !== now;
  const send = useAct(async () => {
    const { throwaway } = await api<CodeSent>("/api/account/email", { method: "POST", body: { email: to } });
    if (throwaway) throw { code: "throwaway", message: "We do not send to addresses that end after some minutes. Use another one." };
    setSent(to);
    setCode("");
  });
  const check = useAct(async () => {
    await api("/api/account/email/check", { method: "POST", body: { email: sent, code: code.trim() } });
    await onChanged();
    setSent(undefined);
    setEmail("");
    tell("Your new address is saved. Every other sign-in ended.");
  });
  const again = send.problem?.code === "sign_in_again";
  return (
    <details className="new-email">
      <summary>Change your email address</summary>
      {!fresh || again ? (
        <div className="stack"><SignInAgain /></div>
      ) : sent ? (
        <CodeStep code={code} onCode={(typed) => (setCode(typed), check.clear())} check={check} yes="Use this address" back="Another address" onBack={() => (setSent(undefined), check.clear())}>
          <p role="status">If <b className="long">{sent}</b> can be used, a code is on its way there. It works for 10 minutes.</p>
        </CodeStep>
      ) : (
        <form className="ask" onSubmit={(e) => (e.preventDefault(), fits && send.act())}>
          <Field label="New email address" hint="We send a code there. Your old address gets a mail about the change." type="email" value={email} onChange={(typed) => (setEmail(typed), send.clear())} autoComplete="email" spellCheck={false} maxLength={254} />
          <Button type="submit" {...send.button} disabled={!fits}>Send the code</Button>
          {send.problem && <Wrong>{send.problem.message}</Wrong>}
        </form>
      )}
    </details>
  );
}

/** Every agent that this person let in, also one that reaches no studio any more. */
function YourAgents({ onStopped }: { onStopped: () => unknown }) {
  const mine = useData<MyAgents>("/api/agents");
  const tell = useTell();
  const [asked, setAsked] = useState<MyAgents["agents"][number] | "all">();
  useWayTo("agents");
  const stop = useAct(async (which: MyAgents["agents"][number] | "all") => {
    await api(which === "all" ? "/api/agents" : `/api/agents/${encodeURIComponent(which.client)}`, { method: "DELETE" });
    await mine.reload();
    setAsked(undefined);
    tell(which === "all" ? "All your agents are stopped." : "The agent is stopped.");
    onStopped();
  });
  return (
    <Part sign="agent" title="Your agents" id="agents" side={(mine.data?.agents.length ?? 0) > 1 && <Button kind="danger" icon="prohibit" onClick={() => setAsked("all")}>Stop all</Button>}>
      <Loaded from={mine} height="8rem">
        {({ agents }) => <AgentTable agents={agents} third="Studio" says={({ studio }) => (studio === null ? <State is="warn">reaches no studio</State> : <span className="long">{studio}</span>)} onStop={setAsked} />}
      </Loaded>
      {asked && <StopAgent agent={asked === "all" ? undefined : asked} all={asked === "all"} busy={stop.busy} problem={stop.problem} onYes={() => stop.act(asked)} onNo={() => (setAsked(undefined), stop.clear())} />}
    </Part>
  );
}
