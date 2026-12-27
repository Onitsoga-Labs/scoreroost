import { Hono } from "hono";
import { appObject } from "../app-object";
import { DAY, toNextHour } from "../app-object/day";
import type { Counted } from "../app-object/purchases";
import type { SaveOf } from "../app-object/saves";
import type { Refusal } from "../app-object/score";
import { applePurchase } from "../apple-purchase";
import { type App, isLive } from "../apps";
import { sealed } from "../auth";
import type { PurchasesOfApp } from "../contract";
import { askGoogle, tellGoogle } from "../google-purchase";
import { isFull, midnight, takeOne, visitorOf } from "../limit";
import { PURCHASES } from "../numbers";
import { markOutsideKey, outsideKeys, useOutsideKeys } from "../outside-keys";
import { publicKeysOf } from "../public-keys";
import { report } from "../report";
import { type PurchaseSent, playerId, purchaseSent } from "../schemas";
import { type Api, answer, json, object, read, refuse, toMidnight, under, upTo } from "../wire";
import { guestOf } from "./guests";

/*
 * Purchases at Apple and Google: app-object/purchases.ts. The store is asked here, so that no app's object waits for it.
 * The purchase is its own key, so these calls take no `Idempotency-Key`: the same one again gives nothing twice.
 */
export const serverPurchases = new Hono<Api>();
export const gamePurchases = new Hono<Api>();

/** Why a purchase could not be checked. The reference explains each. */
type Because = "no_key" | "key_refused" | "silent" | "too_many_wrong";
const silent = (because: Because): Refusal => ({ refused: "store_silent", because, retry_after: because === "too_many_wrong" ? toMidnight() : 300 });

/**
 * What a token from a game can take: a place of its player, and one of all guests that the game made, so that a flood of them cannot use up what the developer may ask Google.
 * `wrong`: Google does not know it. `waits`: nobody paid yet. That happens in honest games too, so it has more places, and none for a player who signed in.
 */
function placesOf(app: App, who: SaveOf) {
  if (!("holder" in who)) return { wrong: [], waits: [] };
  const { holder } = who;
  const player = typeof holder === "string" ? holder : holder.id;
  const signedIn = typeof holder !== "string" && "handle" in holder;
  const own = sealed(`${app.id} ${player}`);
  return {
    wrong: [{ name: `purchases wrong ${own}`, most: PURCHASES.wrong_a_day }, ...(signedIn ? [] : [{ name: `purchases wrong ${app.id}`, most: PURCHASES.wrong_guests_a_day }])],
    waits: signedIn ? [] : [{ name: `purchases waiting ${own}`, most: PURCHASES.waits_a_day }, { name: `purchases waiting ${app.id}`, most: PURCHASES.waits_guests_a_day }],
  };
}

/** One purchase from start to end: may this player send it, is it real, count it, and tell Google. What is refused is never confirmed at the store, so it is not lost. `root` is another one in the tests only. */
export async function takePurchase(env: Env, app: App, who: SaveOf, sent: PurchaseSent, root?: string): Promise<Refusal | Counted> {
  const game = "holder" in who;
  const store = appObject(env, app);
  const may = await store.beforePurchase(who, sent.store === "google" ? sent : undefined);
  if ("refused" in may) return may;
  if (game) {
    const id = typeof who.holder === "string" ? who.holder : who.holder.id;
    const wait = toNextHour(Date.now());
    if (!(await takeOne(`purchases ${sealed(`${app.id} ${id}`)}`, PURCHASES.sent_an_hour, Date.now() + wait * 1000))) return { refused: "slow_down", retry_after: wait };
  }

  let fact;
  let confirm: (() => Promise<string | null>) | undefined;
  if (sent.store === "apple") {
    fact = await applePurchase(sent.signed, root);
    if (!fact) return { refused: "bad_purchase" };
  } else {
    const places = placesOf(app, who);
    for (const { name, most } of [...places.wrong, ...places.waits]) if (await isFull(name, most)) return silent("too_many_wrong");
    const key = (await useOutsideKeys(env.DB, app.id, "google_purchases")).find(({ ids }) => ids.package === may.package);
    if (!key) return silent("no_key");
    const account = { email: key.ids.email!, private_key: key.secret };
    const said = await askGoogle(account, may.package!, sent.product, sent.token, may.kind!);
    if ("failed" in said) {
      const { failed } = said;
      if (failed === "wrong") {
        for (const { name, most } of places.wrong) await takeOne(name, most, midnight());
        return { refused: "bad_purchase" };
      }
      if (failed === "silent") return silent("silent");
      await markOutsideKey(env.DB, key.id, { wrong: failed });
      report({ event: "google_key_failed", app: app.id, cause: failed });
      return silent("key_refused");
    }
    ({ fact } = said);
    if (!(await isLive(env.DB, app.id))) return { refused: "closed_for_now" };
    if (fact.waits) for (const { name, most } of places.waits) await takeOne(name, most, midnight());
    if (key.wrong === "refused") await markOutsideKey(env.DB, key.id, { wrong: null });
    // These can be about the refunds, which need another right. So the hourly job asks for them again soon, after the apps that waited longer.
    else if (key.wrong === "no_access" || key.wrong === "unreachable")
      await env.DB.prepare("UPDATE outside_key SET state_json = json_set(state_json, '$.asked', ?1) WHERE id = ?2 AND state_json ->> '$.asked' > ?1").bind(Date.now() - DAY, key.id).run();
    if (!said.told)
      confirm = async () => {
        const not = await tellGoogle(account, said.fact);
        // The key may read purchases and not confirm them. That is a right of its own, and nobody but the developer can give it.
        const wrong = not === "no_access" ? "no_confirm" : not === "refused" ? not : key.wrong === "no_confirm" && !not ? null : undefined;
        if (wrong !== undefined) await markOutsideKey(env.DB, key.id, { wrong });
        return not;
      };
  }

  const count = (strangers: boolean) => store.countPurchase(who, fact, { isTest: app.test_of !== null, strangers }, app.room);
  let counted = await count(game);
  // The store confirmed it, so somebody paid. Some of these a day still count after games are stopped.
  if (game && "refused" in counted && counted.refused === "over_budget" && (await takeOne(`purchases late ${app.id}`, PURCHASES.late_a_day, midnight()))) counted = await count(false);
  if ("refused" in counted) {
    if (counted.refused === "over_budget" && (await takeOne(`purchases held ${app.id}`, 1, midnight()))) report({ event: "purchase_held_back", app: app.id });
    return counted;
  }
  if (!confirm) return { ...counted, finish: true };
  const not = await confirm();
  if (not) report({ event: "purchase_unconfirmed", app: app.id, cause: not });
  return { ...counted, finish: !not };
}

const large = upTo(PURCHASES.sent_kb * 1024);

serverPurchases.post("/players/:id/purchases", large, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const sent = read(c, purchaseSent, await json(c));
  return "no" in sent ? sent.no : answer(c, await takePurchase(c.env, c.var.app, { id: id.ok }, sent.ok));
});

serverPurchases.get("/players/:id/purchases", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).purchases(id.ok));
});

gamePurchases.post("/:key/purchases", large, async (c) => {
  // As for new players: a whole IPv6 site counts as one.
  if (!(await under(c.env.LIMIT_OPEN, `purchase ${c.var.app.id} ${visitorOf(c.req.raw, 48)}`))) return refuse(c, "slow_down");
  const who = await guestOf(c, "purchases");
  if ("no" in who) return who.no;
  const sent = read(c, purchaseSent, await json(c));
  return "no" in sent ? sent.no : answer(c, await takePurchase(c.env, c.var.app, { holder: who.who }, sent.ok));
});

/** The state of Google's key of this app, or null. Never the key. */
export async function googleKeyOf(db: D1Database, app: App) {
  const key = (await outsideKeys(db, app.workspace, app.id)).find(({ kind }) => kind === "google_purchases");
  return key ? { package: key.ids.package!, wrong: key.wrong } : null;
}

/** What the page of the app shows. */
export async function purchasesOfApp(env: Env, app: App): Promise<PurchasesOfApp> {
  const [said, google_key, keys] = await Promise.all([appObject(env, app).purchasePage(), googleKeyOf(env.DB, app), publicKeysOf(env.DB, app)]);
  const live = keys.find(({ revoked }) => revoked === null);
  return { ...said, google_key, apple_address: live ? `${env.AUTH_ORIGIN}/v1/public/${live.key}/purchases/apple` : null };
}
