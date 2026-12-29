import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import type { AppLimits, LimitLine, Stop, StudioLimits } from "../worker/contract";
import { FULL, type Plan, type Product, dollarMore } from "../worker/guard-words";
import { api, useAct, useData } from "./api";
import { FIRST, NOW, PER, WORDS, amount, costs, fullWords, means, numberIn, share, textOf, wrongLimit } from "./limit-words";
import "./settings.css";
import { useMe, useStudio } from "./shell";
import { atStudio } from "./studios";
import { tell, tellProblem } from "./tell";
import { Button, Field, Fold, Loaded, Meter, Part, Pick, State, Wrong } from "./ui";

/* The spending limits, one form in three places: the settings of an app, those of a studio, and the desk (src/ops/limits.tsx). */

/** What a line needs to know about its place. `plan` and `strangers` only on the desk: a studio learns no number of the copy. */
export type LimitsAt = { level: Stop["level"]; ends: string; rows_per_score: number | null; plan?: Plan; strangers?: number };
/** Saves a number for a product. Null takes it away: on the desk that turns the limit off, and `usual` goes back to the default. */
export type SaveLimit = (product: Product, n: number | null | "usual") => Promise<unknown>;
type LineProps = { line: LimitLine; at: LimitsAt; save?: SaveLimit; off?: (line: LimitLine, done: () => void) => ReactNode; about?: ReactNode; bare?: boolean };

const isPressing = (line: LimitLine) => !!line.full || (share(line) ?? 0) >= 0.75;

/** All lines: the three that matter first, and the rest under "More". That opens by itself when something in it needs a look. */
export function LimitLines({ lines, ...rest }: Omit<LineProps, "line" | "about"> & { lines: LimitLine[]; about?: (line: LimitLine) => ReactNode }) {
  const { about, ...props } = rest;
  const [first, more] = [lines.filter(({ product }) => FIRST.includes(product)), lines.filter(({ product }) => !FIRST.includes(product))];
  const list = (some: LimitLine[]) => <ul className="limits">{some.map((line) => <Line key={line.product} line={line} about={about?.(line)} {...props} />)}</ul>;
  const [open] = useState(() => more.some((line) => isPressing(line) || line.limit !== (line.usual ?? null)));
  return (
    <>
      {list(first)}
      {more.length > 0 && (
        <details className="limits-more" open={open}>
          <summary>{more.length} more limits</summary>
          {list(more)}
        </details>
      )}
    </>
  );
}

/** One product: what it is, how much of it is used, what is full, and the limit. `bare`: without the use, where only the number matters. */
function Line({ line, at, save, off, about, bare }: LineProps) {
  const { product, known, per, used, used_today, used_month, limit, most, reaches } = line;
  const { name, what } = WORDS[product];
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLLIElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    setTimeout(() => box.current?.querySelector<HTMLElement>("[data-change]")?.focus());
  };
  const of = share(line);
  const full = fullWords(line, at.level, at.ends);
  const other = per === "day" ? used_month !== null && `This month: ${amount(product, used_month, false)}.` : per === "month" ? used_today !== null && `Today: ${amount(product, used_today, false)}.` : false;
  const lower = limit !== null && most !== undefined && most < limit;
  return (
    <li ref={box} aria-labelledby={id}>
      <div className="limit-head">
        <h3 id={id}>{name}</h3>
        {save && !open && <Button data-change icon="pencil-simple" aria-label={`${limit === null ? "Set a limit" : "Change"}: ${name}`} onClick={() => setOpen(true)}>{limit === null ? "Set a limit" : "Change"}</Button>}
      </div>
      <p className="quiet small">{what}</p>
      {bare ? (
        <p>{limit === null ? <span className="quiet">No number for this studio.</span> : <>At most <b>{amount(product, limit)}</b>{PER[per]}</>}</p>
      ) : (
        <>
          <p>
            {used === null ? (
              <span className="quiet">Not counted yet{limit !== null && `. The limit is ${amount(product, limit)}${PER[per]}`}.</span>
            ) : (
              <>
                {known === "about" && "about "}
                <b>{amount(product, used, limit === null)}</b>
                <span className="quiet">{limit !== null && ` of ${amount(product, limit)}`}{NOW[per]}</span>
              </>
            )}
          </p>
          {of !== null && <Meter at={of} />}
          <p className="quiet small">{[other, !open && limit !== null && product === "rows_written" && means(product, limit, per, at.rows_per_score, at.strangers)].filter(Boolean).join(" ")}</p>
        </>
      )}
      {full ? (
        <div className="stack tight limit-full">
          <State is={line.full!.who === "all" ? "bad" : "warn"}>{full.title}</State>
          <p className="small">{full.then}</p>
        </div>
      ) : !bare && of !== null && of >= 0.75 && <State is="warn">{Math.floor(of * 100)}% used{product === "worker_requests" ? ". This limit only warns." : per !== "month" && `. It counts as full at ${FULL}%.`}</State>}
      {!full && reaches && <State is="wait">At this pace it is reached on {reaches}</State>}
      {!bare && limit === null && most !== undefined && <p className="quiet small">{at.level === "app" ? `The studio's limit is ${amount(product, most)}${PER[per]}, for all its apps together.` : `The owner of the copy allows this studio ${amount(product, most)}${PER[per]}.`}</p>}
      {lower && <p className="small">The {at.level === "app" ? "studio" : "copy"} allows {amount(product, most)}{PER[per]}. That is lower, so it counts.</p>}
      {about}
      {open && save && <Edit line={line} at={at} save={save} off={off} close={close} />}
    </li>
  );
}

function Edit({ line, at, save, off, close }: { line: LimitLine; at: LimitsAt; save: SaveLimit; off?: LineProps["off"]; close: () => void }) {
  const { product, per, limit, most, usual, used } = line;
  const { name } = WORDS[product];
  const [text, setText] = useState(limit === null ? "" : textOf(product, limit));
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector("input")?.focus(), []);
  const act = useAct(async (n: number | null | "usual") => {
    await save(product, n);
    close();
  }, null); // Each `save` says it itself, with an Undo.
  const n = numberIn(product, text);
  const wrong = text.trim() ? wrongLimit(product, text, most) : undefined;
  const says = Number.isNaN(n) || wrong ? [] : [means(product, n, per, at.rows_per_score, at.strangers), at.plan && product !== "worker_requests" ? costs(product, at.plan, n) : undefined, used !== null && per !== "stored" && n < used ? `More than that is used${PER[per] === " a day" ? " today" : " this month"} already.` : undefined].filter(Boolean);
  const more = at.plan && dollarMore(product, at.plan, Number.isNaN(n) ? (limit ?? 0) : n);
  const tooHigh = act.problem?.code === "limit_too_high" && typeof act.problem.most === "number" ? `${amount(product, act.problem.most)} is the highest number that fits here.` : undefined;
  return (
    <div className="stack limit-edit" onKeyDown={(e) => e.key === "Escape" && !document.querySelector("dialog[open]") && !act.busy && close()}>
      <form ref={form} className="stack tight" onSubmit={(e) => (e.preventDefault(), !Number.isNaN(n) && !wrong && (n === limit ? close() : void act.act(n)))}>
        <Field
          className="mono"
          label={`Limit in ${WORDS[product].unit}${PER[per]}`}
          hint={most !== undefined ? `The ${at.level === "app" ? "studio" : "owner of the copy"} allows up to ${amount(product, most)}.` : usual !== undefined ? `The default is ${amount(product, usual)}${PER[per]}.` : undefined}
          inputMode={WORDS[product].unit === "GB" ? "decimal" : "numeric"}
          autoComplete="off"
          value={text}
          onChange={(text) => (setText(text), act.clear())}
          wrong={wrong}
        />
        <p className="small limit-says" aria-live="polite">{says.join(" ")}</p>
        {act.problem && <Wrong>{tooHigh ?? act.problem.message}</Wrong>}
        <div className="row">
          <Button type="submit" kind="main" {...act.button} disabled={!text.trim() || !!wrong}>Save<span className="sr"> the limit: {name}</span></Button>
          <Button onClick={close} disabled={act.busy}>Cancel</Button>
        </div>
      </form>
      <div className="row">
        {more && <Button kind="plain" onClick={() => setText(textOf(product, more))}>Allow up to $1 more</Button>}
        {usual !== undefined && limit !== usual && <Button kind="plain" icon="arrows-clockwise" onClick={() => act.act("usual")}>Back to the default</Button>}
        {usual === undefined && limit !== null && <Button kind="plain" onClick={() => act.act(null)}>Take the limit away</Button>}
        {limit !== null && off?.(line, close)}
      </div>
    </div>
  );
}

/** Two words that stand beside the numbers, once for all lines. */
export const HowCounted = () => (
  <Fold title="How the numbers are counted">
    <p className="quiet small">A number with “about” is an estimate: we measure some of the calls and multiply. The others are counted one by one. A day starts at midnight UTC.</p>
    <p className="quiet small">Everything stops at {FULL}% of a limit, so that a player can still be deleted. Calls that only read can stop a little sooner, so that scores still count.</p>
  </Fold>
);

type Numbers = Partial<Record<Product, number>>;
const numbersOf = ({ lines }: AppLimits) => Object.fromEntries(lines.flatMap(({ product, limit }) => (limit === null ? [] : [[product, limit]]))) as Numbers;
type Shared = "shared" | "own";
/** The part of an app and of a studio: share the limits of the level above, or set some here. `path`: `/api/apps/…` or `/api/studios/…`. `live`: whether it takes a change now. */
export function SpendingLimits({ level, path, live, onSaved }: { level: "app" | "studio"; path: string; live: boolean; onSaved?: () => unknown }) {
  const read = useData<AppLimits | StudioLimits>(`${path}/limits`);
  return (
    <Part sign="limit" title="Spending limits" alone>
      <Loaded from={read} height="24rem">
        {(data) => <Choice level={level} path={path} live={live} data={data} reload={() => Promise.all([read.reload(), onSaved?.()])} />}
      </Loaded>
    </Part>
  );
}

function Choice({ level, path, live, data, reload }: { level: "app" | "studio"; path: string; live: boolean; data: AppLimits; reload: () => Promise<unknown> }) {
  const { ops } = useMe();
  const { studio } = useStudio();
  const { own, may, lines, ends, rows_per_score } = data;
  const [wants, setWants] = useState(own); // "Set our own" saves nothing yet. The first number does.
  useEffect(() => setWants((now) => now || own), [own]);
  const put = async (limits: Numbers) => {
    await api(`${path}/limits`, { method: "PUT", body: { limits: Object.keys(limits).length ? limits : null } });
    await reload();
  };
  /** A save writes all numbers, so it takes the others as they are now, or it would undo what a colleague set meanwhile. */
  const putOne = async (product: Product, n: number | null) => {
    const { [product]: _, ...others } = numbersOf(await api<AppLimits>(`${path}/limits`));
    await put(n === null ? others : { ...others, [product]: n });
  };
  /** Easy to undo, so it saves at once and the message offers the old numbers. */
  const change = async (run: () => Promise<void>, undo: () => Promise<void>, said: string) => {
    await run();
    tell(said, { label: "Undo", run: () => void undo().then(() => tell("The old limits are back."), tellProblem) });
  };
  const back = useAct(async () => {
    const old = numbersOf(data);
    await change(() => put({}), () => put(old), level === "app" ? "The app uses the studio's limits." : "The studio uses the limits of the whole copy.");
    setWants(false);
  }, null); // `change` says it, with an Undo.
  const choose = (to: Shared) => (to === "own" ? setWants(true) : own ? void back.act() : setWants(false));
  const save: SaveLimit = (product, to) => {
    const n = typeof to === "number" ? to : null;
    const old = lines.find((line) => line.product === product)?.limit ?? null;
    return change(() => putOne(product, n), () => putOne(product, old), n === null ? "The limit is gone." : "The limit is saved.");
  };
  const open = live && may.manage;
  const above = level === "app" ? "the studio's limits" : "the limits of the whole copy";
  return (
    <>
      <p className="quiet">A limit stops a bug or a flood of calls before it costs money. Most {level === "app" ? "apps" : "studios"} need none of their own.</p>
      {open ? (
        <Pick<Shared>
          label={level === "app" ? "Limits of this app" : "Limits of this studio"}
          hideLabel
          value={wants ? "own" : "shared"}
          onChange={choose}
          options={
            level === "app"
              ? [
                  { value: "shared", label: "Use the studio's limits", about: `This app shares what ${studio?.name ?? "the studio"} has. There is nothing to set here.`, disabled: back.busy },
                  { value: "own", label: "Set limits for this app", about: "The app stops at its own number, so it cannot use up what your other apps need. The studio's limits still count.", disabled: back.busy },
                ]
              : [
                  { value: "shared", label: "Use the limits of the whole copy", about: "There is nothing to set here.", disabled: back.busy },
                  { value: "own", label: "Set our own", about: "All apps of this studio together stop at your number. The limits of the copy still count, also when your number is higher.", disabled: back.busy },
                ]
          }
        />
      ) : (
        <p>
          {own ? `This ${level} has its own limits.` : `This ${level} uses ${above}.`}{" "}
          {live && !may.clear && `An owner or an admin of ${studio?.name ?? "the studio"} can change that.`}
        </p>
      )}
      {back.problem && <Wrong>{back.problem.message}</Wrong>}
      {!wants && (level === "app" || ops) && (
        <p className="small">
          {level === "app" && studio && <Link to={`${atStudio(studio.id)}/settings/limits`}>See the studio's limits</Link>}
          {level === "app" && studio && ops && " or "}
          {ops && <Link to="/ops/limits">{level === "app" ? "change those of the whole copy" : "Change the limits of the whole copy"}</Link>}
        </p>
      )}
      {open && wants && !own && <p className="small">Set a limit on one of these. Until then, {above} count alone.</p>}
      {level === "app" && !wants && lines.every(({ most }) => most === undefined) && <p className="quiet small">The studio has no limits of its own, so only those of the whole copy count.</p>}
      <LimitLines lines={lines} at={{ level, ends, rows_per_score }} save={open && wants ? save : undefined} />
      {rows_per_score === null && wants && <p className="quiet small">How many scores a limit allows is not known yet. We can say it after 100 scores in one month.</p>}
      <HowCounted />
    </>
  );
}
