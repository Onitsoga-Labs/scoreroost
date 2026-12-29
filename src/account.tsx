import { useState } from "react";
import { Link } from "react-router";
import type { Account, CodeSent, Door, MyAgents } from "../worker/contract";
import { AgentTable, StopAgent } from "./agents";
import { api, useAct, useData } from "./api";
import { WaysTo } from "./gate";
import { Leave } from "./people";
import { CodeStep } from "./shared";
import { useApps } from "./shell";
import { SIGN } from "./signs";
import { afterAccount, atStudio } from "./studios";
import { Ask, Button, Field, Fold, Go, Icon, Loaded, Logo, Page, Part, Sign, SignInAgain, Signed, State, Trouble, When, Wrong, count, useWayTo } from "./ui";
import { forgetChanges } from "./unsaved";

export function AccountPage() {
  const account = useData<Account>("/api/account");
  const by = useData<Door>("/api/door").data?.run_by;
  const apps = useApps();
  const [asked, setAsked] = useState(false);
  const others = useAct(async () => {
    const { ended } = await api<{ ended: number }>("/api/account/sign-out-others", { method: "POST", body: {} });
    account.reload();
    return ended;
  }, (ended) => (ended === 1 ? "1 other sign-in ended." : `${ended} other sign-ins ended.`));
  const remove = useAct(async (email: string) => {
    await api("/api/account", { method: "DELETE", body: { email } });
    forgetChanges();
    location.assign("/signin?out");
  }, "Your account is deleted.");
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
              {by && <div><dt><Sign of="desk" />Run by</dt><dd>{by.name} <span className="quiet small"><WaysTo {...by} /></span></dd></div>}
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
              <Fold title={sessions.length === 1 ? "Since when, and until when" : "When each one began and ends"}>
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
              </Fold>
              {sign_ins.length > 0 && (
                <Fold title={sign_ins.length === 1 ? "The last sign-in" : `The last ${sign_ins.length} sign-ins`}>
                  <p className="quiet">Every time somebody signed in to this account, also where it ended since. If you do not know one, end the others{may_change_email ? " and check who can read your email" : ""}.</p>
                  <ul className="dots">{sign_ins.map((time) => <li key={time}><When time={time} /> <span className="quiet mono small">{new Date(time).toISOString().slice(0, 16).replace("T", " ")} UTC</span></li>)}</ul>
                </Fold>
              )}
            </Part>
            <Part sign="export" title="Your data">
              <p className="quiet">One file with your account, studios, agents and changes. The players of an app are in that app's export.</p>
              <div>
                <a className="button" href="/api/account/copy" download>
                  <Icon name="download-simple" />
                  Download a copy
                </a>
              </div>
            </Part>
            <Part sign="delete" title="Delete your account">
              <p className="quiet">It goes at once.{agents > 0 && (agents === 1 ? " Your agent stops." : ` Your ${count(agents)} agents stop.`)} Backups can hold older data for a while.</p>
              <Fold title="What is kept after that, and for how long">
                <ul className="dots quiet">
                  <li>Nightly backups and Cloudflare's history of the database can hold older data for up to 30 days more. It can be longer while a backup or a restore is failing, or while the storage is full.</li>
                  <li>In studios of other people, the list of changes keeps a random id of your account for up to a year. It has no address.</li>
                  <li>The list of the person who runs this copy keeps that id for up to a year too.</li>
                  <li>A note with only the id stays for 60 days, so that a repaired database deletes the account again.</li>
                  <li>If this account was stopped, a code made from your address stays for a year, so that nobody opens a new account with it.</li>
                </ul>
              </Fold>
              {studios.length > 0 && (
                <ul className="holds">
                  {studios.map((studio) => (
                    <li key={studio.id}>
                      <Logo of={faced(studio)} size={40} />
                      <div className="stack tight">
                        <h3 className="long">{studio.name}</h3>
                        <p className="small">{afterAccount(studio)}</p>
                      </div>
                      {studio.then?.stays && <Go to={`${atStudio(studio.id)}/settings/owner`}>Hand it over first</Go>}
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
  }, null); // The page itself says where the code went, if it can go there.
  const check = useAct(async () => {
    await api("/api/account/email/check", { method: "POST", body: { email: sent, code: code.trim() } });
    await onChanged();
    setSent(undefined);
    setEmail("");
  }, "Your new address is saved. Every other sign-in ended.");
  const again = send.problem?.code === "sign_in_again";
  return (
    <Fold title="Change your email address" icon={SIGN.email}>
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
    </Fold>
  );
}

/** Every agent that this person let in, also one that reaches no studio any more. */
function YourAgents({ onStopped }: { onStopped: () => unknown }) {
  const mine = useData<MyAgents>("/api/agents");
  const [asked, setAsked] = useState<MyAgents["agents"][number] | "all">();
  useWayTo("agents");
  const stop = useAct(async (which: MyAgents["agents"][number] | "all") => {
    await api(which === "all" ? "/api/agents" : `/api/agents/${encodeURIComponent(which.client)}`, { method: "DELETE" });
    await mine.reload();
    setAsked(undefined);
    onStopped();
  }, (_, which) => (which === "all" ? "All your agents are stopped." : "The agent is stopped."));
  return (
    <Part sign="agent" title="Your agents" id="agents" side={(mine.data?.agents.length ?? 0) > 1 && <Button kind="danger" icon="prohibit" onClick={() => setAsked("all")}>Stop all</Button>}>
      <Loaded from={mine} height="8rem">
        {({ agents }) => <AgentTable agents={agents} third="Studio" says={({ studio }) => (studio === null ? <State is="warn">reaches no studio</State> : <span className="long">{studio}</span>)} onStop={setAsked} />}
      </Loaded>
      {asked && <StopAgent agent={asked === "all" ? undefined : asked} all={asked === "all"} busy={stop.busy} problem={stop.problem} onYes={() => stop.act(asked)} onNo={() => (setAsked(undefined), stop.clear())} />}
    </Part>
  );
}
