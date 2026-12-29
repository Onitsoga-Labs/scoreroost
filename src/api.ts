import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import type { BrokenPage } from "../worker/contract";
import { pageOf } from "../worker/page-names";
import { REASONS } from "../worker/reasons";
import { tell, tellFailure } from "./tell";

/** What went wrong, in words for the person. `code` is ours, or "offline". */
export type Problem = { code: string; message: string } & Record<string, unknown>;
const OFFLINE: Problem = { code: "offline", message: "We cannot reach ScoreRoost. Check your connection and try again." };
export const BROKEN: Problem = { code: "internal", message: "Something broke on our side. Try again in a moment." };
/** `Wrong`, `Trouble` and a field put a link to the sign-in beside these words. */
export const SIGNED_OUT = "Your sign-in ended. Sign in in another tab, then press again.";

/** The API speaks to a program or an agent. Here a person reads it, so some refusals need other words. */
const WORDS: Record<string, string> = {
  signed_out: SIGNED_OUT,
  internal: BROKEN.message,
  busy: "Too much is going on at once. Try again in a few seconds.",
  closed_for_now: "This app is being restored. Try again in a few minutes.",
  no_app: "There is no app here. It may be deleted, or you are not in its studio.",
  no_workspace: "You are not in this studio any more.",
  no_key: "This key is stopped already.",
  too_many_keys: "This app has 5 live keys, and that is the limit. Stop one first.",
  rotated_before: "This key was rotated already, and still works for some hours. To end that now, press Stop beside it.",
  too_many_old_keys: "Too many old keys of this app still work for some hours. Stop one first, or let this one stop now.",
  used_before: "This key was used before. Make a new one.",
  no_copy_key: "This export key is stopped already.",
  board_in_use: "This board has results now, or scores that wait for your server, so its rules stay as they are. Make a new board for other rules.",
  unchecked_pays: "Players can fake what the game itself sends, so no points, rule, player segment or checked achievement can come from it.",
  one_period_only: "This board shows one period at a time.",
  too_large: "That is too much for one request.",
  bad_module: "This file doesn't work as a module. It has to be one JavaScript file that loads by itself, with a default export that judges moves, a function `room` that runs rooms, or both.",
  module_off: "This copy can't run a module yet. It needs Cloudflare's Workers Paid plan and a line in the settings of this copy.",
  module_no_room: "This file has no function `room`, so it can't run module rooms.",
  over_budget: "A spending limit is reached. Try again after midnight UTC, or ask an owner or an admin to raise it.",
  no_webhook: "This webhook or message is not there any more.",
  webhook_off: "This webhook is off. Turn it on, then send the message again.",
  not_for_children: "An app made for children cannot use some features. Turn them off first. A tournament that is open or running has to end first, or be cancelled, and a module room that is open has to end too. If the app is not made for children, change that in its profile.",
  privacy_link_missing: "Unique visitors need the address of your privacy notice. Add it first, and keep it while they are on.",
  share_used: "This part used up its share of what the app may write today. Scores still count. Try again tomorrow.",
  already_answered: "This message has an answer already, and it can have only one.",
  unknown_news: "This news is not there any more. It may have ended.",
  no_ai_checks: "This copy has no AI model, so nothing can be checked. Whoever runs it has to update it first.",
  check_unavailable: "The AI model didn't answer, so nothing was checked. Try again in a minute.",
  creation_changed: "This changed since you opened it. Here is how it is now, so look at it again.",
  unknown_creation: "There is no creation with this code. The maker or somebody in your studio may have deleted it.",
  part_off: "This is turned off now. Load the page again.",
  not_a_test_app: "Only a test app has a clock that you can move, and only it runs a simulation.",
};

export const isProblem = (value: unknown): value is Problem => typeof value === "object" && value !== null && "code" in value && "message" in value;

/** Sends the person to sign in, and back to this page after it. */
export const toSignIn = () => location.assign(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`);

/** The last answers, for 30 seconds and in memory only: a page that somebody comes back to shows at once, and reads again behind that. Any change empties it, because it can change every page. src/main.tsx turns it on. */
let kept: Map<string, { data: unknown; at: number }> | undefined;
let changes = 0;
const KEEP = 30_000;
export const keepAnswers = () => void (kept = new Map());
/** Only what a page shows. An address that a form starts from is never here: an old answer in it would write over what somebody else saved since. */
const SHOWN = /\/(stats|top|events|crashes|purchases|rooms|module-rooms|counts|overview|ops\/apps|ops\/people|ops\/studios|ops\/errors|ops\/usage|ops\/audit)(\?|$)/;
const keptOf = (path: string | null) => {
  const one = path === null ? undefined : kept?.get(path);
  return one && Date.now() - one.at < KEEP ? one.data : undefined;
};
const changed = () => ((changes += 1), kept?.clear());

/** One call to our own API. A file goes as it is, and everything else as JSON. It throws a Problem. */
export async function api<T>(path: string, { method = "GET", body, signal }: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  if (method !== "GET") changed(); // And once more at its end: a read in between can hold either.
  try {
    res = await fetch(path, { method, signal, headers: body === undefined || body instanceof Blob ? {} : { "Content-Type": "application/json" }, body: body === undefined || body instanceof Blob ? body : JSON.stringify(body) });
  } catch (error) {
    if (method !== "GET") changed(); // It may have arrived.
    if (signal?.aborted) throw error;
    throw OFFLINE;
  }
  const said = await res.json().catch(() => null);
  if (method !== "GET") changed();
  if (res.ok && said) return said as T;
  const { error, message, ...more } = said ?? {};
  const field = (more.issues as { message: string }[] | undefined)?.[0]?.message;
  // The desk has words of its own for a restore that stopped half way. They stay.
  const words = error === "closed_for_now" && message !== REASONS.closed_for_now ? undefined : WORDS[error];
  throw error ? { ...more, code: error, message: field ?? words ?? message ?? BROKEN.message } : BROKEN;
}

/** Where a page broke: the kind of error, the place in our own file and the pattern of the page. Never the words of the error, which can hold what was typed. Nothing when no file of ours is named, such as when one is gone after an update. */
export function brokenAt(error: unknown, path: string): BrokenPage | undefined {
  const { name = "", stack = "", message = "" } = error instanceof Error ? error : {};
  // The words of the error stand at the start of the stack, and could look like a file.
  const at = /\/([\w-]{1,60}\.js):(\d{1,7}):(\d{1,8})/.exec(stack.replace(message, ""));
  return at ? { page: pageOf(path), name: /^[A-Za-z]{1,40}$/.test(name) ? name : "Error", file: at[1]!, line: Number(at[2]), column: Number(at[3]) } : undefined;
}
/** Tells the owner of the copy. The server takes it only from somebody who is signed in. */
export const tellBroken = (error: unknown) => {
  const body = brokenAt(error, location.pathname);
  if (body) api("/api/broken", { method: "POST", body }).catch(() => {}); // The person can do nothing about it.
};

const IDLE = 10 * 60_000;
const IDLE_PACE = 60_000;
const INPUTS = ["keydown", "pointerdown", "pointermove", "wheel", "touchmove", "visibilitychange"];
/** What reads by a timer now. They share one listener for each kind of input. */
const readers = new Set<() => void>();
let touched = 0;
const isIdle = () => Date.now() - touched >= IDLE;
function onInput() {
  const back = isIdle();
  touched = Date.now();
  if (back) for (const read of readers) read();
}
/** Reads every so often. After 10 minutes without a person it reads once a minute, so that an app nobody looks at can sleep. The next input reads at once. */
export function follow(read: () => void, every: number) {
  if (!readers.size) {
    touched = Date.now();
    for (const kind of INPUTS) document.addEventListener(kind, onInput, { capture: true, passive: true });
  }
  let last = Date.now();
  const now = () => ((last = Date.now()), read());
  readers.add(now);
  const timer = setInterval(() => (every >= IDLE_PACE || !isIdle() || Date.now() - last >= IDLE_PACE) && now(), every);
  return () => {
    clearInterval(timer);
    readers.delete(now);
    if (!readers.size) for (const kind of INPUTS) document.removeEventListener(kind, onInput, { capture: true });
  };
}

/** Reads one address. The old data stays on screen while it reads again. `every` reads again after so many milliseconds, while the page is in view, and less often while nobody is there. */
export function useData<T>(path: string | null, every?: number) {
  const [state, setState] = useState<{ path: string | null; data?: T; problem?: Problem }>(() => ({ path, data: keptOf(path) as T | undefined }));
  const [turn, setTurn] = useState(0);
  const reading = useRef(false);
  const held = useRef<string>(null); // The address whose data is on the screen.
  const waiting = useRef<(() => void)[]>([]);
  const gone = useRef(false);
  /** Ends when the new answer is there, or when it failed. */
  const reload = useCallback(
    () =>
      new Promise<void>((done) => {
        if (gone.current) return done();
        waiting.current.push(done);
        setTurn((n) => n + 1);
      }),
    [],
  );
  const settle = () => {
    reading.current = false;
    for (const done of waiting.current.splice(0)) done();
  };
  useEffect(() => {
    if (!path) {
      // There is nothing to read any more, so whoever waits for the last read goes on. What was read before is old when its address comes back.
      setState((old) => (old.path === null ? old : { path: null }));
      held.current = null;
      return settle();
    }
    const stop = new AbortController();
    reading.current = true;
    const before = changes;
    api<T>(path, { signal: stop.signal })
      .then(
        (data) => {
          held.current = path;
          if (kept && kept.size > 100) kept.clear();
          if (before === changes && SHOWN.test(path)) kept?.set(path, { data, at: Date.now() });
          setState({ path, data });
        },
        (problem) => {
          if (stop.signal.aborted) return;
          kept?.delete(path);
          // With nothing on the screen nothing can be lost, so the person goes to sign in at once. A press or a background read never takes a form away. /connect has its own way there.
          if (problem.code === "signed_out" && held.current !== path && !location.pathname.startsWith("/connect")) toSignIn();
          setState((old) => ({ path, data: held.current === path ? old.data : undefined, problem }));
        },
      )
      .then(() => {
        if (stop.signal.aborted) return; // A newer read goes on, and ends for both.
        settle();
      });
    return () => stop.abort();
  }, [path, turn]);
  // Whoever saved and left the page still gets the message.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      settle();
    };
  }, []);
  useEffect(() => {
    if (!every) return;
    // A slow answer is waited for. A new read would stop it, and then none would ever arrive.
    return follow(() => document.visibilityState === "visible" && !reading.current && reload(), every);
  }, [every, reload]);
  const now: typeof state = state.path === path ? state : { path, data: keptOf(path) as T | undefined };
  return { data: now.data as T | undefined, problem: now.problem as Problem | undefined, reload };
}

/** What the message at the bottom says once an action went well. A function gets its result. `null`: the action says it itself, for example with an Undo, or it only reads and the page shows it. */
export type Says<A extends unknown[], T> = string | null | ((result: T, ...args: A) => string | undefined);
/** One action: it runs once at a time, says how it ended, and keeps its problem for the screen. Give `button` to the Button that starts it, and it shows how the try goes and ends. */
export function useAct<A extends unknown[], T>(run: (...args: A) => Promise<T>, says: Says<A, T>) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  const going = useRef(false);
  const act = async (...args: A) => {
    if (going.current) return;
    going.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await run(...args);
      const words = typeof says === "function" ? says(result, ...args) : says;
      if (words) tell(words);
      return result;
    } catch (error) {
      const problem = isProblem(error) ? error : BROKEN;
      setProblem(problem);
      tellFailure(problem.message);
    } finally {
      going.current = false;
      setBusy(false);
    }
  };
  return { act, busy, problem, button: { busy, failed: !!problem }, clear: () => setProblem(undefined) };
}

/**
 * Asks the server what a form would make, without saving, a moment after the person stops typing. So a page and the engine cannot disagree.
 * An empty `body` is a form that cannot be right yet, and is not asked about. The old answer stays while a new one is on its way.
 */
export function useCheck<T>(path: string, body: string) {
  const asked = useDeferredValue(body);
  const [said, setSaid] = useState<{ said?: T; wrong?: string; refused?: Problem }>({});
  useEffect(() => {
    if (!asked) return;
    const stop = new AbortController();
    const timer = setTimeout(() => {
      api<T>(path, { method: "POST", body: JSON.parse(asked), signal: stop.signal }).then(
        (said) => setSaid({ said }),
        (problem) => stop.signal.aborted || setSaid(isProblem(problem) ? { wrong: problem.message, refused: problem } : { wrong: "" }),
      );
    }, 250);
    return () => (clearTimeout(timer), stop.abort());
  }, [asked, path]);
  return said;
}

/** Gives the browser a file to save. Its address is freed late, because some browsers read it after the click. */
export function saveFile(parts: string[], type: string, name: string) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(parts, { type })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
/** Saves the answer of a POST as a file. The player's id goes in the body, so that no address holds it. */
export async function download(path: string, body: unknown, name: string) {
  saveFile([JSON.stringify(await api<object>(path, { method: "POST", body }), null, 2)], "application/json", name);
}
