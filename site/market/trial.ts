import type { GameCrash } from "../../worker/schemas";
import { type Counts, verdict, verdictInWords } from "../../worker/verdict";

/* What /live-ops shows, for the page and for its script. The result of the A/B test comes from the engine's own function, and test/market-live-ops.test.ts sends the crashes to the engine. */

/* ---- An A/B test that has ended ---- */

export const START = { players: 400, share: 22 };
export type Trial = typeof START;
/** Percent of the players of variant A who finish a level. */
const USUAL = 15;

export const countsOf = ({ players, share }: Trial): [Counts, Counts] => [
  { seen: players, did: Math.round((players * USUAL) / 100) },
  { seen: players, did: Math.round((players * share) / 100) },
];
/** `better`, and so on. The script swings a wire when it changes. */
export const kindOf = (trial: Trial) => verdict(countsOf(trial)).verdict;
/** The developer's own server sent everything that was counted. */
export const resultOf = (trial: Trial) => {
  const counts = countsOf(trial);
  return verdictInWords(verdict(counts), counts, "applied");
};
export const countInWords = ({ seen, did }: Counts) => `${did} of ${seen} finished a level, ${((did / seen) * 100).toFixed(1)}%`;
/** What a screen reader says for each slider. */
export const valueText = { players: (n: number) => `${n} players in each variant`, share: (n: number) => `${n} percent with B` };

/** How a crowd stands on its wire: in columns from the left, each from the wire up, with the eggs as large as the room allows. */
const [WIDE, STEP, LARGEST] = [0.8, 0.62, 34];
export function crowdOf(seen: number, w: number, h: number) {
  let best = { rows: 2, pitch: 1, high: 0 };
  for (let rows = 2; rows <= 40; rows++) {
    const pitch = w / Math.ceil(seen / rows);
    const high = Math.min(LARGEST, pitch / WIDE, h / (1 + (rows - 1) * STEP));
    if (high > best.high) best = { rows, pitch, high };
  }
  const { rows, pitch, high } = best;
  /** Where the foot of one egg is, with 0 at the wire. */
  return { ...best, at: (i: number) => [(Math.floor(i / rows) + 0.5) * pitch, -(i % rows) * STEP * high] as const };
}

/* ---- Crashes ---- */

export const VERSIONS = ["1.8.0", "1.9.2", "1.10.0", "1.10.1"];
/** The three crashes of the opening, in the order in which the reports came. `fixed_in`: a person marked it before the last version reported it. */
export const CRASHES: { name: string; frame: string; state: "fixed" | "again" | "new"; fixed_in?: string; reports: [version: string, count: number][] }[] = [
  { name: "NullReferenceException", frame: "at Enemy.Move () in Enemy.cs:41", state: "fixed", fixed_in: "1.10.0", reports: [["1.8.0", 5], ["1.9.2", 7]] },
  { name: "IndexOutOfRangeException", frame: "at Shop.Buy () in Shop.cs:88", state: "again", fixed_in: "1.10.0", reports: [["1.9.2", 3], ["1.10.1", 1]] },
  { name: "InvalidDataException", frame: "at SaveFile.Load () in SaveFile.cs:12", state: "new", reports: [["1.10.1", 2]] },
];

export const REPORT: GameCrash = { kind: "crash", name: "NullReferenceException", message: "Object reference not set", stack: "at Enemy.Move () in Enemy.cs:41\nat Level.Update ()", version: "1.9.2", platform: "android" };
/** Another report after REPORT, and whether it is the same crash. */
export const NEXT: { what: string; report: Partial<GameCrash>; same: boolean }[] = [
  { what: "The same functions, but line 44 instead of 41", report: { stack: "at Enemy.Move () in Enemy.cs:44\nat Level.Update ()" }, same: true },
  { what: "The same functions, from another version or platform", report: { version: "1.10.0", platform: "ios" }, same: true },
  { what: "The same functions, with another message", report: { message: "The enemy is gone" }, same: true },
  { what: "Another function at the top of the stack", report: { stack: "at Enemy.Turn () in Enemy.cs:63\nat Level.Update ()" }, same: false },
  { what: "Another kind of error in the same function", report: { name: "IndexOutOfRangeException" }, same: false },
];

/* ---- Versions of a game ---- */

export const RULES = { oldest: "1.4.0", newest: "1.10.0" };
export const STARTS: { version: string; state: "must" | "offer" | "fine"; todo: string }[] = [
  { version: "1.3.9", state: "must", todo: "Show your text and a link to the store, and stop there." },
  { version: "1.9.2", state: "offer", todo: "Say that there's a new version, and let them play." },
  { version: "1.10.0", state: "fine", todo: "Start as usual." },
];
