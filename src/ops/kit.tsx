import { type ReactNode, createContext, useContext, useState } from "react";
import { Link } from "react-router";
import type { AuditLine, OpsApp } from "../../worker/contract";
import { api, useAct } from "../api";
import { Words } from "../app";
import { wordsOf } from "../changes";
import { SIGN, type Thing } from "../signs";
import { tellProblem } from "../tell";
import { Ask, Button, Copy, Id, State, When, count } from "../ui";
import { studioState } from "./normal";

/* What several pages of the desk use. */

const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Money on the desk is always an estimate, and says so. */
export const about = (cost: number) => (!cost ? "$0" : cost < 0.01 ? "under $0.01" : `about ${DOLLARS.format(cost)}`);

export const bytes = (n: number) => {
  const step = n < 1e3 ? 0 : n < 1e6 ? 1 : n < 1e9 ? 2 : 3;
  return `${(n / 1000 ** step).toLocaleString("en", { maximumFractionDigits: step ? 1 : 0 })} ${["bytes", "kB", "MB", "GB"][step]}`;
};

/** A table that may be wider than a tablet scrolls in its own box, also with the keyboard. */
export const Scroll = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="scroll" role="region" aria-label={label} tabIndex={0}>
    {children}
  </div>
);

export const Status = ({ is }: { is: OpsApp["status"] }) =>
  is === "live" ? <State is="good">live</State> : is === "suspended" ? <State is="bad">suspended</State> : <State is="wait">{is === "restoring" ? "loading a backup" : "being deleted"}</State>;

export function StudioStatus({ of }: { of: Parameters<typeof studioState>[0] }) {
  const [is, text] = studioState(of);
  return <State is={is}>{text}</State>;
}
/** The id of a studio, which opens its page. */
export const StudioId = ({ children }: { children: string }) => (
  <span className="id">
    <Link to={`/ops/studios/${encodeURIComponent(children)}`}><code title={children}>{children}</code></Link>
    <Copy text={children} what="id" />
  </span>
);

/** One table of apps, for a person and for a studio. */
export const AppTable = ({ label, apps }: { label: string; apps: OpsApp[] }) => (
  <Scroll label={label}>
    <table className="table">
      <thead>
        <tr>
          <th scope="col">App</th>
          <th scope="col">State</th>
          <th scope="col" className="n">Events today</th>
          <th scope="col" className="n">Players this month</th>
          <th scope="col" className="n">Cost today</th>
        </tr>
      </thead>
      <tbody>
        {apps.map((app) => (
          <tr key={app.id}>
            <td data-name="App"><Link className="whole long" to={`/ops/apps/${encodeURIComponent(app.id)}`}>{app.name}</Link></td>
            <td data-name="State"><Status is={app.status} /></td>
            {num("Events today", app.events)}
            {num("Players this month", app.month_players)}
            <td className="n" data-name="Cost today">{about(app.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </Scroll>
);

type Said = string | ((answer: unknown) => string | undefined) | null;
type Send = [path: string, body: object, said: Said, then?: (answer: unknown) => void, method?: "POST" | "PATCH" | "PUT" | "DELETE"];
/** One change that needs no question. `said` is the message once it went well. `null`: `then` says it, with an Undo. */
export function useSend() {
  return useAct<Send, unknown>(
    async (path, body, _said, then, method = "POST") => {
      const answer = await api<unknown>(path, { method, body });
      then?.(answer);
      return answer;
    },
    (answer, _path, _body, said) => (typeof said === "function" ? said(answer) : (said ?? undefined)),
  );
}

const NIGHTLY = "every night at 03:15 UTC";
/** What each job is called, when it runs (worker/jobs.ts) and what it does. Its name in the code stands beside it. */
export const JOBS: Record<string, [name: string, when: string, does: string]> = {
  clean: ["Daily clean-up", NIGHTLY, "Deletes old records and unused pictures that reached their end date."],
  logins: ["Unused logins", NIGHTLY, "Warns people about logins nobody uses, and deletes them 30 days later."],
  finish_deletions: ["Finishing deletions", NIGHTLY, "Finishes deletions that stopped halfway."],
  studios: ["Studios without an owner", NIGHTLY, "Warns the admins of a studio without an owner, and deletes it when its time is over."],
  steam_deleted: ["Accounts deleted on Steam", NIGHTLY, "Asks Steam which accounts are gone, and deletes players who signed in only with Steam."],
  backup: ["Backups", "every night from 03:30 UTC", "Saves the main database and each app that changed."],
  watch: ["Warnings", "every hour", "Checks for limits that are close, late jobs and old backups, and alerts you."],
  restores: ["Restores that stopped half way", "every hour", "Continues restores that stopped halfway."],
  goodbyes: ["Removals from Steam", "every hour", "Finishes deleting apps once their scores are off Steam."],
  voided: ["Refunds from Google", "every hour", "Asks Google which purchases were refunded, once a day for each app."],
};
export const jobName = (job: string) => JOBS[job]?.[0] ?? job;

/** Reads the number of open errors on the menu again (src/ops.tsx). */
export const CountAgain = createContext<() => void>(() => {});

/** `is`: the owner is the only person with a login here, so a page leaves out what needs other people. `look` reads it again, after a person was added or deleted, or the public game list was switched (src/ops.tsx). */
export const Alone = createContext<{ is: boolean; look: () => void }>({ is: false, look: () => {} });

/** The two things that a line of the desk can fix, for the overview and the page of errors and jobs. Each button has its own, so only the pressed one shows that it runs. */
export function useFix(read: () => void) {
  const send = useSend();
  const again = useContext(CountAgain);
  const reload = () => (read(), again());
  const ran = (answer: unknown) => (answer as { ok: boolean }).ok;
  return {
    button: send.button,
    solve: (cause: string) => send.act(`/api/ops/errors/${encodeURIComponent(cause)}/solve`, {}, "Marked as solved. It opens again if it happens again.", reload),
    run: (job: string) =>
      send.act(
        `/api/ops/jobs/${encodeURIComponent(job)}/run`,
        {},
        (answer) => (ran(answer) ? `The job “${jobName(job)}” ran.` : undefined),
        (answer) => (ran(answer) || tellProblem({ message: `The job “${jobName(job)}” failed. Its last run says why.` }), reload()),
      ),
  };
}

/** A button, and the question before what it does. It stays open with the reason when the server refuses. `says`: the message once it is done, or `null` when `run` offers an Undo. `calm`: nothing goes away. `disabled`: a field in the question is not right yet. `of`: which one, for a screen reader, where a list has the same button on each line. */
export function Risk({ label, of, sign, title, yes, typed, calm, disabled, says, run, children }: { label: string; of?: string; sign?: Thing; title: string; yes: string; typed?: string; calm?: boolean; disabled?: boolean; says: string | (() => string | undefined) | null; run: () => Promise<unknown>; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const act = useAct(async () => {
    await run();
    setOpen(false);
  }, says);
  return (
    <>
      <Button kind={calm ? undefined : "danger"} icon={sign && SIGN[sign]} aria-label={of && `${label}: ${of}`} onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <Ask sign={sign} title={title} yes={yes} typed={typed} calm={calm} disabled={disabled} busy={act.busy} problem={act.problem} onYes={() => act.act()} onNo={() => (setOpen(false), act.clear())}>
          {children}
        </Ask>
      )}
    </>
  );
}

/** What the owner and ScoreRoost did, in words. What developers, agents and keys did has its words in src/changes.tsx. */
const DID: Record<string, string> = {
  "person.add": "Added a person.",
  "person.freeze": "Froze or unfroze a person.",
  "person.sign_out": "Signed a person out everywhere.",
  "person.delete": "Deleted a person.",
  "person.left": "Deleted their own account.",
  "person.unused": "Deleted a login that nobody used.",
  "person.quiet": "Deleted a login that nobody used.",
  "workspace.offer": "Offered a studio to a new owner, or took the offer back.",
  "workspace.owner": "Gave a studio an owner.",
  "workspace.delete": "Deleted a studio.",
  "workspace.player_mail": "Changed whether a studio sends codes to players.",
  "workspace.limits": "Changed the exceptions or limits of a studio.",
  "workspace.freeze": "Stopped or opened a studio.",
  "studio.warn": "Warned a studio by mail.",
  "studio.wait": "Could not warn a studio, so it waits.",
  "session.start": "Signed in.",
  "app.status": "Suspended or resumed an app.",
  "app.restore": "Restored an app from a backup.",
  "app.minute": "Restored an app to a chosen minute.",
  "key.revoke": "Revoked a key.",
  "picture.take_down": "Took a picture down.",
  "error.solve": "Marked an error as solved.",
  "error.mute": "Muted or unmuted an error.",
  "job.run": "Ran a job by hand.",
  "mail.test": "Sent a test mail.",
  "license.save": "Saved a license.",
  "license.remove": "Removed the license.",
  "service.last_day": "Changed the last day of the service.",
  "directory.yes": "Said yes to a game for the public game list.",
  "directory.no": "Said no to a game for the public game list.",
  "directory.down": "Took a game off the public game list.",
  "setting.limits": "Changed the spending limits of the copy.",
  "setting.alert_rules": "Changed which alerts come by mail.",
  "setting.alert_to": "Changed where alerts go.",
  "setting.player_mail_from": "Changed the sender of codes to players.",
  "setting.upload_wording": "Changed the wording of the picture check.",
};
const didWhat = ({ what }: AuditLine) => {
  const [code = "", ...rest] = what.split(" ");
  if (DID[code]) return DID[code];
  if (code.startsWith("setting.")) return "Changed a setting.";
  // The desk has ids only, and an id says nothing in a sentence.
  const on = code.startsWith("member.") ? "a person" : code.startsWith("agent.") || !rest.length ? null : rest.join(" ");
  return wordsOf({ what: code, on });
};

/** A save of many things at once is one line that opens, or one line of the audit fills the page. */
function Did({ line }: { line: AuditLine }) {
  const code = <code className="long">{line.what}{line.detail && `: ${line.detail}`}</code>;
  const words = <span className="long"><Words>{didWhat(line)}</Words></span>;
  if (line.what.split(" ").length <= 6) return <div>{words}{code}</div>;
  return (
    <details>
      <summary>Changed many things at once.</summary>
      <div>{words}{code}</div>
    </details>
  );
}

const WHO: Record<AuditLine["by"], string> = { owner: "You", scoreroost: "ScoreRoost", developer: "A person", agent: "An agent", key: "A key" };
/** The owner of the copy also works in studios, under the same login. */
const whoDid = ({ by, you }: AuditLine) => (you && by === "developer" ? "You, in a studio" : you && by === "agent" ? "Your agent" : WHO[by]);

export function AuditTable({ lines }: { lines: AuditLine[] }) {
  return (
    <Scroll label="Changes">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">By</th>
            <th scope="col">What</th>
            <th scope="col">On</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => (
            <tr key={i}>
              <td data-name="When"><When time={line.time} /></td>
              <td data-name="By">
                {line.who && line.by !== "owner" && line.by !== "key" && line.by !== "scoreroost" ? <Link to={`/ops/developers/${encodeURIComponent(line.who)}`}>{whoDid(line)}</Link> : whoDid(line)}
              </td>
              <td data-name="What" className="desk-did"><Did line={line} /></td>
              <td data-name="On">
                {!line.target ? (
                  <span className="quiet">the whole copy</span>
                ) : line.name === null ? (
                  <Id>{line.target}</Id>
                ) : (
                  <div>
                    <Link className="long" to={`/ops/${line.studio ? "studios" : "apps"}/${encodeURIComponent(line.target)}`}>{line.name}</Link>
                    <p className="quiet small"><Id>{line.target}</Id></p>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

export const num = (name: string, value: number) => (
  <td className="n" data-name={name}>{count(value)}</td>
);

/** The desk reads copies, so that it never wakes an app. */
export const Behind = () => <p className="quiet small">Each app copies its counts here once an hour, so they can be an hour behind.</p>;
