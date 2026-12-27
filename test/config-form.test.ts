import { expect, it } from "vitest";
import type { Rewards } from "../worker/contract";
import { draftOf, kindOfValue, namesIn, namesOfPlayer, readDraft, readValue, writtenValue, wrongSide } from "../src/setup-form";

it("reads back what it wrote, for each type of value", () => {
  for (const value of [0, -3, 1.25, 1e21, 1e-7, "", " a\nb ", "true", "12", [], [1, "a"], { a: { b: null } }]) {
    const kind = kindOfValue(value);
    expect(kind).not.toBe("flag");
    expect(readValue(kind as "text", writtenValue(value))).toEqual({ value });
  }
  expect([true, 1, "a", [], {}].map(kindOfValue)).toEqual(["flag", "number", "text", "json", "json"]);
});

it("says what is wrong, and nothing while the field is empty", () => {
  expect(readValue("number", " ")).toEqual({});
  expect(readValue("json", "")).toEqual({});
  for (const text of ["1,5", "abc", "0x10", "1.", "NaN", "1e999", "9007199254740993"]) expect(readValue("number", text), text).toHaveProperty("wrong");
  for (const text of ["{a: 1}", "[1,]", "null"]) expect(readValue("json", text), text).toHaveProperty("wrong");
});

it("reads every value of a form back, also a text as JSON beside values of other types", () => {
  for (const value of [true, false, 3, "a", "", [1], { a: 1 }]) {
    expect(readDraft(kindOfValue(value), draftOf(value))).toEqual({ value });
    expect(readDraft("json", draftOf(value, "json"))).toEqual({ value });
  }
  expect(readDraft("number", draftOf())).toEqual({});
});

it("offers a segment only what is about one player, and a rule the segments", () => {
  const line = (key: string, more = {}) => ({ key, title: key, for: "player", ...more });
  const setup = { counters: [line("energy"), line("dragons", { for: "everyone" })], currencies: [line("coins")], streaks: [line("daily")], goals: [line("first"), line("raid", { for: "team" })], leagues: [], segments: [line("away")] } as unknown as Rewards;
  const names = namesOfPlayer(setup);
  expect(names.map(({ value }) => value)).toEqual(["player.days_away", "player.days_known", "player.guest", "counter.energy", "balance.coins", "streak.daily", "goal.first"]);
  for (const no of ["amount", "segment.away", "counter.dragons", "goal.raid", "counter.nope"]) expect(wrongSide(no, names), no).toBe(`A segment cannot use ${no} here.`);
  for (const yes of ["", "14", "player.guest"]) expect(wrongSide(yes, names), yes).toBeUndefined();
  expect(wrongSide("segment.away", namesIn(setup))).toBeUndefined();
  expect(wrongSide("player.guest", namesIn(setup))).toBe("This app has no player.guest.");
});

it("sends a counter back without the number that the page got with it", async () => {
  const { toRule } = await Object.values(import.meta.glob<Record<string, any>>("../src/reward-kit.tsx"))[0]!();
  expect(toRule({ key: "dragons", for: "everyone", public: true, value: 12, reads: "", held: true })).toEqual({ key: "dragons", for: "everyone", public: true });
  expect(toRule({ key: "daily", daily_draw: true, unchecked: true, drawn: true, next_draw_at: "2027-01-02T00:00:00.000Z", players: [], reads: "", held: false })).toEqual({ key: "daily", daily_draw: true, unchecked: true });
});
