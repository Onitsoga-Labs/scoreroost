import { type ReactNode, useEffect, useId, useState } from "react";
import { useNavigate } from "react-router";
import { Ask, Button, Icon } from "./ui";

/* What somebody changed and did not save yet. The button to save stays in view, and nobody leaves by mistake. */

const open = new Set<string>();
const stay = (e: BeforeUnloadEvent) => e.preventDefault();
/** Says that a form has changes that are not saved. */
export function useUnsaved(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    if (!open.size) addEventListener("beforeunload", stay);
    open.add(id);
    return () => {
      open.delete(id);
      if (!open.size) removeEventListener("beforeunload", stay);
    };
  }, [dirty, id]);
}

/** The foot of a form. While something is not saved it says so, and stays at the bottom of the window. `onUndo` puts back what is saved. */
export function SaveRow({ dirty, busy, failed, disabled, onUndo, children }: { dirty: boolean; busy: boolean; failed: boolean; disabled?: boolean; onUndo?: () => void; children: ReactNode }) {
  useUnsaved(dirty);
  // The row appears at the bottom of the window, so the field that somebody types in moves above it (scroll-padding in views.css).
  useEffect(() => void (dirty && document.activeElement?.matches("input, textarea") && document.activeElement.scrollIntoView({ block: "nearest" })), [dirty]);
  return (
    <div className="save-row" data-unsaved={dirty || undefined}>
      <Button type="submit" kind="main" busy={busy} failed={failed} disabled={disabled || !dirty}>{children}</Button>
      {dirty && onUndo && <Button kind="plain" onClick={onUndo} disabled={busy}>Undo the changes</Button>}
      <span className="quiet small" role="status">{dirty && <><Icon name="pencil-simple" /> Not saved yet</>}</span>
    </div>
  );
}

/** What is not saved may go: the person said so, or is signed out. */
export const forgetChanges = () => (open.clear(), removeEventListener("beforeunload", stay));
type To = string | (() => void);
let ask: ((to: To) => void) | undefined;
/** Asks before somebody goes to `to`, an address of ours, or before something runs that leaves the page, when something is not saved. True: go. A place on the same page needs no question. shortcut: the browser's own way back does not ask, until the router is one that can hold it. */
export function mayLeave(to: To) {
  const there = typeof to === "string" && new URL(to, location.href);
  if (!open.size || !ask || (there && there.pathname + there.search === location.pathname + location.search)) return true;
  ask(to);
  return false;
}

/** The question. One for the whole frame of the app. */
export function Leaving() {
  const go = useNavigate();
  const [to, setTo] = useState<To>();
  useEffect(() => {
    ask = (to) => setTo(() => to);
    const press = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
      if (!link || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || link.target || link.download || link.origin !== location.origin || mayLeave(link.pathname + link.search + link.hash)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("click", press, true);
    return () => {
      ask = undefined;
      document.removeEventListener("click", press, true);
    };
  }, []);
  if (to === undefined) return null;
  return (
    <Ask title="Leave without saving?" yes="Leave" onNo={() => setTo(undefined)} onYes={() => (setTo(undefined), typeof to === "function") ? to() : (forgetChanges(), to.startsWith("/app") || to.startsWith("/ops") ? go(to) : location.assign(to))}>
      <p>You changed something on this page. It is lost when you leave.</p>
    </Ask>
  );
}
