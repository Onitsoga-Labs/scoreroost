import { nameOf } from "../home/people";

/*
 * The one-button game of /arcade-games: an egg runs along a wire, and one press hops over a gap. The same way for everybody.
 * One unit of the way is one point. test/market-arcade-games.test.ts plays it to the end and sends its scores to the real API.
 */

export const LENGTH = 3000;
/** Units in a second, `t` seconds after the start. */
const speed = (t: number) => Math.min(290, 112 + 13 * t);
const AIR = 0.56; // Seconds of one hop.
const HIGH = 36; // And its height.
const UP = (4 * HIGH) / AIR;
const DOWN = (8 * HIGH) / AIR ** 2;
const SOON = 0.12; // A press this short before the egg lands counts when it lands, and so late after the edge it still counts.

export type Gap = [from: number, wide: number];
/** Where the wire is cut. The first gap comes after more than two seconds, and later ones come closer and wider. */
export const GAPS: Gap[] = [];
for (let x = 292, i = 0, t = 2.3; x < LENGTH - 180; i++) {
  const v = speed(t);
  GAPS.push([Math.round(x), Math.round(v * AIR * (0.42 + Math.min(0.3, i * 0.03) + [0, 0.06, -0.04][i % 3]!))]);
  const pause = [1.2, 0.95, 1.3, 0.85, 1.1, 0.8][i % 6]!;
  x += v * pause;
  t += pause;
}
export const cut = (gaps: Gap[], x: number) => gaps.some(([from, wide]) => x > from && x < from + wide);

/** `y` is the height over the wire. `wants` is what is left of a press, in seconds, and `edge` how long ago the egg stood on the wire. */
export type Run = { x: number; y: number; v: number; t: number; wants: number; edge: number; state: "runs" | "falls" | "over"; score: number };
export const begin = (): Run => ({ x: 0, y: 0, v: 0, t: 0, wants: 0, edge: 0, state: "runs", score: 0 });
export const press = (run: Run) => void (run.wants = SOON);
/** One step of time. True when the egg comes back onto the wire. */
export function step(run: Run, dt: number) {
  run.t += dt;
  if (run.state === "over") return false;
  run.x += speed(run.t) * dt * (run.state === "falls" ? 0.35 : 1);
  if (run.state === "falls") {
    run.v -= DOWN * dt;
    run.y += run.v * dt;
    if (run.y < -170) run.state = "over";
    return false;
  }
  run.wants -= dt;
  const stood = run.y === 0 && run.v === 0;
  const gap = cut(GAPS, run.x);
  if (stood && !gap) run.edge = 0;
  else run.edge += dt;
  if (run.wants > 0 && stood) {
    run.v = UP;
    run.wants = 0;
  }
  if (run.v || run.y) {
    run.y += run.v * dt;
    run.v -= DOWN * dt;
  }
  if (run.x >= LENGTH) return end(run, "over"), false;
  if (run.y > 0 || (run.v > 0 && !stood)) return false;
  if (!gap) {
    const landed = run.v < 0;
    run.y = run.v = 0;
    return landed;
  }
  if (run.y < 0 || run.edge > SOON / 2) end(run, "falls");
  return false;
}
function end(run: Run, state: Run["state"]) {
  run.state = state;
  run.score = Math.min(LENGTH, Math.floor(run.x));
  if (state === "falls") run.v = Math.min(run.v, -30);
}

/* ---- The same game by turns, for whoever wants no movement ---- */

export const TURNS = 14;
export const PLACE = 75; // Points for one place.
/** Places without a wire. A step goes one place and a hop two. A hop needs a step before it. */
const HOLES = [4, 7, 12, 15, 20];
export const HOLE_GAPS: Gap[] = HOLES.map((place) => [place * PLACE - PLACE / 2, PLACE]);
export type Turns = { place: number; left: number; rested: boolean; state: "runs" | "over"; fell: boolean };
export const beginTurns = (): Turns => ({ place: 0, left: TURNS, rested: true, state: "runs", fell: false });
export function turn(now: Turns, move: "step" | "hop"): Turns {
  if (now.state === "over" || (move === "hop" && !now.rested)) return now;
  const place = now.place + (move === "hop" ? 2 : 1);
  const fell = HOLES.includes(place);
  const left = now.left - 1;
  return { place, left, rested: move === "step", fell, state: fell || !left ? "over" : "runs" };
}
/** Whoever falls gets what they had before. */
export const scoreOf = ({ place, fell }: Turns) => (place - (fell ? 1 : 0)) * PLACE;

/* ---- The board ---- */

export const LIMITS = { most: LENGTH, least_seconds: 2, most_each_second: 300 };
export const BOARD = { key: "best", title: "Best score", mode: "best", public: true, unchecked: true, run_code: true, ...LIMITS } as const;
/** What the board says to a score and the seconds since its code: the comparisons of worker/app-object/run.ts. */
export function refused(score: number, seconds: number) {
  if (score > LIMITS.most) return "out_of_range";
  return seconds < LIMITS.least_seconds || score > LIMITS.most_each_second * seconds ? "too_fast" : null;
}

export const OTHERS = [2710, 2380, 2145, 1890, 1722, 1540, 1398, 1275, 1160, 1088, 962, 905, 848, 770, 702, 655, 590, 518, 472, 431, 390, 352, 236];
const NAMES = OTHERS.map((_, i) => nameOf(i + 61));
export const placeOf = (score: number) => 1 + OTHERS.filter((other) => other > score).length;
export const OF = OTHERS.length + 1;
/** The board as a player reads it: the first three, and two on each side of them. `gap`: places are left out before this line. */
export function lines(score: number) {
  const all = [...OTHERS.map((score, i) => ({ score, who: NAMES[i]!, me: false })), { score, who: "You", me: true }].sort((a, b) => b.score - a.score || Number(a.me) - Number(b.me));
  const mine = all.findIndex(({ me }) => me);
  const shown = all.map((one, i) => ({ ...one, i, place: 1 + all.filter((other) => other.score > one.score).length })).filter(({ i }) => i < 3 || Math.abs(i - mine) < 3);
  return shown.map((one, n) => ({ ...one, gap: n > 0 && shown[n - 1]!.i !== one.i - 1 }));
}

/* ---- The three calls ---- */

export const EXAMPLE = { score: 1204, run: "Zt5cJq9xVb2mHnR7sKd4Lw1e" };
const SECRET = "Authorization: Bearer sr_ps_...";
export const calls = (round: number, run: string, score: number | null, reason: string | null = null, result = "counted") => [
  `POST /v1/public/sr_pk_.../players\n\n{}\n\n{ "player": "open-...", "secret": **"sr_ps_..."** }`,
  `POST /v1/public/sr_pk_.../runs\n${SECRET}\n\n{ "board": "best" }\n\n{ "run": **"${run}"** }`,
  score === null
    ? `POST /v1/public/sr_pk_.../events\n${SECRET}\nIdempotency-Key: round-${round}\n\n**Sent when the round ends.**`
    : `POST /v1/public/sr_pk_.../events\n${SECRET}\nIdempotency-Key: round-${round}\n\n{ "scores": [{\n  "board": "best",\n  "score": **${score}**,\n  "run": "${run}"\n}] }\n\n{ "duplicate": false, "scores": [{\n  "board": "best", "period": "",\n  "result": **"${reason ? "refused" : result}"**${reason ? `, "reason": **"${reason}"**` : ""}\n}] }`,
];
