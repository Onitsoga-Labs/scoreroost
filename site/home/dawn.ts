import { BOARDS, STEPS, after, flock, stepOf } from "../demo";
import { aside, egg, seats } from "./egg";
import { Rope, clamp, ride, stage } from "./string";

/* First light. The board of the first screen once more, with the same players and the visitor where they stand now. The sun is behind them. */

export function dawn(results: () => number[], onRound: (tell: () => void) => void) {
  const host = document.getElementById("last")!;
  const [board] = BOARDS;
  const others = seats(flock(board), STEPS);
  const rope = new Rope();
  const goal = () => stepOf(board, after(board, results()).score) / STEPS;
  const you = { u: goal(), y: 0, v: 0 };
  let [from, to, size] = [0, 1, 20];
  const ropeU = (u: number) => from + (to - from) * u;
  const load = () => rope.load([...others.map(({ u }) => [ropeU(u), 34 / others.length] as const), [ropeU(you.u), 14]]);
  const scene = stage(host, [rope], {
    layout(_, w, h) {
      size = w < 700 ? 17 : clamp(w * 0.022, 22, 34);
      rope.set(-10, w + 10, h * 0.72, h * 0.52);
      [from, to] = [0.05, 0.95];
      load();
    },
    frame: (dt) => ride(you, rope, ropeU(you.u), dt),
    draw(ctx) {
      const middle = rope.px(ropeU(you.u));
      for (const { u, side, deep, which, tilt } of others) {
        const at = ropeU(u);
        const x = rope.px(at) + side * size;
        const far = (x - middle) / (size * 1.3);
        egg(ctx, size, x + (deep ? 0 : aside(far, size)), rope.at(at) - deep * size * 0.3, which, { deep, angle: rope.lean(at) + tilt, dawn: true });
      }
      const at = ropeU(you.u);
      egg(ctx, size * 1.7, middle, rope.y0 + (rope.y1 - rope.y0) * at + you.y, -1, { angle: rope.lean(at) * 1.4, dawn: true });
    },
  });
  onRound(() => {
    you.u = goal();
    load();
    scene.wake();
  });
  return () => {
    rope.pluck(ropeU(you.u), 14, 0.045);
    scene.wake();
  };
}
