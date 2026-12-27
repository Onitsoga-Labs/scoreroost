/// <reference path="./svg.d.ts" />
import puzzlePiece from "../../src/drawings/puzzle-piece.svg" with { type: "text" };
import skull from "../../src/drawings/skull.svg" with { type: "text" };
import bookOpen from "../../src/drawings/book-open.svg" with { type: "text" };
import footprints from "../../src/drawings/footprints.svg" with { type: "text" };
import treasureChest from "../../src/drawings/treasure-chest.svg" with { type: "text" };
import crown from "../../src/drawings/crown.svg" with { type: "text" };
import moonStars from "../../src/drawings/moon-stars.svg" with { type: "text" };
import key from "../../src/drawings/key.svg" with { type: "text" };
import medal from "../../src/drawings/medal.svg" with { type: "text" };
import star from "../../src/drawings/star.svg" with { type: "text" };
import sword from "../../src/drawings/sword.svg" with { type: "text" };
import compass from "../../src/drawings/compass.svg" with { type: "text" };
import rocketLaunch from "../../src/drawings/rocket-launch.svg" with { type: "text" };
import pawPrint from "../../src/drawings/paw-print.svg" with { type: "text" };
import brain from "../../src/drawings/brain.svg" with { type: "text" };
import musicNotes from "../../src/drawings/music-notes.svg" with { type: "text" };
import shootingStar from "../../src/drawings/shooting-star.svg" with { type: "text" };
import mountains from "../../src/drawings/mountains.svg" with { type: "text" };
import trophy from "../../src/drawings/trophy.svg" with { type: "text" };
import diamond from "../../src/drawings/diamond.svg" with { type: "text" };
import { ringOf } from "../../worker/goal-words";
import type { IconName } from "../../worker/icons";
import { arcsOf } from "./ribbons";

/* The badges of the website: our own drawings, read when the page is built. A test gets no text here, so there the drawings stay empty. */

const FILES = {
  "puzzle-piece": puzzlePiece,
  skull: skull,
  "book-open": bookOpen,
  footprints: footprints,
  "treasure-chest": treasureChest,
  crown: crown,
  "moon-stars": moonStars,
  key: key,
  medal: medal,
  star: star,
  sword: sword,
  compass: compass,
  "rocket-launch": rocketLaunch,
  "paw-print": pawPrint,
  brain: brain,
  "music-notes": musicNotes,
  "shooting-star": shootingStar,
  mountains: mountains,
  trophy: trophy,
  diamond: diamond,
} satisfies Partial<Record<IconName, string>>;
export type Art = keyof typeof FILES;
export const ART = Object.keys(FILES) as Art[];

/** What stands inside the svg of a drawing. The lines alone are for a badge that is not won. */
const inside = (name: Art, won: boolean) => {
  const all = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(FILES[name])?.[1] ?? "";
  return won ? all : all.replace(/<path[^>]*opacity="0.2"[^>]*\/>/, "");
};
export const Drawing = ({ of, won = true }: { of: Art; won?: boolean }) => <svg className="art" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" dangerouslySetInnerHTML={{ __html: inside(of, won) }} />;

/** A badge as the app and the embed draw it: a disc, a ring with one arc for each level, and the drawing. */
export function Badge({ of, level = 1, levels = 1 }: { of: Art; level?: number; levels?: number }) {
  const { all, from } = ringOf(levels, level);
  return (
    <span className={level ? "badge won" : "badge"} aria-hidden="true">
      <svg viewBox="0 0 64 64">
        <circle className="disc" cx="32" cy="32" r="25" />
        <circle className="arcs" cx="32" cy="32" r="29.5" pathLength={levels} strokeDasharray={all} strokeDashoffset={from} transform="rotate(-90 32 32)" />
        {arcsOf(levels, level).map((dash, i) => (
          <circle key={i} className="lit-arc" cx="32" cy="32" r="29.5" transform="rotate(-90 32 32)" {...dash} />
        ))}
      </svg>
      <Drawing of={of} won={level > 0} />
    </span>
  );
}
