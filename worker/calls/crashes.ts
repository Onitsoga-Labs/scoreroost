import { type Context, Hono } from "hono";
import { appObject } from "../app-object";
import { reportsAnHour } from "../app-object/crash";
import { DAY, HOUR } from "../app-object/day";
import type { App } from "../apps";
import { visitorOf } from "../limit";
import { CRASHES } from "../numbers";
import { type CrashMark, crashId, crashList, crashMark, gameCrash } from "../schemas";
import { type Api, answer, json, object, read, refuse, small, under, upTo } from "../wire";

/* Crash reports and the results of A/B tests, for the developer's server: app-object/crash.ts and experiment.ts. worker/v1.ts mounts them behind its gate. */
export const serverHealth = new Hono<Api>();

serverHealth.get("/crashes", async (c) => {
  const asked = read(c, crashList, c.req.query());
  return "no" in asked ? asked.no : answer(c, await object(c).crashes(asked.ok.state));
});

serverHealth.get("/crashes/:crash", async (c) => {
  const id = read(c, crashId, c.req.param("crash"));
  return "no" in id ? id.no : answer(c, await object(c).crash(id.ok));
});

serverHealth.put("/crashes/:crash", small, async (c) => {
  const id = read(c, crashId, c.req.param("crash"));
  if ("no" in id) return id.no;
  const body = read(c, crashMark, await json(c));
  if ("no" in body) return body.no;
  return cannotFix(c, id.ok, body.ok) ?? answer(c, await object(c).markCrash(id.ok, body.ok, c.var.app.room));
});

serverHealth.get("/experiments", async (c) => answer(c, await object(c).experiments()));

/** `other` is many crashes, so no version fixes it. The object refuses it too, without the words. */
export const cannotFix = (c: Context, id: string, sent: CrashMark) =>
  id === "other" && sent.state === "fixed" ? refuse(c, "bad_request", { issues: [{ field: "state", message: "`other` stands for many crashes. Send `ignored` or `open`." }] }) : null;

/** The one call of a game. worker/public.ts mounts it behind its gate. */
export const gameCrashes = new Hono<{ Bindings: Env; Variables: { app: App; children: boolean } }>();

/** Until when the object of an app wants no report, as this isolate heard it last. */
const rests = new Map<string, number>();
/** What one address sent to one app: reports of this hour and new crashes of this day. The address stays in this memory and goes nowhere else. Another isolate counts anew. */
type Sender = { hour: number; sent: number; day: number; fresh: number };
const senders = new Map<string, Sender>();
/** Forgets all of them when there are too many. */
const keep = <Value>(map: Map<string, Value>, most: number, key: string, value: Value) => {
  if (map.size >= most) map.clear();
  map.set(key, value);
};

/** The answer is the same when a limit dropped the report, so that nobody learns where one is. */
gameCrashes.post("/:key/crashes", upTo(CRASHES.bytes), async (c) => {
  const body = read(c, gameCrash, await json(c));
  if ("no" in body) return body.no;
  const { app } = c.var;
  const done = () => c.body(null, 204);
  // As for opens: these signals are a no, and in an app made for children nobody can say yes.
  if (c.var.children || c.req.header("DNT") === "1" || c.req.header("Sec-GPC") === "1") return done();
  const visitor = `${app.id} ${visitorOf(c.req.raw, 48)}`;
  if (!(await under(c.env.LIMIT_OPEN, `crash ${visitor}`)) || !(await under(c.env.LIMIT_PUBLIC, `${app.id} crashes`))) return done();

  const now = Date.now();
  if ((rests.get(app.id) ?? 0) > now) return done();
  // The developer of a test app tries many crashes from one address.
  const sender = app.test_of === null ? senderOf(visitor, now) : null;
  if (sender && sender.sent >= Math.min(CRASHES.visitor.hour, Math.floor(reportsAnHour(app.room) / CRASHES.visitor.part))) return done();
  if (sender) sender.sent++; // Before the call, so that many at once count too.
  const fresh = !sender || sender.fresh < CRASHES.visitor.fresh;
  if (sender && fresh) sender.fresh++; // The same.
  const day = sender?.day;
  const said = await appObject(c.env, app).addCrash(body.ok, fresh, app.room);
  if (sender && fresh && sender.day === day && !("made" in said && said.made)) sender.fresh--; // It was no new one.
  if ("refused" in said) {
    if (sender) sender.sent--; // Whoever turns the part on after a first try starts from zero.
    return answer(c, said);
  }
  if ("rest" in said) keep(rests, 1000, app.id, now + said.rest * 1000);
  return done();
});

function senderOf(visitor: string, now: number): Sender {
  const [hour, day] = [Math.floor(now / HOUR), Math.floor(now / DAY)];
  const known = senders.get(visitor);
  if (!known) {
    const made = { hour, sent: 0, day, fresh: 0 };
    keep(senders, 10_000, visitor, made);
    return made;
  }
  if (known.hour !== hour) Object.assign(known, { hour, sent: 0 });
  if (known.day !== day) Object.assign(known, { day, fresh: 0 });
  return known;
}
