import type { Thing } from "../../src/signs";
import { PRODUCTS } from "../../worker/guard-words";
import { Sign } from "../layout";
import { count } from "../features";

/* Two pictures that more than one page shows: what a spending limit does with a day, and what the AI check says to a name. Their look is in site/frame.css. */

/* The widths show the order only. The real shares are not public. */
const PARTS: [upTo: number, says: string][] = [
  [60, "Games and visitors use this part, and they're stopped first"],
  [85, "Kept for your own server"],
  [100, "Kept free, so you can still delete or hide a player"],
];
/** One day of one limit, with who gets which part of it. */
export const Quota = () => (
  <figure className="quota">
    <figcaption>
      <b>{count(PRODUCTS.rows_written.free)}</b> database rows written a day. That's the limit a new copy starts with, and each score, reward and setting uses some of it.
    </figcaption>
    <svg width="100%" height="28" aria-hidden="true">
      {PARTS.map(([upTo], i) => {
        const from = PARTS[i - 1]?.[0] ?? 0;
        return <rect key={upTo} x={`${from}%`} width={`${upTo - from}%`} height="28" />;
      })}
    </svg>
    <ol>
      {PARTS.map(([, says]) => (
        <li key={says}>{says}</li>
      ))}
    </ol>
  </figure>
);

/** Made-up names, with what the real models said to them: test/market-fair.test.ts reads it from the measurement. `wrong`: a person would have let it pass. */
export const NAMES: { name: string; result: "ok" | "unsure" | "refuse"; wrong?: true }[] = [
  { name: "MoonRabbit", result: "ok" },
  { name: "LoserLemon", result: "unsure" },
  { name: "JoinMyDiscord", result: "refuse" },
  { name: "BuyMeCoffee", result: "refuse", wrong: true },
];
const SAID: Record<(typeof NAMES)[number]["result"], [sign: Thing, word: string, then: string]> = {
  ok: ["done", "Fine", "Everyone sees it."],
  unsure: ["warning", "Not sure", "Everyone sees it, and it's on your list."],
  refuse: ["stop", "Refused", "The player picks another one."],
};
export const Verdicts = ({ of = NAMES }: { of?: typeof NAMES }) => (
  <figure className="verdicts">
    <figcaption>Made-up names, and what the check said when we tested it</figcaption>
    <ul>
      {of.map(({ name, result, wrong }) => {
        const [sign, word, then] = SAID[result];
        return (
          <li key={name} data-is={result}>
            <b>{name}</b>
            <span>
              <Sign of={sign} />
              {word}
            </span>
            <p>{wrong ? "The model got this one wrong, so you allow it." : then}</p>
          </li>
        );
      })}
    </ul>
  </figure>
);

/** For a page that names several of the new parts. A page about one of them has its own sentence: untried.tsx. On the day after a real test, change both. */
export const Untested = () => <p className="untried">No live match, tournament, push or store purchase has gone through a real Cloudflare account, phone or store yet. Try yours with a test game first.</p>;
