/** The outline of an egg of `h` pixels that stands on 0, 0. The same solid as in site/home/egg.ts. */
export function outline(h: number) {
  const side = Array.from({ length: 17 }, (_, i) => {
    const y = -Math.cos((Math.PI * i) / 16);
    return [0.76 * Math.sqrt(Math.max(0, 1 - y * y)) * (1 + 0.17 * y) * (h / 2), (y * h) / 2 - h / 2] as const;
  });
  const back = side.slice(1, -1).reverse().map(([x, y]) => [-x, y] as const);
  return `M${[...side, ...back].map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`;
}
/** The eggs of the pictures that no script draws. Every page of the website has these two shapes: `#shell` and `#blue`. */
export const Eggs = () => (
  <svg className="defs" width="0" height="0" aria-hidden="true">
    <defs>
      <radialGradient id="shell-light" cx="0.64" cy="0.2" r="0.95">
        <stop className="s1" offset="0" />
        <stop className="s2" offset="0.46" />
        <stop className="s3" offset="1" />
      </radialGradient>
      <radialGradient id="egg-light" cx="0.64" cy="0.2" r="0.95">
        <stop className="e1" offset="0" />
        <stop className="e2" offset="0.46" />
        <stop className="e3" offset="1" />
      </radialGradient>
      <path id="shell" d={outline(22)} fill="url(#shell-light)" />
      <path id="blue" d={outline(36)} fill="url(#egg-light)" />
    </defs>
  </svg>
);

/** One egg in a line of text or in a list. An egg is a player, or one thing that a player did, and the words beside it say which. */
export const Egg = ({ blue }: { blue?: boolean }) => (
  <svg className="egg" viewBox="-14 -37 28 38" aria-hidden="true">
    <path d={outline(36)} fill={blue ? "url(#egg-light)" : "url(#shell-light)"} />
  </svg>
);
