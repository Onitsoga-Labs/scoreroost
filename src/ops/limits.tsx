import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import type { OpsLimits, OpsSettings } from "../../worker/contract";
import { ALL, type CopyLimits, FULL, ON_BILL, PRODUCTS, type Plan, type Product } from "../../worker/guard-words";
import { api, useAct, useData } from "../api";
import { WORDS, amount, isBilled, money, stepsIn, together, withPlan } from "../limit-words";
import { HowCounted, LimitLines, type SaveLimit } from "../limits";
import { tell, tellProblem } from "../tell";
import { SaveRow, useUnsaved } from "../unsaved";
import { Ask, Button, Field, Icon, Loaded, Num, Page, Part, Pick, Picks, State, Views, Wrong, count, numberOr, wrongNumber } from "../ui";
import { DESK_VIEWS } from "../views";
import "./desk.css";
import { Risk } from "./kit";

/** Saves the settings whole. With `said`, the message offers the old ones. */
type Save = (next: CopyLimits, said: string) => Promise<void>;
type Its = { data: OpsLimits; save: Save };

export function SpendingLimits() {
  return (
    <Page title="Spending limits" about="This copy counts what it uses at Cloudflare, and stops before it passes a limit.">
      <Views label="Spending limits" base="/ops/limits" views={DESK_VIEWS.limits} show={{ "": () => <OfCopy />, plan: () => <PlanView />, stop: () => <StopAll /> }} />
    </Page>
  );
}

/** The limits as they stand, and the save of them, with its Undo. */
function useLimits() {
  const read = useData<OpsLimits>("/api/ops/limits", 60_000);
  const put = async (settings: CopyLimits) => {
    await api("/api/ops/limits", { method: "PUT", body: settings });
    await read.reload();
  };
  const save: Save = async (next, said) => {
    const old = read.data!.settings;
    await put(next);
    tell(said, { label: "Undo", run: () => void put(old).then(() => tell("It is as it was before."), tellProblem) });
  };
  return { read, save };
}

function OfCopy() {
  const { read, save } = useLimits();
  const service = useData<OpsSettings>("/api/ops/settings");
  return (
    <Loaded from={read} height="60rem">
      {(data) => (
        <>
          <Silent data={data} alerts={service.data?.alerts} />
          <Limits data={data} save={save} />
        </>
      )}
    </Loaded>
  );
}

function PlanView() {
  const { read, save } = useLimits();
  return (
    <Loaded from={read} height="60rem">
      {(data) => (
        <div className="settings">
          <AccountPlan key={`${data.settings.plan} ${data.settings.renews}`} data={data} save={save} />
          <Backups key={`backups ${data.settings.backups}`} data={data} save={save} />
          <Shares key={JSON.stringify([data.settings.strangers, data.settings.reads, data.settings.studio_share, data.settings.test_share, data.settings.warn, data.settings.quiet])} data={data} save={save} />
          <Cloudflare />
        </div>
      )}
    </Loaded>
  );
}

/** Why no mail about a limit can arrive, or nothing. */
function Silent({ data: { mail }, alerts }: { data: OpsLimits; alerts?: string }) {
  const why = !mail ? (
    <>This copy cannot send email yet. <Link to="/ops/settings/mail">Set up email</Link>, or look at this page from time to time.</>
  ) : alerts === "off" ? (
    <>Alerts by email are off. <Link to="/ops/settings/mail">Turn them on</Link>.</>
  ) : null;
  return (
    why && (
      <div className="note bad">
        <Icon name="warning-circle" />
        <p><b>No mail about a limit can reach you.</b> {why}</p>
      </div>
    )
  );
}

const AccountPlan = (its: Its) => (
  <Part sign="cost" title="Your Cloudflare plan">
    <PlanForm {...its} />
  </Part>
);

/** `onward`: in the first setup, where the press saves and leads on, also when nothing changed. `children` says what a plan gives. */
export function PlanForm({ data: { settings }, save, onward, skip, children }: Its & { onward?: () => Promise<void>; skip?: ReactNode; children?: (plan: Plan) => ReactNode }) {
  const [plan, setPlan] = useState(settings.plan);
  const [day, setDay] = useState(String(settings.renews ?? ""));
  const [asked, setAsked] = useState(false);
  const wrong = wrongNumber(day, 1, 31, true);
  const { next, back } = withPlan(settings, plan);
  const renews = plan === "paid" ? numberOr(day) : settings.renews;
  const same = plan === settings.plan && renews === settings.renews;
  // `save` says it, with an Undo.
  const act = useAct(async () => {
    if (!same) await save({ ...next, renews }, "The plan is saved.");
    setAsked(false);
    await onward?.();
  }, null);
  useUnsaved(!!onward && !same); // Without `onward`, the row below says it.
  return (
    <>
      <p className="quiet">Choose the plan that your Cloudflare account has. We can't see it, and this changes nothing at Cloudflare.</p>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), !wrong && (!same || onward) && (back.length ? setAsked(true) : void act.act()))}>
        <Pick<Plan>
          label="Plan of the account"
          hideLabel
          value={plan}
          onChange={setPlan}
          options={[
            { value: "free", label: "Workers Free", about: "Cloudflare refuses what goes past the free amounts of a day, and bills you only for R2, its file storage." },
            { value: "paid", label: "Workers Paid", about: "Cloudflare includes an amount for each month, and bills you for what goes past it." },
          ]}
        />
        {plan === "paid" && <Num label="Day of the month on which it renews" hint="It stands on your Cloudflare bill. Without one, a month starts on the first." least={1} most={31} optional value={day} onChange={setDay} />}
        {children?.(plan)}
        {act.problem && !asked && <Wrong>{act.problem.message}</Wrong>}
        {onward ? (
          <div className="row">
            <Button type="submit" kind="main" {...act.button} disabled={!!wrong}>Save and go on</Button>
            {skip}
          </div>
        ) : (
          <SaveRow dirty={!same} {...act.button} disabled={!!wrong} onUndo={() => (setPlan(settings.plan), setDay(String(settings.renews ?? "")))}>Save the plan</SaveRow>
        )}
      </form>
      {asked && (
        <Ask title={plan === "paid" ? "Change to Workers Paid?" : "Change to Workers Free?"} yes="Change the plan" calm busy={act.busy} problem={act.problem} onYes={act.act} onNo={() => (setAsked(false), act.clear())}>
          <p>The two plans count in different ways, so these limits go back to the defaults of the new plan:</p>
          <ul className="dots">{back.map((product) => <li key={product}>{WORDS[product].name}</li>)}</ul>
        </Ask>
      )}
    </>
  );
}

function Limits({ data, save }: Its) {
  const { settings, lines, ends, rows_per_score } = data;
  const { plan } = settings;
  const sum = together(lines, plan);
  const change: SaveLimit = (product, n) => {
    const { [product]: _, ...others } = settings.copy;
    return save({ ...settings, copy: n === "usual" ? others : { ...others, [product]: n } }, n === "usual" ? "The limit is back at the default." : n === null ? "The limit is off." : "The limit is saved.");
  };
  return (
    <Part sign="limit" title="Limits of this copy" alone>
      <div className="stack tight">
        <p>
          {sum.off > 0 ? (
            <><b>{sum.off === 1 ? "One limit is off" : `${sum.off} limits are off`},</b> so there is no end to what this copy can cost.</>
          ) : sum.most > 0 ? (
            <>With these limits, this copy can add <b>about {money(sum.most)} a month</b> to your plan.</>
          ) : plan === "free" ? (
            <>With these limits, this copy stays inside what Cloudflare gives for free.</>
          ) : (
            <>With these limits, this copy stays inside what your plan includes.</>
          )}
        </p>
        <p className="quiet small">Not in it: CPU time, {plan === "paid" ? `Worker requests above the included ${amount("worker_requests", PRODUCTS.worker_requests.paid)}` : "requests that we refuse"}, and other apps in your Cloudflare account. Those apps use the same amounts and we do not see them, so set lower limits here if there are some. The next month starts on {ends}.</p>
      </div>
      <LimitLines
        lines={lines}
        at={{ level: "copy", ends, rows_per_score, plan, strangers: settings.strangers }}
        save={change}
        about={({ product, limit }) => (
          <>
            {limit === null && <State is="warn">{isBilled(product, plan) ? "No limit: Cloudflare bills whatever is used" : "No limit here. Cloudflare still refuses what goes past its Free plan"}</State>}
            {settings.quiet.includes(product) && <State is="none">Sends you no mail</State>}
            <p className="quiet small">{ON_BILL[product]}. {WHOLE.has(product) ? "For the whole copy only." : product === "r2_b" ? "A studio can have its own, an app cannot." : "A studio or an app can have its own."}{product !== "worker_requests" && limit !== null && cost(data, product)}</p>
          </>
        )}
        off={({ product }, done) => (
          <Risk
            label="Turn this limit off"
            says={null}
            sign="stop"
            title={`Turn off the limit for ${WORDS[product].name.toLowerCase()}?`}
            yes="Turn it off"
            run={async () => {
              await change(product, null);
              done();
            }}
          >
            {product === "worker_requests" ? (
              <p>You get no more warnings about it. This limit never stops a request.</p>
            ) : isBilled(product, plan) ? (
              <p>A bug, a busy day or an attack can then use as much as it wants, and Cloudflare sends you the bill. We stop nothing. To allow more, a higher number is safer.</p>
            ) : (
              <p>A bug, a busy day or an attack can then use up all that Cloudflare gives free. Cloudflare refuses everything in your account that uses it until midnight UTC, and you cannot delete a player in that time.</p>
            )}
          </Risk>
        )}
      />
      <HowCounted />
    </Part>
  );
}
const WHOLE = new Set<Product>(["r2_a", "r2_stored", "d1_read", "d1_written", "d1_stored", "mails", "worker_requests"]);
const cost = ({ lines, settings }: OpsLimits, product: Product) => {
  const dollars = lines.find((line) => line.product === product)?.dollars;
  return isBilled(product, settings.plan) && dollars !== undefined && (dollars ? ` Up to about ${money(dollars)} a month above your plan.` : " Nothing above your plan.");
};

type Way = "delete" | "keep";
/** What gives way when the file storage is full. Fewer copies cannot be made again, so that asks first. */
function Backups({ data: { settings, defaults, backups }, save }: Its) {
  const now = settings.backups;
  const usual = defaults.backups!;
  const [way, setWay] = useState<Way>(now === null ? "keep" : "delete");
  const [text, setText] = useState(String(now ?? usual));
  const [asked, setAsked] = useState(false);
  const wrong = way === "delete" ? wrongNumber(text, 1, 30) : undefined;
  const next = way === "keep" ? null : Number(text);
  const act = useAct(async (to: number | null) => {
    await save({ ...settings, backups: to }, "The rule for backups is saved.");
    setAsked(false);
  }, null);
  const submit = () => !wrong && next !== now && ((next ?? 30) < (now ?? 30) ? setAsked(true) : void act.act(next));
  const names = (list: { app: string; name: string }[]) => list.map(({ app, name }) => <li key={app}><Link to={`/ops/apps/${encodeURIComponent(app)}`}>{name}</Link></li>);
  return (
    <Part sign="backup" title="Backups when the storage is full">
      <p className="quiet">Each app that changed gets a backup every night, and any other app once a week. A backup stays 30 days. When the limit for stored files is reached, new pictures are refused first. This says what comes after that.</p>
      {backups.fewer.length > 0 && (
        <div className="stack tight">
          <State is="warn">These apps lost old backups in the last 30 days</State>
          <ul className="dots">{backups.fewer.map(({ app, name, since }) => <li key={app}><Link to={`/ops/apps/${encodeURIComponent(app)}`}>{name}</Link> <span className="quiet small">since {since}</span></li>)}</ul>
        </div>
      )}
      {backups.none.length > 0 && (
        <div className="stack tight">
          <State is="bad">These apps got no new backup last night</State>
          <ul className="dots">{names(backups.none)}</ul>
          <p className="small">Raise the limit for stored files, or keep fewer backups.</p>
        </div>
      )}
      <form className="stack" onSubmit={(e) => (e.preventDefault(), submit())}>
        <Pick<Way>
          label="When the storage is full"
          hideLabel
          value={way}
          onChange={setWay}
          options={[
            { value: "delete", label: "Delete the oldest backups", about: "The largest app loses its oldest one first, and it stops when there is room." },
            { value: "keep", label: "Keep every backup", about: "The largest apps get no new backup until there is room, and you get a mail." },
          ]}
        />
        {way === "delete" && <Num label="Newest backups that always stay, for each app" hint={`From 1 to 30. The default is ${usual}.`} least={1} most={30} value={text} onChange={setText} />}
        {act.problem && !asked && <Wrong>{act.problem.message}</Wrong>}
        <SaveRow dirty={next !== now} {...act.button} disabled={!!wrong} onUndo={() => (setWay(now === null ? "keep" : "delete"), setText(String(now ?? usual)))}>Save the rule</SaveRow>
        {now !== usual && (
          <div>
            <Button kind="plain" icon="arrows-clockwise" onClick={() => (setWay("delete"), setText(String(usual)), (now ?? 30) > usual ? setAsked(true) : void act.act(usual))}>Back to the default</Button>
          </div>
        )}
      </form>
      {asked && (
        <Ask sign="backup" title="Keep fewer backups?" yes={`Keep ${next === 1 ? "1 backup" : `${next} backups`}`} busy={act.busy} problem={act.problem} onYes={() => act.act(next)} onNo={() => (setAsked(false), act.clear())}>
          <p>When the storage is full, an app can lose every backup but its newest {next === 1 ? "one" : next}. You can then go back to nothing older. A deleted backup does not come back.</p>
        </Ask>
      )}
    </Part>
  );
}

/** The numbers that few people change. One save for all of them. */
export function Shares({ data: { settings, defaults }, save }: Its) {
  const [strangers, setStrangers] = useState(String(settings.strangers));
  const [reads, setReads] = useState(String(settings.reads));
  const [studio, setStudio] = useState(String(settings.studio_share));
  const [test, setTest] = useState(String(settings.test_share));
  const [warn, setWarn] = useState(settings.warn.join(", "));
  const [quiet, setQuiet] = useState(settings.quiet);
  const steps = stepsIn(warn);
  const wrong = !!(wrongNumber(strangers, 10, FULL) || wrongNumber(reads, 10, FULL) || wrongNumber(studio, 10, 100) || wrongNumber(test, 1, 100) || !steps);
  const of = ({ strangers, reads, studio_share, test_share, warn, quiet }: CopyLimits) => ({ strangers, reads, studio_share, test_share, warn, quiet: ALL.filter((product) => quiet.includes(product)) });
  const next = { strangers: Number(strangers), reads: Number(reads), studio_share: Number(studio), test_share: Number(test), warn: steps ?? [], quiet: ALL.filter((product) => quiet.includes(product)) };
  const same = JSON.stringify(next) === JSON.stringify(of(settings));
  const usual = JSON.stringify(of(settings)) === JSON.stringify(of(defaults));
  const act = useAct((to: ReturnType<typeof of>) => save({ ...settings, ...to }, "The warnings and shares are saved."), null);
  const undo = () => (setStrangers(String(settings.strangers)), setReads(String(settings.reads)), setStudio(String(settings.studio_share)), setTest(String(settings.test_share)), setWarn(settings.warn.join(", ")), setQuiet(settings.quiet));
  return (
    <Part sign="appSettings" title="Warnings and shares">
      <p className="quiet">Nobody has to change these. A studio with a limit that you set has that one in place of its share: <Link to="/ops/studios">open a studio</Link> to set the most that it may use. Two studios can use up a day together, so set one for each studio of people you don't know.</p>
      <details open={!usual}>
        <summary>Change them</summary>
        <form className="stack" onSubmit={(e) => (e.preventDefault(), !wrong && !same && void act.act(next))}>
          <Field className="mono" label="Send a warning mail at, in percent" hint={`Up to 5 steps of a limit. Empty sends none, and you still get a mail when a limit is reached. The default is ${defaults.warn.join(", ")}.`} inputMode="text" autoComplete="off" value={warn} onChange={setWarn} wrong={steps ? undefined : "Write up to 5 numbers from 1 to 100, such as 50, 75, 90."} />
          <Picks label="Limits that send you no mail" hint="Nothing goes out when one of these is close or reached. This page still shows it, and studios still get mails about their own." options={ALL.map((product) => ({ value: product, label: WORDS[product].name, says: WORDS[product].name }))} value={quiet} onChange={setQuiet} />
          <Num label="Part of a day for players' devices, in percent" hint={`Calls that do not come from a developer's server stop here, so that nobody can use up the day for your servers. The default is ${defaults.strangers}.`} least={10} most={FULL} value={strangers} onChange={setStrangers} />
          <Num label="Part of a day for calls that only read, in percent" hint={`From here on nobody can load boards, ranks or progress, not even a developer's server. Scores from servers still count until ${FULL}%, and game saves still load. With ${FULL} reads stop together with everything else. The default is ${defaults.reads}.`} least={10} most={FULL} value={reads} onChange={setReads} />
          <Num label="Most of a day for one studio, in percent" hint={`It counts from the second studio on. For stored data it counts once the part for players' devices is full. The default is ${defaults.studio_share}.`} least={10} most={100} value={studio} onChange={setStudio} />
          <Num label="Most of a day for a test app, in percent" hint={`The default is ${defaults.test_share}.`} least={1} most={100} value={test} onChange={setTest} />
          {act.problem && <Wrong>{act.problem.message}</Wrong>}
          <SaveRow dirty={!same} {...act.button} disabled={wrong} onUndo={undo}>Save the shares</SaveRow>
          {!usual && (
            <div>
              <Button kind="plain" icon="arrows-clockwise" onClick={() => act.act(of(defaults))}>Back to the defaults</Button>
            </div>
          )}
        </form>
      </details>
      <p className="quiet small">Two things are fixed. The last {count(100 - FULL)}% of each day is kept for deletions, because a player has a right to them. And an app never wakes itself twice within a second, so that a bug cannot run up a bill.</p>
    </Part>
  );
}

function Cloudflare() {
  return (
    <Part sign="warning" title="Cloudflare's own spending limit">
      <p>Our limits cannot stop everything: a request that we refuse has cost one already. On the paid plan Cloudflare has a limit of its own for that.</p>
      <ul className="dots">
        <li>You find it in the Cloudflare dashboard, under Billing, then Spend Management. There is one for Workers and one for the product that holds the databases of the apps. Set both.</li>
        <li>At that amount it stops every Worker in the account, not only this copy. Visitors see an error until the next billing period, or until you raise it.</li>
        <li>Somebody who sends enough requests can trigger it on purpose.</li>
        <li>It does not cover D1, R2 or email. The bill can still end a little higher.</li>
      </ul>
      <p>If this copy is alone in the account, about $5 for each of the two is a good start. If other products run there, use only the email alerts.</p>
      <div className="row">
        <a className="button" href="https://dash.cloudflare.com/" target="_blank" rel="noreferrer">Open Cloudflare</a>
        <a href="/docs/cost#cloudflare">What it stops, and what not</a>
      </div>
    </Part>
  );
}

/** The switch `intake`. The settings page shows its state and leads here. */
function StopAll() {
  const read = useData<OpsSettings>("/api/ops/settings", 60_000);
  const turn = async (intake: "on" | "off") => {
    await api("/api/ops/settings", { method: "PATCH", body: { intake } });
    await read.reload();
  };
  const start = useAct(() => turn("on"), "Games can save again.");
  return (
    <Part sign="stop" title="Stop all writes" alone side={read.data && (read.data.intake === "on" ? <State is="good">games can write</State> : <State is="bad">all writes are stopped</State>)}>
      <p>For an emergency, such as an attack or a bug that writes without an end. No game can save anything until you start it again. Boards can still be read, and those calls still count.</p>
      <p>This doesn't stop the cost of reading. For that, lower the <Link to="/ops/limits">limit of {WORDS.requests.name}</Link>, or use Cloudflare's own limit under <Link to="/ops/limits/plan">Plan and warnings</Link>.</p>
      <Loaded from={read} height="3rem">
        {({ intake }) => (
          <div>
            {intake === "on" ? (
              <Risk label="Stop all writes" sign="stop" title="Stop all writes?" yes="Stop them" says="All writes are stopped." run={() => turn("off")}>
                <p>No app can save a score or a player until you start it again. Every game is affected at once.</p>
              </Risk>
            ) : (
              <Button kind="main" {...start.button} onClick={start.act}>Let games save again</Button>
            )}
          </div>
        )}
      </Loaded>
      {start.problem && <Wrong>{start.problem.message}</Wrong>}
    </Part>
  );
}
