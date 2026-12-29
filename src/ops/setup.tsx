import { type ReactNode, useRef } from "react";
import type { OpsLimits, OpsMail, OpsSettings, SetupStep } from "../../worker/contract";
import { type CopyLimits, PRODUCTS, type Plan, usualOf } from "../../worker/guard-words";
import { api, useAct, useData } from "../api";
import { FIRST, PER, WORDS, amount, withPlan } from "../limit-words";
import { tell } from "../tell";
import { Button, Icon, Id, Loaded, Page, UnderHead, Wrong, focusIt } from "../ui";
import { PlanForm } from "./limits";
import { JoinList } from "./list";
import { AlertMail } from "./mail";
import { RunByForm } from "./system";

/* "Set up this copy": what the owner of a new copy sees first on the desk. Each step has the form of its setting, so nothing here is a second place to learn. */

const TITLES: Record<SetupStep, string> = { login: "Sign in with Cloudflare", plan: "Your Cloudflare plan", mail: "Emails to you", who: "Your name and contact", list: "News from ScoreRoost" };

export function Setup({ it, step, reload }: { it: OpsMail; step: SetupStep; reload: () => Promise<void> }) {
  const limits = useData<OpsLimits>("/api/ops/limits");
  const settings = useData<OpsSettings>("/api/ops/settings");
  const first = useRef(step); // The keyboard goes along only after a press here.
  const { steps } = it;
  const at = steps.indexOf(step);
  /** Saves which step comes next, with what the last one asks. `said`: the message for a step that is not the last. */
  const go = async (more: object = {}, said?: string) => {
    const next = steps[at + 1] ?? "done";
    await api("/api/ops/settings", { method: "PATCH", body: { ...more, first_setup: next } });
    await Promise.all([reload(), limits.reload(), settings.reload()]);
    if (next === "done") (tell("This copy is set up."), document.getElementById("work")?.focus());
    else if (said) tell(said);
  };
  const said: Record<SetupStep, ReactNode> = {
    login: <>Skipped. You can <a href="/docs/your-own-copy#button-login">turn it on later</a>.</>,
    plan: limits.data && `${limits.data.settings.plan === "paid" ? "Workers Paid" : "Workers Free"}. You can change it under Spending limits.`,
    mail: it.mail.state === "works" ? `Email works. Alerts go to ${it.alert_to ?? it.owner}.` : "Skipped. It waits under “Needs you” until email works.",
    who: settings.data && (settings.data.run_by ? `${settings.data.run_by}. You can change it in the settings.` : "Skipped. You can add it later in the settings."),
    list: undefined,
  };
  return (
    <UnderHead value={null}>
      <Page title="Set up this copy" about={`${["Three", "Four", "Five"][steps.length - 3]} short steps. You can skip any of them and change everything later.`}>
        <ol className="steps">
          {steps.map((name, i) => {
            const done = i < at && name !== "login" && !(name === "mail" && it.mail.state !== "works") && !(name === "who" && !settings.data?.run_by);
            return (
              <li key={name} className={done ? "done" : i === at ? "" : "later"} aria-current={i === at ? "step" : undefined}>
                {done && <Icon name="check-circle" />}
                <h2 tabIndex={-1} ref={i === at && first.current !== step ? focusIt : undefined}>{TITLES[name]}{done && <span className="sr">, done</span>}</h2>
                {i < at && <p className="quiet small long">{said[name]}</p>}
                {i === at && (
                  <div className="stack">
                    {name === "login" ? (
                      <LoginStep owner={it.owner}><Skip go={go} /></LoginStep>
                    ) : name === "plan" ? (
                      <Loaded from={limits} height="26rem">{(data) => <PlanStep data={data} go={go} />}</Loaded>
                    ) : name === "mail" ? (
                      <>
                        <p className="quiet">Your copy emails you when something breaks, or when a spending limit is close. Pick the sender and your inbox, then send yourself a test.</p>
                        <AlertMail it={it} reload={reload} onward={go} skip={<Skip go={go} />} />
                      </>
                    ) : name === "list" ? (
                      <JoinList skip={<Skip go={go} />} onward={<Skip go={go} main />} />
                    ) : (
                      <Loaded from={settings} height="26rem">{(now) => <RunByForm now={now} change={(to) => go(to, "Your name is saved.")} yes={steps[at + 1] ? "Save and go on" : "Save and finish"} skip={<Skip go={go} />} />}</Loaded>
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

type Go = (more?: object, said?: string) => Promise<void>;

/** `main`: nothing is left to do in this step. */
function Skip({ go, main }: { go: Go; main?: boolean }) {
  const act = useAct(() => go({}, main ? undefined : "Skipped. You can do it later."), null); // `go` says it.
  return (
    <>
      <Button kind={main ? "main" : "plain"} {...act.button} onClick={act.act}>{main ? "Go on" : "Skip for now"}</Button>
      {act.problem && <Wrong>{act.problem.message}</Wrong>}
    </>
  );
}

/** Cloudflare's login needs a rule in the account of the person, and only they can make it. The next build finds it: scripts/button.ts. */
const LoginStep = ({ owner, children }: { owner: string; children: ReactNode }) => (
  <>
    <p className="quiet">The setup password works only once. Do these two steps, and from then on you sign in with your Cloudflare login.</p>
    <p><b>1.</b> At Cloudflare, under Zero Trust, add a self-hosted application with a public hostname. Use these values:</p>
    <dl className="asks">
      <div><dt>Address</dt><dd><Id what="the address">{location.host}</Id></dd></div>
      <div><dt>Path</dt><dd><Id what="the path">auth/cloudflare</Id><p className="quiet small">Without this path, Cloudflare blocks your games too.</p></dd></div>
      <div><dt>Policy</dt><dd>Allow, for the email <Id what="the email address">{owner}</Id></dd></div>
    </dl>
    <p><b>2.</b> Commit any small change to your repo, such as a space in <code>README.md</code>. Cloudflare builds your copy again, and the login is on.</p>
    <p className="quiet small">The first time, Cloudflare asks for a team name, a plan and a payment method. The free plan covers 50 people across your whole account. <a href="/docs/your-own-copy#button-login">All the steps</a></p>
    <div className="row"><a className="button main" href="https://dash.cloudflare.com/?to=/:account/one/access-controls/apps" target="_blank" rel="noreferrer">Open Cloudflare</a>{children}</div>
  </>
);

function PlanStep({ data, go }: { data: OpsLimits; go: Go }) {
  const save = async (next: CopyLimits) => (await api("/api/ops/limits", { method: "PUT", body: next }), tell("The plan is saved."));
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
      <p>This copy then stops at these limits:</p>
      <dl className="asks">
        {FIRST.map((product) => {
          const n = copy[product] === undefined ? usualOf(product, plan) : copy[product];
          return <div key={product}><dt>{WORDS[product].name}</dt><dd>{n === null ? "no limit" : `${amount(product, n)}${PER[PRODUCTS[product].per[plan]]}`}</dd></div>;
        })}
      </dl>
      <p className="quiet small">Close to a limit, ScoreRoost refuses new scores and calls. It <a href="/docs/cost#not">can't stop every cost</a>. You can change every number later, under Spending limits.</p>
    </div>
  );
}
