import { appObject } from "./app-object";
import { DAY, HOUR } from "./app-object/day";
import type { News } from "./app-object/purchases";
import type { Refusal } from "./app-object/score";
import { APP, type App, isLive, placed } from "./apps";
import { appleNews } from "./apple-purchase";
import { askGoogle, refundsAtGoogle } from "./google-purchase";
import { markOutsideKey, useOutsideKeys } from "./outside-keys";
import { report } from "./report";

/** What the stores tell after a purchase: Apple sends it to our address, and Google is asked once a day for each app. */

/** One piece of news from Apple. It is good only with Apple's signature, so nobody else can take anything away. `root` is another one in the tests only. */
export async function newsFromApple(env: Env, app: App, signed: string, root?: string): Promise<Refusal | { changed: number }> {
  const news = await appleNews(signed, root);
  if (!news) return { refused: "bad_purchase" };
  const object = appObject(env, app);
  // A purchase that is here was checked when it counted. So its news passes also when the setting is off or does not name the app any more.
  const said = news.what && news.fact ? await object.purchaseNews([{ ...news.fact, what: news.what, at: news.fact.refunded ?? news.fact.said }], app.test_of !== null, app.room) : { changed: 0 };
  if ("refused" in said || said.changed) return said;
  // A test from App Store Connect names the app too, so a wrong address or setup shows there.
  const settings = await object.purchaseSettings();
  if (!settings) return { refused: "part_off", part: "purchases" };
  return news.app !== null && settings.apple.includes(news.app) ? said : { refused: "other_store_app" };
}

const KEYS = 10; // Of one run.
const PAGES = 3;
const EACH = 1 + PAGES; // Calls to the outside that every app of a run can count on: one for a token, and its pages.
const CALLS = KEYS * EACH; // Of one run. A free copy has 50.
const BACK = 29 * DAY; // Google goes 30 days back. A list that takes some hours, or waits for a full day to end, keeps its start.

/** `asked`: when we last asked. `asked_to`: until when the app has every refund. `from`, `to` and `next`: a list that was too long for one run. Its next page belongs to the same question. */
type State = { asked?: number; asked_to?: number; from?: number; to?: number; next?: string };

/**
 * Asks Google for the refunds of the apps that were not asked about for a day. What the app did not take is asked for again, so nothing is skipped, and the same refund twice does nothing.
 * It says how much it did in numbers only.
 */
export async function askForRefunds(env: Env, now: number): Promise<string> {
  const { results } = await env.DB.prepare(
    `SELECT ${APP} FROM app JOIN (SELECT app AS of, state_json AS state FROM outside_key WHERE kind = 'google_purchases') k ON k.of = app.id
     WHERE status = 'live' AND ifnull(k.state ->> '$.asked', 0) <= ? ORDER BY ifnull(k.state ->> '$.asked', 0), id LIMIT ${KEYS}`,
  ).bind(now - DAY).all<App & { guards: string }>();
  const failed: unknown[] = [];
  let [apps, taken, refused, asked] = [0, 0, 0, 0];
  for (const [i, row] of results.entries()) {
    /** How many calls this app still has. What the apps before it left is for it too. */
    const left = () => CALLS - asked - EACH * (results.length - 1 - i);
    const app = placed(row);
    const soon = now - DAY + HOUR / 2; // In the next hour, after those who waited longer.
    /** For an app that could not be asked now. All else of its state stays. Without this, a few such apps would stand first in each run and keep the others out. */
    const later = () => env.DB.prepare("UPDATE outside_key SET state_json = json_set(ifnull(state_json, '{}'), '$.asked', ?) WHERE app = ? AND kind = 'google_purchases'").bind(soon, app.id).run();
    try {
      const [key] = await useOutsideKeys(env.DB, app.id, "google_purchases");
      if (!key) {
        await later(); // This copy cannot open it.
        continue;
      }
      const account = { email: key.ids.email!, private_key: key.secret };
      asked++; // For the token.
      const state = JSON.parse(key.state ?? "{}") as State;
      let was = key.state;
      /** False: somebody typed in a new key, or another run is at work. */
      const keep = async (next: State, wrong?: string | null) => {
        const done = await markOutsideKey(env.DB, key.id, { state: next, wrong, was });
        was = JSON.stringify(next);
        return done;
      };
      // A new key can stand in the place of one that was removed, so its first question goes as far back as Google does. A refund that we know already changes nothing.
      const { from, to } = state.next ? (state as Required<State>) : { from: Math.max(state.asked_to ?? 0, now - BACK), to: now };
      const unproven = key.wrong === "no_confirm"; // This list says nothing about the right to confirm, so only a confirmation takes that away.
      let { next } = state;
      for (let page = 1; ; page++) {
        asked++;
        const said = await refundsAtGoogle(account, key.ids.package!, from, to, next);
        if ("failed" in said) {
          refused++;
          const { failed: why } = said;
          // Google forgot where the list went on, so it starts again tomorrow.
          await keep({ asked: now, asked_to: state.asked_to }, why === "refused" || why === "no_access" ? why : unproven ? undefined : "unreachable");
          if (why === "refused" || why === "no_access") report({ event: "google_key_failed", app: app.id, cause: why });
          break;
        }
        // All periods of a subscription share one token, so a refund of an old one says nothing about the one that is paid now.
        const object = appObject(env, app);
        const [runs, stays, waits] = [[] as News[], new Set<string>(), new Set<string>()];
        for (const { id, product } of await object.refundsToAsk(said.refunds)) {
          const now = left() > 0 && (asked++, await askGoogle(account, key.ids.package!, product, id, "subscription"));
          if (!now || ("failed" in now && now.failed !== "wrong")) waits.add(id);
          else if (!("failed" in now) && now.fact.ends! > now.fact.said) {
            stays.add(id);
            runs.push({ ...now.fact, what: "renewed", at: now.fact.said });
          }
        }
        // Google can be slow, and a restore may have begun.
        const live = await isLive(env.DB, app.id);
        // Google's word on those that run is kept, so when the same page comes again nobody asks about them twice.
        const known = live && (await object.purchaseNews(runs, app.test_of !== null, app.room));
        const answer = known && !("refused" in known) && (await object.purchaseNews(said.refunds.filter(({ id }) => !waits.has(id) && !stays.has(id)).map(({ id, at }) => ({ what: "refunded" as const, store: "google" as const, id, at, said: at })), app.test_of !== null, app.room));
        if (answer && !("refused" in answer)) taken += answer.changed;
        // It is closed, its day is full, or Google did not say all. Nothing is moved on, and the same page comes again in the next hour.
        if (!answer || "refused" in answer || waits.size) {
          await later();
          break;
        }
        ({ next } = said);
        if (!next) {
          await keep({ asked: now, asked_to: to }, unproven ? undefined : null);
          apps++;
          break;
        }
        if (!(await keep({ asked: soon, asked_to: state.asked_to, from, to, next }, unproven ? undefined : null)) || page >= PAGES || left() < 1) break;
      }
    } catch (error) {
      failed.push(error); // One app does not keep the others waiting.
      await later().catch((more) => failed.push(more));
    }
  }
  if (failed.length) throw failed[0];
  return `${apps} apps asked, ${taken} refunds taken back, ${refused} failed`;
}
