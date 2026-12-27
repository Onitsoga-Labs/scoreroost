import { type Thing, looksOf } from "../looks";
import type { BoardSettings } from "../schemas";
import { listBoards } from "./board";
import { drawOf, drawnOn } from "./draw";
import { uncheckedOf } from "./goal";
import { type Rules, rulesOf, sentGoal } from "./setup";
import type { Store } from "./store";

type Of<List extends Exclude<keyof Rules, "parts">> = Rules[List][number];
/** What a game needs to draw each kind: worker/looks.ts has the rest. */
type Draws = Pick<BoardSettings, "order" | "period" | "shown"> | Pick<Of<"goals">, "steps" | "levels" | "resets" | "for"> | Pick<Of<"streaks">, "every"> | Pick<Of<"currencies">, "levels"> | Pick<Of<"counters">, "for" | "start" | "least" | "most"> | Pick<Of<"leagues">, "tiers">;
export type InCatalog = { kind: Thing; key: string; title: string } & ReturnType<typeof looksOf> & Draws & { off?: boolean; secret?: boolean; public?: boolean };

/**
 * Everything that is set up and that players see, in one list. No player is in it.
 * `open` is for everybody: only what the public reads show, so no board or league that is not public, nothing secret and nothing that is off.
 * Without it, each thing says which of these it is.
 */
export function catalogOf(store: Store, open: boolean): InCatalog[] {
  const { streaks, currencies, goals, counters, leagues } = rulesOf(store);
  type One = Parameters<typeof looksOf>[2] & { key: string; title: string };
  const line = (kind: Thing, one: One, draws: Draws, { off, ...marks }: { off: boolean; secret?: boolean; public?: boolean }) =>
    open && (off || marks.secret || marks.public === false) ? [] : [{ kind, key: one.key, title: one.title, ...looksOf(store.origin, kind, one), ...draws, ...(!open && { off, ...marks }) }];
  const now = store.now();
  const drawn = drawnOn(store, goals, now);
  return [
    // `unchecked` goes with the scores: whoever draws the board has to say it.
    ...listBoards(store).flatMap((one) => line("board", one, { order: one.order, period: one.period, ...(one.period === "once" && { starts: one.starts, ends: one.ends }), shown: one.shown, ...(one.unchecked && { unchecked: true }) }, { off: one.archived, public: one.public })),
    ...goals.flatMap((goal) => {
      const one = sentGoal(goal);
      const draws = { ...uncheckedOf(goal), ...drawOf(goal, drawn, now), steps: one.steps, levels: one.levels, resets: one.resets, starts: one.starts, ends: one.ends, for: one.for };
      return line("goal", one, draws as Draws, { off: one.off, secret: one.secret });
    }),
    ...streaks.flatMap((one) => line("streak", one, { every: one.every, ...uncheckedOf(one) }, { off: one.off })),
    ...currencies.flatMap((one) => line("currency", one, { levels: one.levels }, { off: one.off })),
    ...counters.flatMap((one) => line("counter", one, { for: one.for, start: one.start, least: one.least, most: one.most }, { off: one.off, secret: one.secret })),
    ...leagues.flatMap((one) => line("league", one, { tiers: one.tiers }, { off: one.off, public: one.public })),
  ];
}
