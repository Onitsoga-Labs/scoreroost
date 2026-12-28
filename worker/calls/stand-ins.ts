import { Hono } from "hono";
import { askToLeave } from "../ask-rules";
import { STAND_INS } from "../numbers";
import { askModuleToLeave } from "../rules-module";
import { againstRoom, gameStandIn, houseName, houseStandIn, playerId, ruleKey, serverStandIn } from "../schemas";
import { type Api, answer, json, keyOf, object, read, refuse, small, upTo } from "../wire";
import { guestOf } from "./guests";
import { moduleIn } from "./rules-module";

/*
 * What players leave behind for others to play against: app-object/stand-ins.ts. worker/v1.ts and worker/public.ts mount these, each behind its gate.
 */
export const serverStandIns = new Hono<Api>();
export const gameStandIns = new Hono<Api>();
const COUNTED = "rooms"; // As the calls of rooms.
const whole = upTo(STAND_INS.bytes.data + 4 * 1024);

serverStandIns.put("/players/:id/stand-ins/:kind", whole, async (c) => {
  const [id, kind, body] = [read(c, playerId, c.req.param("id")), read(c, ruleKey, c.req.param("kind")), read(c, serverStandIn, await json(c))];
  if ("no" in id) return id.no;
  if ("no" in kind) return kind.no;
  if ("no" in body) return body.no;
  const { yes: _, ...left } = body.ok;
  return answer(c, await object(c).leaveBehind({ id: id.ok }, kind.ok, left, c.var.app.room));
});

serverStandIns.delete("/players/:id/stand-ins/:kind", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).takeBack({ id: id.ok }, c.req.param("kind")));
});

serverStandIns.get("/stand-ins/:kind", async (c) => answer(c, await object(c).listHouse(c.req.param("kind"))));

serverStandIns.put("/stand-ins/:kind/:name", whole, async (c) => {
  const at = read(c, houseName, c.req.param());
  if ("no" in at) return at.no;
  const body = read(c, houseStandIn, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).leaveHouse(at.ok.kind, at.ok.name, body.ok, c.var.app.room));
});

serverStandIns.delete("/stand-ins/:kind/:name", async (c) => answer(c, await object(c).dropHouse(c.req.param("kind"), c.req.param("name"))));

gameStandIns.get("/:key/stand-ins/:kind", async (c) => {
  const who = await guestOf(c, COUNTED);
  return "no" in who ? who.no : answer(c, await object(c).offer(who.who, c.req.param("kind")));
});

gameStandIns.put("/:key/stand-ins/:kind", whole, async (c) => {
  const who = await guestOf(c, COUNTED);
  if ("no" in who) return who.no;
  const kind = read(c, ruleKey, c.req.param("kind"));
  if ("no" in kind) return kind.no;
  const body = read(c, gameStandIn, await json(c));
  if ("no" in body) return body.no;
  const holder = { holder: who.who };
  const may = await object(c).mayLeave(holder, kind.ok);
  if ("refused" in may) return answer(c, may);
  const { module, hook } = may;
  if (!module && !hook) return refuse(c, "rules_missing");
  // A game can send anything, so the developer's own rules look at it first.
  const { data, card } = body.ok;
  const question = { kind: kind.ok, now: Date.now(), data, card };
  const said = await (module ? askModuleToLeave(c.env, moduleIn(c, module), question) : askToLeave(c.env, c.var.app.id, hook!, question));
  if ("because" in said) {
    const told = module ? object(c).moduleFailed(module, said.because) : object(c).rulesFailed(hook!.id, { at: new Date().toISOString(), ...said });
    c.executionCtx.waitUntil(Promise.resolve(told).catch(() => {}));
    return answer(c, { refused: "rules_silent", retry_after: 60 });
  }
  if ("no" in said.answer) return answer(c, { refused: "stand_in_refused", because: said.answer.no });
  return answer(c, await object(c).leaveBehind(holder, kind.ok, { data: said.answer.data ?? data, card: said.answer.card ?? card }, c.var.app.room, may.asked));
});

// A no: no share and no count stops it.
gameStandIns.delete("/:key/stand-ins/:kind", async (c) => {
  const who = await guestOf(c, null);
  return "no" in who ? who.no : answer(c, await object(c).takeBack({ holder: who.who }, c.req.param("kind")));
});

gameStandIns.post("/:key/rooms/against", small, async (c) => {
  const who = await guestOf(c, COUNTED);
  if ("no" in who) return who.no;
  const key = c.req.header("Idempotency-Key") === undefined ? { ok: null } : keyOf(c);
  if ("no" in key) return key.no;
  const body = read(c, againstRoom, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).against(who.who, body.ok, key.ok, c.var.app.room));
});
