import { type ReactNode, createContext, useContext, useState } from "react";
import { Link } from "react-router";
import type { AuditLine, OpsApp } from "../../worker/contract";
import { api, type Problem, useAct } from "../api";
import { SIGN, type Thing } from "../signs";
import { Ask, Button, Copy, Id, State, When, count, useTell } from "../ui";
import { studioState } from "./normal";

/* What several pages of the desk use. */

const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
/** Money on the desk is always an estimate, and says so. */
export const about = (cost: number) => (cost > 0 && cost < 0.01 ? "under $0.01" : `about ${DOLLARS.format(cost)}`);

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
          <th scope="col" className="n">Cost</th>
        </tr>
      </thead>
      <tbody>
        {apps.map((app) => (
          <tr key={app.id}>
            <td data-name="App"><Link className="whole long" to={`/ops/apps/${encodeURIComponent(app.id)}`}>{app.name}</Link></td>
            <td data-name="State"><Status is={app.status} /></td>
            {num("Events today", app.events)}
            {num("Players this month", app.month_players)}
            <td className="n" data-name="Cost">{about(app.cost)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </Scroll>
);

/** One POST that needs no question. It says what happened, or why it did not. */
export function useSend() {
  const tell = useTell();
  return useAct(async (path: string, body: object, then: (answer: unknown) => void, method: "POST" | "PATCH" | "PUT" | "DELETE" = "POST") => {
    try {
      then(await api(path, { method, body }));
    } catch (problem) {
      tell((problem as Problem).message);
      throw problem; // So that the button says it did not happen.
    }
  });
}

/** Reads the number of open errors on the menu again (src/ops.tsx). */
export const CountAgain = createContext<() => void>(() => {});

/** `is`: the owner is the only person with a login here, so a page leaves out what needs other people. `look` reads it again, after a person was added or deleted, or the public game list was switched (src/ops.tsx). */
export const Alone = createContext<{ is: boolean; look: () => void }>({ is: false, look: () => {} });

/** The two things that a line of the desk can fix, for the overview and the page of errors and jobs. Each button has its own, so only the pressed one shows that it runs. */
export function useFix(read: () => void) {
  const tell = useTell();
  const send = useSend();
  const again = useContext(CountAgain);
  const reload = () => (read(), again());
  return {
    button: send.button,
    solve: (cause: string) => send.act(`/api/ops/errors/${encodeURIComponent(cause)}/solve`, {}, () => (tell("Marked as solved. It opens again if it happens again."), reload())),
    run: (job: string) => send.act(`/api/ops/jobs/${encodeURIComponent(job)}/run`, {}, (answer) => (tell((answer as { ok: boolean }).ok ? `${job} ran.` : `${job} failed. Its last run says why.`), reload())),
  };
}

/** A button, and the question before what it does. It stays open with the reason when the server refuses. `calm`: nothing goes away. `disabled`: a field in the question is not right yet. `of`: which one, for a screen reader, where a list has the same button on each line. */
export function Risk({ label, of, sign, title, yes, typed, calm, disabled, run, children }: { label: string; of?: string; sign?: Thing; title: string; yes: string; typed?: string; calm?: boolean; disabled?: boolean; run: () => Promise<unknown>; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const act = useAct(async () => {
    await run();
    setOpen(false);
  });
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
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, i) => (
            <tr key={i}>
              <td data-name="When"><When time={line.time} /></td>
              <td data-name="By">
                {line.by === "scoreroost" ? "ScoreRoost" : line.who && line.by !== "owner" && line.by !== "key" ? <Link to={`/ops/developers/${encodeURIComponent(line.who)}`}>{line.by}</Link> : line.by}
              </td>
              <td data-name="What"><code className="long">{line.what}</code></td>
              <td data-name="On">{line.target ? line.studio ? <StudioId>{line.target}</StudioId> : <Id>{line.target}</Id> : <span className="quiet">nothing</span>}</td>
              <td data-name="Detail">{line.detail && <span className="long">{line.detail}</span>}</td>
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
