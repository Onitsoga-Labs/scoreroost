import type { Context } from "hono";
import { appObject } from "./app-object";
import { dateOf } from "./app-object/store";
import type { App } from "./apps";
import { report } from "./report";

/**
 * How much each secret key read, listed, wrote and deleted on each day, and how many calls it had no right to, so that a developer can say what a stolen one did. The counts are in the app's own object, `key_day`. No player and no address is in it.
 * A line in the object for each call would cost more than the call. So one Worker holds counts back once it has sent many: what it holds is never more than a hundredth of what it sent.
 * When the Worker ends, that hundredth is lost. So the first 100 calls of a kind are exact, and after them a count can be 1 percent too low.
 */
export type KeyKind = "reads" | "lists" | "writes" | "deletions" | "refused";
const held = new Map<string, { sent: number; more: number }>();
let day = "";

/** Counts one call that was answered, or one that the kind of the key does not open. It never fails the call. */
export function countKey(c: Pick<Context<{ Bindings: Env }>, "env" | "req" | "executionCtx">, app: App, call: { writes?: true; lists?: true }, refused = false) {
  const kind: KeyKind = refused ? "refused" : c.req.method === "DELETE" ? "deletions" : call.writes ? "writes" : call.lists ? "lists" : "reads";
  const today = dateOf(Date.now());
  if (day !== today) held.clear();
  day = today;
  const name = `${app.id} ${app.key} ${kind}`;
  const count = held.get(name) ?? { sent: 0, more: 0 };
  held.set(name, count);
  count.more++;
  if (count.more * 100 < count.sent) return;
  const { more } = count;
  count.sent += more;
  count.more = 0;
  c.executionCtx.waitUntil(
    appObject(c.env, app)
      .countKey(today, app.key!, kind, more)
      .catch((error: Error) => report({ event: "key_not_counted", app: app.id, name: error.name })),
  );
}
