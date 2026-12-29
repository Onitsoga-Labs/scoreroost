import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Source } from "../worker/contract";
import { PLATFORMS, STORES, partsOf } from "../worker/listing-words";
import type { SignedInBy, Way } from "../worker/schemas";
import { BROKEN, type Problem, api, isProblem, useAct, useData } from "./api";
import { light, useRows } from "./motion";
import type { Thing } from "./signs";
import { Button, Field, Go, Page, Pick, Signed, Trouble, Wrong, addTo, keepAtTop } from "./ui";

/* What several pages of an app do in the same way. */

/** The thing that the address names is not there, or is not for this person. */
export const Gone = ({ title, text, to, label }: { title: string; text: string; to: string; label: string }) => (
  <Page title={title}>
    <p className="quiet">{text}</p>
    <div><Go to={to}>{label}</Go></div>
  </Page>
);

/** The end of a form: what went wrong with the last save, then the button that saves and the way back. */
export const SaveRow = ({ save, disabled, back, children }: { save: { button: { busy: boolean; failed: boolean }; problem?: Problem }; disabled: boolean; back: string; children: string }) => (
  <>
    {save.problem && <Wrong>{save.problem.message}</Wrong>}
    <div className="row">
      <Button type="submit" kind="main" {...save.button} disabled={disabled}>{children}</Button>
      <Go to={back} kind="plain">Cancel</Go>
    </div>
  </>
);

/** The code from a mail that proves an address. `digits`: it has only 6 numbers. `more` and `last` stand beside the way back. */
export const CodeStep = ({ children, code, onCode, digits, check, yes, back, onBack, more, last }: { children: ReactNode; code: string; onCode: (code: string) => void; digits?: boolean; check: { act: () => unknown; button: { busy: boolean; failed: boolean }; problem?: Problem }; yes: string; back: string; onBack: () => void; more?: ReactNode; last?: ReactNode }) => {
  const right = digits ? /^\d{6}$/.test(code.trim()) : !!code.trim();
  return (
    <form className="stack" onSubmit={(e) => (e.preventDefault(), right && void check.act())}>
      {children}
      <Field label="Code from the mail" className="mono" value={code} onChange={onCode} autoComplete="one-time-code" inputMode={digits ? "numeric" : undefined} autoCapitalize={digits ? undefined : "characters"} spellCheck={false} maxLength={20} autoFocus wrong={check.problem?.message} />
      <div className="row">
        <Button type="submit" kind="main" {...check.button} disabled={!right}>{yes}</Button>
        {more}
        <Button kind="plain" onClick={onBack}>{back}</Button>
        {last}
      </div>
    </form>
  );
};

export const platformName = (platform: string) => (PLATFORMS as Record<string, string>)[platform] ?? "Other";
/** Such as "iOS", or "Windows, Steam". */
export const sourceName = ({ platform, store }: Pick<Source, "platform" | "store">) =>
  store === null ? platformName(platform) : `${platformName(platform)}, ${store === "other" ? "another store" : ((STORES as Record<string, string>)[store] ?? store)}`;

/** The filter for one platform or store. An empty value is everything. It shows from `least` sources on, and while one is chosen, or nobody could take it back. */
export const SourcePick = ({ sources, least, value, onChange }: { sources: Source[]; least: number; value: string; onChange: (value: string) => void }) =>
  sources.length < least && !value ? null : (
    <Pick
      label="Where they play"
      value={value}
      onChange={onChange}
      options={[{ value: "", label: "Everything" }, ...sources, ...(value && !sources.some(({ source }) => source === value) ? [partsOf(value)] : [])].map((one) => ("source" in one ? { value: one.source, label: sourceName(one) } : one))}
    />
  );

/** The sources for the filter of a list or of the numbers, as its last answer had them. They stay while another one loads, or the filter would go from under the finger. */
export const useSources = (data?: { sources?: Source[] }) => useLast(data?.sources);
/** And the ways to sign in. */
export const useWays = (data?: { ways?: Way[] }) => useLast(data?.ways);
function useLast<T>(list?: T[]) {
  const last = useRef<T[]>([]);
  if (list) last.current = list;
  return last.current;
}

/** What a player signs in with: how a sentence names it after "Signed in with", and its sign. */
export const WAYS: Record<Way, [name: string, sign: Thing]> = { google: ["Google", "google"], apple: ["Apple", "apple"], game_center: ["Game Center", "apple"], play_games: ["Google Play", "google"], steam: ["Steam", "steam"], email: ["email", "email"], other: ["your own login", "signIn"] };
/** "Not signed in", or "Signed in with Google Play", with all of them in one. */
export const SignedIn = ({ ways = [] }: { ways?: Way[] }) => (ways.length ? <Signed of={WAYS[ways[0]!][1]}>Signed in with {new Intl.ListFormat("en-GB").format(ways.map((way) => WAYS[way][0]))}</Signed> : <Signed of="guest">Not signed in</Signed>);
/** The filter for who signed in, and how. An empty value is everyone. Without anybody who did, it has nothing to tell apart. */
export const SignedInPick = ({ ways, value, onChange }: { ways: Way[]; value: SignedInBy | ""; onChange: (value: SignedInBy | "") => void }) =>
  !ways.length && !value ? null : (
    <Pick<SignedInBy | "">
      label="Who signed in"
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: "Everyone" },
        { value: "no", label: "Not signed in" },
        { value: "yes", label: "Signed in" },
        ...[...ways, ...(value && value !== "yes" && value !== "no" && !ways.includes(value) ? [value] : [])].map((way) => ({ value: way, label: `With ${WAYS[way][0]}` })),
      ]}
    />
  );
/** The end of a sentence about a list with both filters: who isn't in it. */
export const wanted = (by: SignedInBy | "", source: string) =>
  `${by === "no" ? "without a sign-in " : by === "yes" ? "who signed in " : by ? `who signed in with ${WAYS[by][0]} ` : ""}${source ? `on ${sourceName(partsOf(source))}` : ""}`.trim();
export const OWN_LOGIN = "If players sign in at your own server, send signed_in_with from there. Until then we show them as not signed in.";

const KEY = Symbol("row");
let made = 0;
/**
 * The React key of a row of a form. The row keeps it while it is edited, moved or left as the others go, so that what its fields say stays with it.
 * A spread copy carries it, and JSON leaves it out.
 */
export const keyOf = (row: object & { [KEY]?: number }) => (row[KEY] ??= ++made);

/**
 * A list that comes a page at a time. The next page is asked for with the cursor of the one before, and no line shows twice.
 * Another `path`, such as with a filter, starts a new list. `every` reads the first page again by itself, until there is a further one: then no line moves under the reader.
 */
export function usePaged<P extends { next: string | null }, L, E extends HTMLElement = HTMLUListElement>(path: (from?: string) => string, linesOf: (page: P) => L[], idOf: (line: L) => string | number, every?: number) {
  const of = path();
  const [held, setMore] = useState<{ of: string; lines: L[]; next: string | null }>();
  const more = held?.of === of ? held : undefined;
  const first = useData<P>(of, more ? undefined : every);
  const rows = useRows<E>();
  const newest = useRef(more); // An Undo comes later, and may find more pages than there were.
  newest.current = more;
  const next = useAct(async (from: string) => {
    const page = await api<P>(path(from));
    addTo(rows.current, () => setMore((old) => ({ of, lines: [...(old?.of === of ? old.lines : []), ...linesOf(page)], next: page.next })));
  }, null);
  /** After a change. It can be about a line of a further page, so as many of those are read again. */
  const again = async () => {
    await first.reload();
    const were = newest.current?.lines.length;
    if (were === undefined) return;
    let from = (await api<P>(path())).next;
    const lines: L[] = [];
    while (from && lines.length < were) {
      const page = await api<P>(path(from));
      lines.push(...linesOf(page));
      from = page.next;
    }
    setMore({ of, lines, next: from });
  };
  /** The lines of the first page and of the further ones. */
  const list = (data: P) => {
    const seen = new Set<string | number>();
    return [...linesOf(data), ...(more?.lines ?? [])].filter((line) => !seen.has(idOf(line)) && seen.add(idOf(line)));
  };
  const from = (data: P) => (more ? more.next : data.next);
  /** "Show more" while there is a further page, and what went wrong with it. */
  const foot = (data: P) => {
    const cursor = from(data);
    return (
      <>
        {cursor && <div><Button {...next.button} onClick={() => next.act(cursor)}>Show more</Button></div>}
        {next.problem && <Trouble problem={next.problem} />}
      </>
    );
  };
  return { first, rows, list, from, foot, again, more };
}

/**
 * A read by POST, so that no address holds an id. `reload` ends with an answer that was asked for after the call:
 * one that is asked for while a read is under way comes after it. Dropped, the page would keep old numbers.
 */
export function usePost<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T>();
  const newest = useRef(read);
  newest.current = read;
  const asked = useRef(false);
  const going = useRef<Promise<void>>(undefined);
  const [problem, setProblem] = useState<Problem>(); // The page shows it where the answer would be, so no message says it a second time.
  const run = async () => {
    setProblem(undefined);
    do {
      asked.current = false;
      try {
        setData(await newest.current());
      } catch (error) {
        if (!asked.current) setProblem(isProblem(error) ? error : BROKEN); // Else the read that follows says how it goes.
      }
    } while (asked.current);
  };
  const reload = () => ((asked.current = true), (going.current ??= run().finally(() => (going.current = undefined))));
  /** A change that the page knows without asking. A read that is under way may be older, so one more follows it. */
  const change = (to: (old: T) => T) => {
    setData((old) => old && to(old));
    if (going.current) asked.current = true;
  };
  useEffect(() => void (going.current ?? reload()), []);
  return { data, problem, reload, change };
}

/** The way here that was already gone. A test app's clock draws the page anew, and that must not take the person away from the clock. */
let arrived = "";
/** A reward that the address names, such as one that was just saved: the page goes to it, it lights up, and the keyboard goes on from there. */
export const arrive = (row: HTMLElement | null, way: string) => {
  if (!row || arrived === way) return;
  arrived = way;
  row.focus({ preventScroll: true });
  keepAtTop(row);
  light(row);
};
