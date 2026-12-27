import { useRef, useState } from "react";
import type { AlertRules, OpsAlerts, OpsLimits, OpsMail, OpsSettings, SetupStep } from "../../worker/contract";
import { type CopyLimits, PRODUCTS, type Plan, usualOf } from "../../worker/guard-words";
import { LIST } from "../../worker/website";
import { api, useAct, useData } from "../api";
import { FIRST, PER, WORDS, amount, withPlan } from "../limit-words";
import { Button, Icon, Loaded, Page, UnderHead, Wrong, focusIt, useTell } from "../ui";
import { OneWay, setWay, wayOf } from "./alerts";
import { PlanForm } from "./limits";
import { JoinList } from "./list";
import { AlertMail } from "./mail";
import { RunByForm } from "./system";

/* "Set up this copy": what the owner of a new copy sees first on the desk. Each step has the form of its setting, so nothing here is a second place to learn. */

const STEPS: SetupStep[] = ["plan", "mail", "who", ...(LIST.open ? (["list"] as const) : [])];
const TITLES: Record<SetupStep, string> = { plan: "Your Cloudflare plan", mail: "Emails to you", who: "Who runs this copy", list: "News from ScoreRoost" };

export function Setup({ it, step, reload }: { it: OpsMail; step: SetupStep; reload: () => Promise<void> }) {
  const limits = useData<OpsLimits>("/api/ops/limits");
  const settings = useData<OpsSettings>("/api/ops/settings");
  const alerts = useData<OpsAlerts>("/api/ops/alerts");
  const [way, pickWay] = useState<AlertRules["kinds"]["errors"]>(); // Nothing is saved until the person picks one.
  const now = way ?? (alerts.data && wayOf(alerts.data.rules));
  const tell = useTell();
  const first = useRef(step); // The keyboard goes along only after a press here.
  const at = STEPS.indexOf(step);
  /** Saves which step comes next, with what the last one asks. */
  const go = async (more: object = {}) => {
    const next = STEPS[at + 1] ?? "done";
    await api("/api/ops/settings", { method: "PATCH", body: { ...more, first_setup: next } });
    await Promise.all([reload(), limits.reload(), settings.reload()]);
    if (next !== "done") return;
    tell("This copy is set up.");
    document.getElementById("work")?.focus();
  };
  /** Skipping the test keeps what was picked. */
  const mailed = async () => {
    if (way) await setWay(way, alerts.data?.rules);
    await go();
  };
  const said: Record<SetupStep, string | undefined> = {
    plan: limits.data && `${limits.data.settings.plan === "paid" ? "Workers Paid" : "Workers Free"}. You can change it under Spending limits.`,
    mail: it.mail.state === "works" ? now === "desk" ? "Email works. Alerts are only on the desk." : `Email works. Alerts go to ${it.alert_to ?? it.owner}.` : now === "desk" ? "Alerts are only on the desk." : "Skipped. It waits under “Needs you” until email works.",
    who: settings.data && (settings.data.run_by ? `${settings.data.run_by}. You can change it in the settings.` : "Skipped. You can name yourself in the settings."),
    list: undefined,
  };
  return (
    <UnderHead value={null}>
      <Page title="Set up this copy" about={`${LIST.open ? "Four" : "Three"} short steps. You can skip any of them and change everything later.`}>
        <ol className="steps">
          {STEPS.map((name, i) => {
            const done = i < at && !(name === "mail" && it.mail.state !== "works") && !(name === "who" && !settings.data?.run_by);
            return (
              <li key={name} className={done ? "done" : i === at ? "" : "later"} aria-current={i === at ? "step" : undefined}>
                {done && <Icon name="check-circle" />}
                <h2 tabIndex={-1} ref={i === at && first.current !== step ? focusIt : undefined}>{TITLES[name]}{done && <span className="sr">, done</span>}</h2>
                {i < at && <p className="quiet small long">{said[name]}</p>}
                {i === at && (
                  <div className="stack">
                    {name === "plan" ? (
                      <Loaded from={limits} height="26rem">{(data) => <PlanStep data={data} go={go} />}</Loaded>
                    ) : name === "mail" ? (
                      <>
                        <p className="quiet">This copy emails you when something breaks and when a spending limit is close or reached.</p>
                        {it.mail.state !== "no_sender" && <OneWay value={now ?? "now"} onChange={pickWay} />}
                        {now === "desk" && it.mail.state !== "works" && it.mail.state !== "no_sender" ? (
                          <div><Skip go={mailed} main /></div>
                        ) : (
                          <AlertMail it={it} reload={reload} onward={mailed} skip={<Skip go={mailed} />} />
                        )}
                      </>
                    ) : name === "list" ? (
                      <JoinList skip={<Skip go={go} />} onward={<Skip go={go} main />} />
                    ) : (
                      <Loaded from={settings} height="26rem">{(now) => <RunByForm now={now} change={go} yes={STEPS[at + 1] ? "Save and go on" : "Save and finish"} skip={<Skip go={go} />} />}</Loaded>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </Page>
    </UnderHead>
  );
}

/** `main`: nothing is left to do in this step. */
function Skip({ go, main }: { go: () => Promise<void>; main?: boolean }) {
  const act = useAct(() => go());
  return (
    <>
      <Button kind={main ? "main" : "plain"} {...act.button} onClick={act.act}>{main ? "Go on" : "Skip for now"}</Button>
      {act.problem && <Wrong>{act.problem.message}</Wrong>}
    </>
  );
}

function PlanStep({ data, go }: { data: OpsLimits; go: () => Promise<void> }) {
  const save = async (next: CopyLimits) => void (await api("/api/ops/limits", { method: "PUT", body: next }));
  return (
    <PlanForm data={data} save={save} onward={go} skip={<Skip go={go} />}>
      {(plan) => <Gives settings={data.settings} plan={plan} />}
    </PlanForm>
  );
}

/** The limits that a plan brings, for the three that matter first. */
function Gives({ settings, plan }: { settings: CopyLimits; plan: Plan }) {
  const { copy } = withPlan(settings, plan).next;
  return (
    <div className="stack tight">
      <p>These limits then hold for the whole copy:</p>
      <dl className="asks">
        {FIRST.map((product) => {
          const n = copy[product] === undefined ? usualOf(product, plan) : copy[product];
          return <div key={product}><dt>{WORDS[product].name}</dt><dd>{n === null ? "no limit" : `${amount(product, n)}${PER[PRODUCTS[product].per[plan]]}`}</dd></div>;
        })}
      </dl>
      <p className="quiet small">ScoreRoost refuses new scores and calls before it passes one of them. You can change every number later, under Spending limits.</p>
    </div>
  );
}
