import { useSyncExternalStore } from "react";

/* The one short message at the bottom of a page (`Teller` in ui.tsx). Every action says there how it ended: `useAct` in api.ts asks for the words. */

/** `is`: whether it went well. `action` is one thing to press, such as Undo. */
export type Told = { text: string; is: "good" | "bad"; action?: { label: string; run: () => void }; n: number };
let now: Told | undefined;
const watchers = new Set<() => void>();
const set = (next: Told | undefined) => {
  now = next;
  for (const look of watchers) look();
};
let n = 0;
export const tell = (text: string, action?: Told["action"], is: Told["is"] = "good") => set({ text, is, action, n: ++n });
/** The same for what went wrong. */
export const tellProblem = ({ message }: { message: string }) => tell(message, undefined, "bad");
/** Takes this message away, and not a newer one. */
export const endTold = (mine: Told) => void (now === mine && set(undefined));
/** An Undo belongs to its page, and acts on what stands there. */
export const leavePage = () => void (now?.action && set(undefined));
export const useTold = () => useSyncExternalStore((look) => (watchers.add(look), () => void watchers.delete(look)), () => now, () => undefined);

const seen = (it: Element) => {
  const { top, bottom, height } = it.getBoundingClientRect();
  return height > 0 && bottom > 0 && top < innerHeight;
};
/** A failure stands beside its button. When nobody can see it there, the message says it too. */
export const tellFailure = (text: string) =>
  globalThis.requestAnimationFrame?.(() => requestAnimationFrame(() => [...document.querySelectorAll('[role="alert"]')].some(seen) || tellProblem({ message: text })));
