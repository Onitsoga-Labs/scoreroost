import { expect, it } from "vitest";
import { SETUP_BYTES } from "../worker/numbers";
import { lettersOf } from "../worker/letters";
import { REASONS, statusOf } from "../worker/reasons";
import { gift, nameSettings, playData, sentBy, serverData, typedCodeOf } from "../worker/schemas";
import { MOST_LANGUAGES, textIn, texts } from "../worker/texts";
import { liveApp, madeStudio, worker, SITE } from "./agent";

/* The small forms that several parts of an app share. */

const takes = (form: { safeParse(value: unknown): { success: boolean } }, value: unknown) => form.safeParse(value).success;

it("takes one text, or one for each of 50 languages", () => {
  const form = texts(20);
  expect(form.parse("  Your turn ")).toBe("Your turn");
  expect(form.parse({ en: "Your turn", "pt-br": " Sua vez\nagora " })).toEqual({ en: "Your turn", "pt-br": "Sua vez\nagora" });
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26)), "x"]));
  expect(Object.keys(many(MOST_LANGUAGES + 1))).toHaveLength(51);
  expect([takes(form, many(MOST_LANGUAGES)), takes(form, many(MOST_LANGUAGES + 1)), takes(form, {})]).toEqual([true, false, false]);
  for (const wrong of ["", "  ", "x".repeat(21), "a\u0000b", { EN: "x" }, { pt_br: "x" }, { english: "x" }, { en: "" }, { en: 1 }, null, 1]) expect(takes(form, wrong), JSON.stringify(wrong)).toBe(false);
});

it("finds the text of a player's language", () => {
  const all = { de: "de", en: "en", pt: "pt", "pt-br": "pt-br" };
  expect(textIn("one", "de", ["en"])).toBe("one");
  const found: [string | null, string][] = [["pt-br", "pt-br"], ["PT_BR", "pt-br"], ["pt-pt", "pt"], ["de-at", "de"], ["fr", "en"], [null, "en"], ["constructor", "en"], ["__proto__", "en"], ["", "en"]];
  for (const [asked, text] of found) expect(textIn(all, asked, ["en", "de"]), String(asked)).toBe(text);
  expect(textIn({ de: "de", fr: "fr" }, "it", ["en"])).toBe("de"); // The first there is.
});

it("takes small codes from a player, and no words", () => {
  expect(playData.parse({ map: "ice_2", round: 3, ranked: true })).toEqual({ map: "ice_2", round: 3, ranked: true });
  for (const wrong of ["two words", "a@b.example", "", "x".repeat(33), "ice.2", null, { a: 1 }, [1], Infinity]) expect(takes(playData, { map: wrong }), JSON.stringify(wrong)).toBe(false);
  for (const name of ["email", "2nd", "first_name", "a b"]) expect(takes(playData, { [name]: 1 }), name).toBe(false);
  const many = (n: number, name = "", value: unknown = 1) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`v${i}${name}`, value]));
  expect([takes(playData, many(8)), takes(playData, many(9))]).toEqual([true, false]);
  expect(takes(playData, many(8, "x".repeat(30), "x".repeat(32)))).toBe(false); // Over 512 bytes.
  expect(takes(playData, [])).toBe(false);
});

it("takes any object of 1 KB from a server, and no secret", () => {
  expect(serverData.parse({ a: { b: [1, null, "Two words"] } })).toEqual({ a: { b: [1, null, "Two words"] } });
  expect([takes(serverData, { a: "x".repeat(1016) }), takes(serverData, { a: "x".repeat(1017) }), takes(serverData, { a: "\u00e9".repeat(600) })]).toEqual([true, false, false]);
  for (const wrong of [[], "a", null, 1, { a: Infinity }, { key: `sr_sk_${"a".repeat(43)}` }]) expect(takes(serverData, wrong), JSON.stringify(wrong)).toBe(false);
  let deep: unknown = 1;
  for (let i = 0; i < 50_000; i++) deep = { a: deep };
  expect(takes(serverData, deep)).toBe(false); // And the stack holds.
});

it("reads a code as people type it", () => {
  expect(typedCodeOf(8).parse(" abcd-ef 23 ")).toBe("ABCDEF23");
  expect(typedCodeOf(6, 24).parse("summer-2027")).toBe("SUMMER2027");
  for (const [form, typed] of [[typedCodeOf(8), "ABCDEF2"], [typedCodeOf(8), "ABCDEF234"], [typedCodeOf(8), "ABCDEF2!"], [typedCodeOf(6, 24), "ABCDE"], [typedCodeOf(6, 24), "A".repeat(25)], [typedCodeOf(8), 12345678]] as const) expect(takes(form, typed), String(typed)).toBe(false);
  for (const length of [8, 12]) expect(typedCodeOf(length).parse(lettersOf(length).toLowerCase())).toMatch(new RegExp(`^[A-Z2-9]{${length}}$`));
});

it("knows three kinds of gifts, and who may do a thing", () => {
  for (const one of [{ currency: "gems", amount: 5 }, { item: "sword", amount: 1 }, { goal: "first" }]) expect(gift.parse(one)).toEqual(one);
  for (const wrong of [{}, { currency: "gems" }, { currency: "gems", amount: 0 }, { currency: "gems", amount: 1e9 + 1 }, { item: "sword", amount: 1e6 + 1 }, { goal: "first", amount: 1 }, { currency: "gems", item: "sword", amount: 1 }]) expect(takes(gift, wrong), JSON.stringify(wrong)).toBe(false);
  expect(sentBy.options).toEqual(["server", "signed_in", "everyone"]);
  expect([takes(nameSettings.shape.from, "signed_in"), takes(nameSettings.shape.from, "game"), takes(nameSettings.shape.from, undefined)]).toEqual([true, false, false]); // As before.
});

it("says the shared refusals with their status", () => {
  const of = { part_off: 409, share_used: 429, server_only: 409, wrong_board: 409, bad_outside_key: 422, too_many_outside_keys: 409, sign_in_first: 422 } as const;
  for (const [reason, status] of Object.entries(of) as [keyof typeof of, number][]) expect([reason, statusOf(reason), REASONS[reason].length > 20]).toEqual([reason, status, true]);
  expect(REASONS.share_used).toContain("Scores still count.");
});

it("takes a setup of `SETUP_BYTES`, and stops a larger one", async () => {
  await madeStudio("large-setup");
  const { secret } = await liveApp({ user: "owner of large-setup", workspace: "large-setup", role: "owner" });
  const send = async (bytes: number) => {
    const body = JSON.stringify({ check: true, boards: [{ key: "b", title: "B", mode: "best" }] });
    const res = await worker(`${SITE}/v1/setup`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: body.padEnd(bytes) });
    return [res.status, ((await res.json()) as { error?: string }).error];
  };
  expect([await send(SETUP_BYTES), await send(SETUP_BYTES + 1)]).toEqual([[200, undefined], [413, "too_large"]]);
});
