/*
 * The picture of a score card in its three sizes, from the shapes of worker/card-shape.ts. The page builds it once, and the browser draws it again for another place.
 * test/market-embeds.test.ts compares every shape and word with a real card.
 */

import { nth } from "../../worker/app-object/format";
import { SIZES, type Size, brandOf, eggAt, standsAt, wideOf, wireOf } from "../../worker/card-shape";

export type { Size };
export const CARD_SIZES = Object.keys(SIZES) as Size[];

/** What a card says of the day 2026-12-22. */
export const PERIOD = "22 December 2026";
export type Said = { title: string; period: string; place: number; of: number; score: string; name: string };
/** Where everything of one card is. Titles here are short, so the rules for long ones are not in this copy. */
export function card(size: Size, { title, period, place, of, score, name }: Said) {
  const p = SIZES[size];
  const [low, , high] = p.wire;
  const brand = brandOf(p);
  const fit = (text: string, size: number, room: number) => (wideOf(text) * size <= room ? size : Math.floor(room / wideOf(text)));
  const word = (kind: string, x: number, y: number, text: string, size: number, room: number, anchor = "start") => ({ kind, x, y, text, size: fit(text, size, room), anchor });
  const at = (kind: string, { x, y, size, end, room = 300 }: { x: number; y: number; size: number; end: boolean; room?: number }, text: string) => word(kind, x, y, text, size, room, end ? "end" : "start");
  return {
    w: p.w,
    h: p.h,
    wire: wireOf(p),
    egg: eggAt(p.egg),
    stands: standsAt(p, place, of),
    mark: brand.mark,
    words: [
      word("", p.pad, low + p.under, "Last place", p.small, 300),
      word("", p.w - p.pad, high + p.under, "First place", p.small, 300, "end"),
      word("title", p.pad, p.title.one, title, p.title.size, p.w - 2 * p.pad - (size === "wide" ? brand.room : 0)),
      word("", p.pad, p.title.one + p.title.gap, period, p.period, p.w - 2 * p.pad),
      word("place", p.pad - Math.round(p.place[1] * 0.04), p.place[0], nth(place), p.place[1], p.place[2]),
      word("", p.pad, p.of[0], `of ${of.toLocaleString("en-US")} players`, p.of[1], p.place[2]),
      at("who", p.name, name),
      at("score", p.score, score),
      at("", p.label, "Score"),
      word("brand", brand.x, p.brand[1], "ScoreRoost", p.small, 400, p.brand[2]),
    ],
  };
}
