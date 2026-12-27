import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropDevices, pushDue, pushStats, wavesOf } from "../worker/app-object/push";
import { DAY } from "../worker/app-object/store";
import { zoneOf } from "../worker/zones";
import { type Inside, LOTS, browserAt, iso, outside, withPush } from "./push-tools";

/* News that rings: zone by zone, a hundred devices and more, and what stops it on the way. */

const NOW = Date.parse("2027-01-06T12:01:00Z");
const [MINUTE, HOUR] = [60_000, 3_600_000];
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const fan = async ({ score, device, choose }: Inside, name: string, zone = "UTC") => {
  score(name);
  await device(name, { zone });
  await choose(name, { news: true });
};
const listed = (at: Inside) => at.app.listNews().news[0]!;
/** Runs the alarm until nothing is due any more, a second later each time. */
const ring = async ({ app, store }: Inside) => {
  let wakes = 0;
  for (; (pushDue(store, Date.now()) ?? Infinity) <= Date.now() && wakes < 40; wakes++) { await app.alarm(); vi.setSystemTime(Date.now() + 1000); }
  return wakes;
};

describe("news by push", () => {
  it("rings once for each device of who said yes, and never for the others", () =>
    withPush(async (at) => {
      const { score, device, news, store } = at;
      await fan(at, "ann"), await fan(at, "bob");
      await device("ann", browserAt("ann2"));
      score("carl"), await device("carl");
      const asked = outside();
      const { id } = await news({});
      expect(listed(at).push).toEqual({ at: null, local: null, next: iso(NOW) });
      expect(at.app.newsReach()).toEqual({ players: 2, devices: 3 });
      await ring(at);
      expect(asked.map(({ url }) => url.split("/").at(-1)).sort()).toEqual(["ann", "ann2", "bob"]);
      expect(asked[0]!.headers.get("urgency")).toBe("low");
      expect(listed(at)).toMatchObject({ sent: 3, failed: 0, push: { next: null } });
      expect(pushStats(store, 1).days).toMatchObject([{ kind: "news", sent: 3 }]);
      // A change later does not ring again.
      expect(await news({ message: { title: "New", text: "Words." } }, id)).toEqual({ id });
      await ring(at);
      expect(asked).toHaveLength(3);
    }));

  it("comes at six in the evening of each zone, and not at night", () =>
    withPush(async (at) => {
      await fan(at, "tokyo", "Asia/Tokyo"), await fan(at, "berlin", "Europe/Berlin"), await fan(at, "york", "America/New_York");
      const asked = outside();
      await at.news({ push: { local: "2027-01-07T18:00" } });
      const heard: string[] = [];
      for (const [time, who] of [["2027-01-07T09:00:00Z", "tokyo"], ["2027-01-07T17:00:00Z", "berlin"], ["2027-01-07T23:00:00Z", "york"]] as const) {
        vi.setSystemTime(Date.parse(time) - MINUTE);
        await ring(at);
        expect(asked).toHaveLength(heard.length);
        expect(listed(at).push!.next).toBe(iso(Date.parse(time)));
        vi.setSystemTime(Date.parse(time));
        await ring(at);
        heard.push(who);
        expect(asked.map(({ url }) => url.split("/").at(-1))).toEqual(heard);
      }
      // At once, while it is night for one of them.
      vi.setSystemTime(Date.parse("2027-01-09T12:01:00Z"));
      await at.news({});
      await ring(at);
      expect(asked.slice(3).map(({ url }) => url.split("/").at(-1))).toEqual(["berlin"]); // 21:01 in Tokyo and 07:01 in New York.
      vi.setSystemTime(Date.parse("2027-01-09T15:00:00Z"));
      await ring(at);
      vi.setSystemTime(Date.parse("2027-01-10T01:00:00Z"));
      await ring(at);
      expect(asked.slice(3).map(({ url }) => url.split("/").at(-1))).toEqual(["berlin", "york", "tokyo"]);
    }, { push: { quiet: { from: "21:00", to: "10:00" } } }));

  it("rings once for a player who flies on between two zones", () =>
    withPush(async (at) => {
      await fan(at, "ann", "Asia/Tokyo"), await fan(at, "bob", "Europe/Berlin");
      const asked = outside();
      await at.news({ push: { local: "2027-01-07T18:00" } });
      vi.setSystemTime(Date.parse("2027-01-07T09:00:00Z"));
      await ring(at);
      vi.setSystemTime(Date.parse("2027-01-07T12:00:00Z"));
      await at.device("ann", { zone: "Europe/Berlin" });
      vi.setSystemTime(Date.parse("2027-01-07T17:00:00Z"));
      await ring(at);
      expect(asked.map(({ url }) => url.split("/").at(-1))).toEqual(["ann", "bob"]);
      await at.device("ann", { zone: "Europe/Berlin" });
      expect(at.store.all("SELECT zone FROM told ORDER BY player")).toEqual([{ zone: "Europe/Berlin" }, { zone: "Europe/Berlin" }]);
    }));

  it("finds a player who moves to a zone that had its turn, or that nobody was in", () =>
    withPush(async (at) => {
      await fan(at, "ann", "Europe/Berlin"), await fan(at, "bob", "Asia/Tokyo"), await fan(at, "carl", "Europe/Berlin"), await fan(at, "dora", "Europe/Berlin");
      const asked = outside();
      const heard = () => asked.map(({ url }) => url.split("/").at(-1));
      await at.news({ push: { local: "2027-01-07T18:00" } });
      await at.device("carl", { zone: "Asia/Kathmandu" }); // Its evening is still to come.
      at.score("eve"), await at.device("eve", { zone: "America/New_York" }), await at.choose("eve", { news: true }); // Her yes comes after the news.
      vi.setSystemTime(Date.parse("2027-01-07T09:00:00Z"));
      await ring(at);
      vi.setSystemTime(Date.parse("2027-01-07T12:15:00Z")); // 18:00 in Kathmandu.
      await ring(at);
      expect(heard()).toEqual(["bob", "carl"]);
      vi.setSystemTime(Date.parse("2027-01-07T16:00:00Z"));
      await at.device("ann", { zone: "Asia/Tokyo" }), await at.device("dora", { zone: "Asia/Kolkata" }); // Both evenings are over.
      expect(at.store.all("SELECT zone FROM told WHERE player = ?", at.number("ann"))).toEqual([{ zone: "Asia/Tokyo" }]);
      vi.setSystemTime(Date.parse("2027-01-07T17:00:00Z"));
      await ring(at);
      expect(heard().slice(2)).toEqual([]); // It is night where they are now.
      vi.setSystemTime(Date.parse("2027-01-07T23:00:00Z"));
      await ring(at);
      expect(heard().slice(2)).toEqual(["eve"]);
      vi.setSystemTime(Date.parse("2027-01-08T06:00:00Z"));
      await ring(at);
      expect(heard().slice(3).sort()).toEqual(["ann", "dora"]);
      vi.setSystemTime(Date.parse("2027-01-09T12:00:00Z"));
      await ring(at);
      expect(asked).toHaveLength(5);
    }, { push: { quiet: { from: "21:00", to: "10:00" } } }));

  it("forgets who waited alone when the news gets another time", () =>
    withPush(async (at) => {
      await fan(at, "ann", "Europe/Berlin");
      const asked = outside();
      const { id } = await at.news({ push: { local: "2027-01-06T18:00" } });
      await at.device("ann", { zone: "Asia/Tokyo" });
      expect(at.waits()).toMatchObject([{ kind: "news", due: Date.parse("2027-01-06T17:00:00Z") }]);
      expect(await at.news({ push: { local: "2027-01-08T18:00" } }, id)).toEqual({ id });
      expect(at.waits()).toEqual([]);
      vi.setSystemTime(Date.parse("2027-01-08T09:00:00Z"));
      await ring(at);
      expect(asked).toHaveLength(1);
    }));

  it("knows more zones than there are", () =>
    withPush(async (at) => {
      const zones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), ...Array.from({ length: 12 }, (_, i) => `Etc/GMT+${i + 1}`), ...Array.from({ length: 14 }, (_, i) => `Etc/GMT-${i + 1}`), "EST5EDT", "CST6CDT", "MST7MDT", "PST8PDT"].map(zoneOf));
      at.store.change(NOW, () => [...zones].forEach((zone, i) => at.store.all("INSERT INTO told (player, push, news, zone) VALUES (?, 1, 1, ?)", i + 1, zone)));
      expect(wavesOf(at.store, {}, NOW, NOW + DAY, NOW)).toHaveLength(zones.size);
    }));

  it("goes out in rounds, to every device once, and stops when it is ended", () =>
    withPush(async (at) => {
      const { store, score, app } = at;
      score("p0");
      await at.device("p0");
      const key = store.all<{ app: string }>("SELECT app FROM receiver")[0]!.app;
      store.change(NOW, () => {
        for (let i = 1; i <= 100; i++) {
          store.all("INSERT INTO player (number, external_id, handle, created) SELECT ?, ?, ?, created FROM player WHERE external_id = 'p0'", 1000 + i, `q${i}`, `handle${i}`);
          store.all("INSERT INTO told (player, push, news, zone) VALUES (?, 1, 1, ?)", 1000 + i, ["Asia/Tokyo", "Europe/Berlin", "UTC"][i % 3]!);
          store.all("INSERT INTO receiver (player, id, channel, app, address, keys_json, seen) SELECT ?, ?, 'web', ?, ?, keys_json, seen FROM receiver WHERE player = 1", 1000 + i, `id${i}`, key, browserAt(`q${i}`).address);
        }
      });
      const asked = outside();
      const { id } = await at.news({});
      await app.alarm(); // On the free plan a wake has 45 calls, and a round 40.
      expect(asked).toHaveLength(40);
      expect(await at.news({ message: { title: "Other", text: "Words" } }, id)).toEqual({ refused: "news_going_out" });
      await ring(at);
      expect([asked.length, new Set(asked.map(({ url }) => url)).size]).toEqual([100, 100]);
      expect(listed(at)).toMatchObject({ sent: 100, failed: 0 });

      vi.setSystemTime(NOW + DAY);
      asked.length = 0;
      const { id: second } = await at.news({});
      await app.alarm();
      await app.endNews(second);
      vi.setSystemTime(Date.now() + 1000);
      expect(await ring(at)).toBe(0);
      expect(asked).toHaveLength(40);
    }));

  it("is for a segment, and nobody who is out of it, said no or is restricted", () =>
    withPush(async (at) => {
      for (const one of ["ann", "bob", "carl", "dora", "eve"]) await fan(at, one);
      const asked = outside();
      const { id } = await at.news({ segment: "good", push: { at: iso(NOW + HOUR) } });
      expect(id).toEqual(expect.any(Number));
      for (const one of ["ann", "carl", "dora", "eve"]) await at.app.points(one, { currency: "coins", amount: 10 } as never, `points ${one}`, LOTS);
      await at.choose("carl", { off: ["news"] });
      await at.app.restrict("dora", true, LOTS);
      at.store.change(NOW, () => dropDevices(at.store, at.number("eve")));
      vi.setSystemTime(NOW + HOUR);
      await ring(at);
      expect(asked.map(({ url }) => url.split("/").at(-1))).toEqual(["ann"]);
    }, { more: { currencies: [{ key: "coins", title: "Coins" }], segments: [{ key: "good", title: "Good", when: ["balance.coins", ">", 9] }] } }));

  it("has a number of news a day", () =>
    withPush(async (at) => {
      await fan(at, "ann");
      const asked = outside();
      const { id } = await at.news({ push: { at: iso(NOW + HOUR) } });
      expect(await at.news({})).toEqual({ refused: "too_many_news_pushes" });
      expect(await at.news({ push: { local: "2027-01-06T23:00" } })).toEqual({ refused: "too_many_news_pushes" });
      expect(await at.news({ push: { at: iso(NOW + DAY) } })).toMatchObject({ id: expect.any(Number) });
      expect(await at.news({ push: null }, id)).toEqual({ id }); // Taken off before it went.
      expect(await at.news({})).toMatchObject({ id: expect.any(Number) });
      await ring(at);
      expect(asked).toHaveLength(1);
      // A draft counts when it is published.
      expect(await at.news({ push: { at: iso(NOW + 6 * DAY) } })).toMatchObject({ refused: "bad_request" });
    }));

  it("counts for today when its hour is over everywhere", () =>
    withPush(async (at) => {
      await fan(at, "ann");
      outside();
      expect(await at.news({ push: { local: "2026-12-01T10:00" } })).toMatchObject({ id: expect.any(Number) });
      expect(at.store.all("SELECT push_day FROM news")).toEqual([{ push_day: "2027-01-06" }]);
      expect(await at.news({ push: { local: "2026-12-02T10:00" } })).toEqual({ refused: "too_many_news_pushes" });
      expect(await at.news({})).toEqual({ refused: "too_many_news_pushes" });
    }));

  it("needs push on, and one that only rings is in no inbox", () =>
    withPush(async (at) => {
      await fan(at, "ann");
      outside();
      await at.news({ shown: false });
      await ring(at);
      expect(listed(at)).toMatchObject({ sent: 1 });
      expect(at.app.publicNews(null)).toMatchObject({ news: [] });
      await at.save({ messages: { push: null } });
      expect(await at.news({ push: { at: iso(NOW + DAY) } })).toEqual({ refused: "part_off", part: "push" });
    }));

  it("waits for a slow maker of browsers, and gives up on it after three times", () =>
    withPush(async (at) => {
      for (const one of ["a", "b", "c", "d", "e"]) await fan(at, one);
      const asked = outside(() => new Response(null, { status: 503 }));
      await at.news({});
      await ring(at);
      expect(asked).toHaveLength(5);
      const before = asked.length;
      vi.setSystemTime(Date.now() + 30_000);
      expect(pushDue(at.store, Date.now())!).toBeGreaterThan(Date.now());
      for (let i = 0; i < 12; i++) { const due = pushDue(at.store, Date.now()); if (due === null) break; vi.setSystemTime(Math.max(due, Date.now())); await ring(at); }
      expect(asked.length - before).toBe(15); // After 1, 5 and 15 minutes.
      expect(listed(at)).toMatchObject({ sent: 0, failed: 5 });
      expect(pushDue(at.store, Date.now())).toBeNull();
    }));

  it("does not wait for a server whose name a player made up", () =>
    withPush(async (at) => {
      const fake = "nobody.notify.windows.com";
      for (let i = 0; i < 50; i++) { at.score(`x${i}`); await at.device(`x${i}`, browserAt(`x${i}`, fake)); await at.choose(`x${i}`, { news: true }); }
      for (let i = 0; i < 10; i++) await fan(at, `p${i}`);
      const asked = outside(({ url }) => { if (url.includes(fake)) throw new Error("No such server."); return new Response(null, { status: 201 }); });
      await at.news({});
      await ring(at);
      expect(Date.now() - NOW).toBeLessThan(MINUTE);
      expect(asked.filter(({ url }) => !url.includes(fake))).toHaveLength(10);
    }));

  it("stops for the day when it took its part of the running time, and direct messages go on", () =>
    withPush(async (at) => {
      await fan(at, "ann"), await fan(at, "bob");
      at.store.change(NOW, () => at.store.all("INSERT INTO pushed (day, kind, ms) VALUES ('2027-01-06', 'news', 20000000)"));
      const asked = outside();
      await at.send({ awaited: true });
      await at.app.alarm();
      expect(asked).toHaveLength(1);
      await at.news({});
      expect(await ring(at)).toBe(0);
      expect(pushDue(at.store, Date.now())).toBe(Date.parse("2027-01-07T00:00:00Z"));
      await at.send({ awaited: true });
      await ring(at);
      expect(asked).toHaveLength(2);
    }));

  it("comes by itself for a board that ends soon, and only rings when its text says so", () =>
    withPush(async (at) => {
      await fan(at, "ann");
      const asked = outside();
      vi.setSystemTime(NOW + 9 * DAY - 6 * HOUR);
      await at.app.alarm();
      await ring(at);
      expect(asked).toHaveLength(1);
      expect(at.app.publicNews(null)).toMatchObject({ news: [] });
    }, { templates: [{ key: "soon", on: "board.ends", title: "{title} ends", text: "Soon.", to: ["push"], hours_before: 6 }], more: { boards: [{ key: "b", title: "Cup", mode: "best", period: "once", starts: iso(NOW - DAY), ends: iso(NOW + 9 * DAY) }] } }));
});

it("runs by our clock in a test app whose own clock is ahead, and a reset forgets it all", () =>
  withPush(async (at) => {
    await fan(at, "ann");
    const asked = outside();
    await at.app.forward(3 * 24 * 60, LOTS);
    await at.send({ awaited: true });
    await at.news({});
    expect(at.waits()).toMatchObject([{ due: NOW }]);
    expect(at.store.all("SELECT due, push_day FROM news")).toEqual([{ due: NOW, push_day: "2027-01-06" }]);
    await ring(at);
    expect(asked).toHaveLength(2);
    await at.send({ at: at.store.now() + HOUR });
    await at.app.resetClock(LOTS);
    expect(pushDue(at.store, Date.now())).toBeNull();
    expect(at.store.all("SELECT 1 FROM push UNION ALL SELECT 1 FROM receiver UNION ALL SELECT 1 FROM told UNION ALL SELECT 1 FROM pushed")).toEqual([]);
  }, { test: true }));
