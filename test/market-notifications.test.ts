import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { build, fileOf } from "../scripts/site";
import { BEGIN, type Evening, LIMITS, MESSAGES, STARTS, TO, WARN, clock, eveningOf, heardOf, isRefused, saysOf } from "../site/market/evening";
import { tell } from "../worker/app-object/inbox";
import { invite } from "../worker/app-object/play-invites";
import { pushStats, readPush } from "../worker/app-object/push";
import { USUAL_PUSH } from "../worker/messages";
import { INVITES } from "../worker/numbers";
import { newsInput, pushDevice, setup } from "../worker/schemas";
import { LOTS, type Inside, browserAt, outside, withPush } from "./push-tools";
import { befriend } from "./social";

/* /notifications says in the browser what rings in one evening. Here the engine plays the same one, with the same six messages in the same order. */

const MINUTE = 60_000;
const SUNDAY = Date.parse("2027-01-10T00:00:00Z"); // The weekly board closes at its end.
const moment = (at: number) => void vi.setSystemTime(SUNDAY + at * MINUTE);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: SUNDAY - 14 * 1440 * MINUTE }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const page = build(undefined, true)[fileOf("/notifications")]!;
const text = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const sample = (what: string) => JSON.parse(text(new RegExp(`<figcaption>${what}[^<]*</figcaption><pre[^>]*>([\\s\\S]*?)</pre>`).exec(page)![1]!));
const words = text(page);

/** The trigger of each message, in the order of the list that the page has. */
const ON = { streak_ends: ["streak.ends", "daily"], your_turn: ["room", "your_turn"], invite: ["invite"], passed: ["friend.passed", "week"], closed: ["period.closed", "week"], energy: ["counter.full", "energy"] } as const;
const templates = MESSAGES.toSorted((a, b) => a.rank - b.rank).map(({ key, title }) => ({ key, on: ON[key][0], ...(ON[key][1] && { of: ON[key][1] }), to: ["inbox", "push"], title, text: "Have a look.", ...(["invite", "passed"].includes(key) && { friend: "A friend" }) }));
const more = {
  boards: [{ key: "week", title: "Week", mode: "best", period: "week" }],
  streaks: [{ key: "daily", title: "Daily puzzle", on: "puzzle_done", warn_before: WARN }],
  counters: [{ key: "energy", title: "Energy", start: 5, least: 0, most: 5, refill: { amount: 1, every_seconds: 3000 } }],
  rules: [{ key: "use", title: "Use", on: "use", do: [{ add: "energy", amount: -1 }] }],
  friends: "codes",
  invites: {},
};
const quietOf = (from: number) => ({ from: clock(from), to: USUAL_PUSH.quiet.to });

/** Plays the evening. Says when each message rang, and which ones came to the inbox. */
async function played({ from, aDay, yes }: Evening, before?: (at: Inside) => Promise<void>) {
  return withPush(async (inside) => {
    const { app, store, score, device, number } = inside;
    outside();
    const act = (player: string, name: string) => score(player, 1, { scores: [], actions: [{ name, amount: 1 }] });
    await before?.(inside);
    for (let day = 12; day >= 1; day--) {
      moment(-day * 1440 + 600);
      await app.alarm();
      act("you", "puzzle_done");
    }
    moment(600);
    for (const [id, points] of [["you", 50], ["ann", 90], ["bob", 80], ["cat", 10]] as const) score(id, 1, { scores: [{ board: "week", score: points }] });
    befriend(store, "you", "cat");
    if (yes) await device("you", { zone: "Europe/Lisbon" });
    const rang: Record<string, number> = {};
    const came = new Set<string>();
    const steps: Record<number, () => unknown> = {
      960: () => score("cat", 1, { scores: [{ board: "week", score: 70 }] }), // Two hours before the message.
      1195: () => store.change(store.now(), () => tell(store, { player: number("you"), kind: "room", of: "your_turn", key: "room 1", data: {}, ends: Infinity, loud: true }, store.now())),
      1200: () => act("you", "use"), // One energy comes back in 50 minutes.
      1350: () => expect(invite(store, { id: "ann" }, { id: "you" }, null, LOTS, store.now())).toMatchObject({ invited: true }),
    };
    befriend(store, "you", "ann");
    for (let at = 960; at <= TO + 10; at += at < 1460 || at >= TO - 5 ? 5 : TO - 5 - at) {
      moment(at);
      steps[at]?.();
      const sent = () => Object.fromEntries(pushStats(store, 30).days.reduce((all, { kind, sent }) => all.set(kind, (all.get(kind) ?? 0) + sent), new Map<string, number>()));
      const was = sent();
      for (let i = 0; i < 3; i++) await app.alarm();
      const is = sent();
      for (const { key } of MESSAGES) if ((is[ON[key][0]] ?? 0) > (was[ON[key][0]] ?? 0)) rang[key] = at;
      for (const { template } of store.all<{ template: string }>("SELECT template FROM inbox WHERE player = ? AND id <= ?", number("you"), store.now())) came.add(template);
    }
    return { rang, came: [...came].sort() };
  }, { push: { quiet: quietOf(from), a_day: aDay }, templates, more });
}
const rings = (set: Evening) => Object.fromEntries(eveningOf(set).flatMap(({ key, rings }) => (rings === null ? [] : [[key, rings]])));
const ALL = MESSAGES.map(({ key }) => key).sort();

const starts = Array.from({ length: (STARTS.most - STARTS.least) / STARTS.step + 1 }, (_, i) => STARTS.least + i * STARTS.step);
const open = starts.filter((from) => !isRefused({ ...BEGIN, from }));
it.each(open.flatMap((from) => LIMITS.map((aDay) => [clock(from), aDay, { from, aDay, yes: true }] as const)))("rings as the engine does with quiet hours from %s and %i a day", async (_, __, set) => {
  expect(await played(set)).toEqual({ rang: rings(set), came: ALL });
});

it("rings for nobody without a yes, and fills the inbox all the same", async () => {
  const set = { ...BEGIN, yes: false };
  expect(rings(set)).toEqual({});
  expect(await played(set)).toEqual({ rang: {}, came: ALL });
});

it("is refused where the save is", () =>
  withPush(async ({ save }) => {
    for (const from of starts) {
      const said = await save({ messages: { templates, push: { quiet: quietOf(from) } } });
      expect([clock(from), "saved" in said]).toEqual([clock(from), !isRefused({ ...BEGIN, from })]);
      if (!("saved" in said)) expect(said.issues[0].message).toContain("this text could never ring");
    }
    expect(starts.filter((from) => isRefused({ ...BEGIN, from })).map(clock)).toEqual(["18:00", "18:30", "19:00"]);
  }, { templates, more }));

it("starts with what the setting has when nobody writes one, and says it in words", () => {
  expect([clock(BEGIN.from), clock(TO), BEGIN.aDay]).toEqual([USUAL_PUSH.quiet.from, USUAL_PUSH.quiet.to, USUAL_PUSH.a_day]);
  expect(setup.parse({ messages: { push: {} } }).messages!.push).toMatchObject(USUAL_PUSH);
  expect(saysOf(BEGIN).big).toBe("4 of 6 send a push");
  expect(heardOf(BEGIN)).toContain("Your 12-day streak ends tonight at 19:00.");
  expect(eveningOf(BEGIN).find(({ key }) => key === "invite")!.says).toContain(clock(1350 + INVITES.minutes.usual));
  for (const { title, says } of eveningOf(BEGIN)) expect(words).toContain(`${title}${says}`);
  expect(words).not.toMatch(/\brings?\b/);
  // The hint of the page.
  expect(isRefused({ ...BEGIN, from: 1140 })).toBe(true);
  expect(rings({ ...BEGIN, aDay: 1 })).not.toHaveProperty("streak_ends");
});

it("has samples that the API takes", () =>
  withPush(async ({ app, store, save, score }) => {
    const sent = sample("In the body of POST /v1/setup");
    expect(await save(setup.parse(sent))).toMatchObject({ saved: true });
    const device = sample("PUT /v1/public/");
    expect(pushDevice.parse(device)).toMatchObject({ yes: true, channel: "apns" });
    score("ann");
    // A browser, because this app has no key from Apple.
    expect(await app.setDevice({ id: "ann" }, pushDevice.parse({ zone: device.zone, ...browserAt("ann") }), LOTS)).toMatchObject({ refused: "push_needs_yes" });
    expect(readPush(store, { id: "ann" })).toMatchObject({ push: null, devices: [] });
    vi.setSystemTime(Date.parse("2027-01-09T12:00:00Z"));
    await save({ currencies: [{ key: "coins", title: "Coins" }] });
    expect(await app.saveNews(newsInput.parse(sample("POST /v1/news")), {} as never, LOTS)).toMatchObject({ id: expect.any(Number) });
  }));

it("is whole without its script, and says what was never tried", () => {
  expect(page).toMatch(/<div class="peg start" hidden/);
  expect(page).toMatch(/<div class="set" hidden/);
  expect(words).toContain("we've never sent a real push");
  expect(words).not.toMatch(/Steam/);
});
