import { expect, it, vi } from "vitest";
import { nameSettings as saved } from "../worker/app-object/player";
import type { Store } from "../worker/app-object/store";
import { NAME_DEFAULTS } from "../worker/numbers";
import { nameSettings } from "../worker/schemas";

/* The form of player names keeps its own copy of the rules for words. They have to say what the server says. */

vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
type Form = { linesOf: (text: string) => string[]; wrongWords: (text: string, longest: number) => string | undefined };
const { linesOf, wrongWords } = (await Object.values(import.meta.glob("../src/player-settings.tsx"))[0]!()) as Form;

it("goes back to the defaults of the server", () => {
  expect(NAME_DEFAULTS).toEqual(saved({ all: () => [{ names_json: null }] } as unknown as Store));
});

it("reads one word from each line, and refuses what the server refuses", () => {
  expect(linesOf(" nest \n\nnest\nbig egg\r\n")).toEqual(["nest", "big egg"]);
  const hundred = Array.from({ length: 100 }, (_, i) => `word${i}`).join("\n");
  for (const text of ["", "nest", "é1\nb", "a".repeat(60), "a".repeat(61), "!!!", "ok\n--", hundred, `${hundred}\nmore`])
    expect(wrongWords(text, 60) === undefined, text.slice(0, 20)).toBe(nameSettings.shape.refuse.safeParse(linesOf(text)).success);
  for (const text of ["Penistone", "a".repeat(20), "a".repeat(21)]) expect(wrongWords(text, 20) === undefined, text).toBe(nameSettings.shape.allow.safeParse(linesOf(text)).success);
});
