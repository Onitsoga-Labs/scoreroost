import type { CSSProperties, ReactNode } from "react";
import type { RunBy as Runs } from "../worker/contract";
import { Brand } from "./ui";

/* The door of the pages outside the app. Behind it hang the boards, with players that we made up. It opens as far as the person has come. */

/** How far it is open. 0 is the first look at the page. */
export const SHUT = -1;
export const OPEN = 1;
/** The person is through, and the night fills the page. */
export const IN = 2;

/** Each one is a wire, and `at` holds the scores of its players. The far ones come first. `y` and `rise` are parts of the height. */
const BOARDS = [
  { y: 50, rise: 13, at: [9, 21, 30, 36, 44, 49, 57, 61, 66, 74, 79, 87, 93] },
  { y: 63, rise: 12, at: [12, 25, 33, 46, 53, 58, 64, 72, 83, 88, 95] },
  { y: 78, rise: 11, at: [16, 28, 41, 48, 60, 67, 76, 85, 92] },
  { y: 97, rise: 9, at: [20, 37, 50, 62, 71, 88] },
];
const height = ({ y, rise }: { y: number; rise: number }, x: number) => y - rise * (x / 100) ** 1.7;
const STEPS = Array.from({ length: 26 }, (_, i) => i * 4);

/** Where to write to whoever runs this copy, and their notice. Each only when the desk has it. */
export const WaysTo = ({ contact, notice }: Runs) => (
  <>
    {contact && <a href={contact.includes("://") ? contact : `mailto:${contact}`}>Contact</a>}
    {contact && notice && " "}
    {notice && <a href={notice}>Privacy notice</a>}
  </>
);
/** Who runs this copy, for somebody who is about to give it their address. Nothing until the desk names somebody. */
export const RunBy = ({ by }: { by?: Runs }) => by && <p className="quiet small run-by"><span className="long">Run by <b>{by.name}</b>.</span> <WaysTo {...by} /></p>;

/** One of the pages outside the app: the door, and the one thing to do beside it. `long` is for a page with more to read, which gets a wider column. */
export const Gate = ({ open, long, children }: { open: number; long?: boolean; children: ReactNode }) => (
  <div className={`gate ${long ? "long" : ""} ${open === IN ? "in" : open === OPEN ? "open" : ""}`} style={{ "--open": Math.min(open, OPEN) } as CSSProperties}>
    <div className="scene">
      <div className="floor" />
      <div className="spill" />
      <div className="jamb" />
      <div className="night" aria-hidden="true">
        <div className="moon" />
        <div className="boards">
          {BOARDS.map((board) => (
            <div key={board.y} className="board">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                <polyline points={STEPS.map((x) => `${x},${height(board, x).toFixed(2)}`).join(" ")} />
              </svg>
              {board.at.map((x) => <i key={x} style={{ left: `${x}%`, top: `${height(board, x)}%` }} />)}
            </div>
          ))}
        </div>
      </div>
    </div>
    <div className="fore">
      <header>
        <Brand />
      </header>
      <main>{children}</main>
    </div>
  </div>
);
