import type { PushTested } from "../contract";
import type { Room } from "../guard";
import { markOutsideKey } from "../outside-keys";
import { type Call, type PushKey, type Ring, type Said, isDevice, pushKeys, sendAll } from "../push";
import { report } from "../report";
import type { PushDevice } from "../schemas";
import { HOUR, MINUTE } from "./day";
import { Tally, devicesOf, hold, isKept, keyOf, planRound, pushDue, pushOf, restsOf, setRests, settleRound, wakeKey, whoIs } from "./push";
import type { Refusal } from "./score";
import { type Store, numberOf } from "./store";

/** What the object of an app does for push outside itself: it reads the keys in D1, makes the calls, and says when a key is refused. Only app-object.ts loads this file. */

const ROUND = 40; // Calls of one round. A crash in the middle loses these at most.
const MORE = 20_000; // So long the paid plan goes on with rounds in one wake.
const TESTS = 20; // An hour, for one app.

/** The keys that this app rings with now. That of browsers stays stored while they are off. */
const keysOf = async (env: Env, app: string, store: Store) => (await pushKeys(env.DB, app)).filter(({ channel }) => channel !== "web" || pushOf(store)?.web);

/** What must be right about a device before the object writes it down: its form, and a key that can ring it. Gives the name of its app. */
export async function appOfDevice(env: Env, app: string, store: Store, sent: PushDevice): Promise<{ app: string } | Refusal> {
  if (!(await isDevice(sent))) return { refused: "bad_push_address" };
  const keys = await keysOf(env, app, store);
  const name = sent.channel === "web" ? keys.find(({ channel }) => channel === "web")?.id : sent.app;
  return name !== undefined && keyOf(keys, { channel: sent.channel, app: name }) ? { app: name } : { refused: "unknown_push_app" };
}

/**
 * Rings on the devices, in the alarm. It takes each call to the outside from `calls` before it makes it. `gone`: after an await it asks this, and stops when the app was emptied meanwhile.
 * A round takes its lines from the tables, makes the calls, and writes down what became of them. So a crash rings nobody twice. Says how many moved on.
 */
export async function sendPush(env: Env, app: string, store: Store, calls: { left: number }, room: Room | null, gone: () => boolean): Promise<number> {
  const woke = Date.now();
  let moved = 0;
  for (let round = 0; !round || (room?.plan === "paid" && Date.now() < woke + MORE); round++) {
    const now = Date.now();
    if (calls.left < 1 || (pushDue(store, now) ?? Infinity) > now) break;
    if (!store.room) return hold(store, now + MINUTE), moved; // Nobody knows what the app may use.
    const [live, keys] = await Promise.all([env.DB.prepare("SELECT 1 FROM app JOIN workspace w ON w.id = app.workspace WHERE app.id = ? AND status = 'live' AND frozen IS NULL").bind(app).first(), keysOf(env, app, store)]);
    if (gone()) return moved;
    if (!live) return hold(store, now + HOUR), moved;
    if (!pushOf(store)) return moved;
    const { jobs, moved: did } = store.change(store.now(), () => planRound(store, keys, Math.min(ROUND, calls.left), now), "messages");
    moved += did;
    if (!jobs.length) {
      if (!did) break;
      continue;
    }
    const all = jobs.flatMap((job) => job.calls);
    const said = await sendAll(all, { db: env.DB, app, origin: store.origin, take: () => calls.left >= 1 && !!calls.left--, gone });
    if (gone()) return moved;
    const { wrong, down } = store.change(store.now(), () => settleRound(store, jobs, said, Date.now() - now, room, Date.now()), "messages");
    for (const { channel, reason } of down) report({ event: "push_channel_down", app, name: reason, message: `The channel is ${channel}.` });
    for (const [id, reason] of wrong) report({ event: "push_key_refused", app, name: reason, message: `The channel is ${keys.find((key) => key.id === id)!.channel}.` });
    await noteKeys(env, keys, wrong, all, said);
    if (gone()) return moved;
  }
  return moved;
}

/** Shows the developer that a key is refused, and takes the word back when it works again. */
async function noteKeys(env: Env, keys: PushKey[], wrong: Map<string, string>, calls: Call[], said: Said[]) {
  for (const key of keys) {
    const reason = wrong.get(key.id);
    if (reason !== undefined) await markOutsideKey(env.DB, key.id, { wrong: reason });
    else if (key.wrong !== null && calls.some((call, i) => call.key.id === key.id && said[i]!.is === "sent")) await markOutsideKey(env.DB, key.id, { wrong: null });
  }
}

/** Rings at once on the devices of one player, with a text of ours, so that the developer sees what Apple or Google says. `group` is the channel on Android: without it the test sounds and shows as the default one does, and not as their messages. */
export async function testPush(env: Env, app: string, store: Store, id: string, device: string | undefined, group: string | null, gone: () => boolean): Promise<Refusal | PushTested> {
  if (!pushOf(store)) return { refused: "part_off", part: "push" };
  const player = numberOf(store, id);
  if (player === undefined) return { refused: "no_player" };
  const who = whoIs(store, player);
  if (who?.restricted || isKept(store, player)) return { refused: "player_restricted" };
  if (who?.push !== 1) return { results: [] };
  const [now, hour] = [Date.now(), Math.floor(Date.now() / HOUR)];
  const rests = restsOf(store);
  const n = rests.tests?.[0] === hour ? rests.tests[1] : 0;
  if (n >= TESTS) return { refused: "slow_down", retry_after: Math.ceil(((hour + 1) * HOUR - now) / 1000) };
  store.change(store.now(), () => setRests(store, { ...rests, tests: [hour, n + 1] }), "messages");
  const keys = await keysOf(env, app, store);
  if (gone()) return { results: [] };
  const all = devicesOf(store, player).filter((one) => device === undefined || one.id === device).map((one) => ({ device: one, key: keyOf(keys, one) }));
  const ring: Ring = { title: "Test", text: "Push works on this device.", picture: null, icon: null, group, sound: true, badge: null, tag: "test", ends: now + HOUR, calm: false, about: { kind: "test" }, data: null, opens: pushOf(store)?.web_open ?? null };
  const calls = all.flatMap(({ device, key }) => (key ? [{ device, key, ring }] : []));
  const said = await sendAll(calls, { db: env.DB, app, origin: store.origin, take: () => true, gone });
  if (gone()) return { results: [] };
  store.change(store.now(), () => {
    const tally = new Tally();
    for (const [i, { is }] of said.entries()) {
      if (is === "gone" || is === "refused") store.all("DELETE FROM receiver WHERE player = ? AND id = ?", player, calls[i]!.device.id);
      tally.add("test", is === "sent" ? "sent" : "failed");
    }
    for (const id of new Set(calls.flatMap(({ key }, i) => (said[i]!.is === "sent" ? [key.id] : [])))) wakeKey(store, id, Date.now());
    tally.write(store);
    store.awake(Date.now() - now);
  }, "messages");
  const wrong = new Map(said.flatMap((one, i) => (one.is === "key" && one.after === undefined ? [[calls[i]!.key.id, one.reason] as const] : [])));
  await noteKeys(env, keys, wrong, calls, said);
  return {
    results: all.map(({ device: { id, channel }, key }) => {
      const at = calls.findIndex((one) => one.device.id === id);
      return key ? { id, channel, status: said[at]!.status, reason: said[at]!.reason } : { id, channel, status: 0, reason: "no_key" };
    }),
  };
}
