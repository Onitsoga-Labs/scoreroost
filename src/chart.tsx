import { type PointerEvent, type ReactNode, useState } from "react";
import { Figure, count } from "./ui";

/**
 * `part`: how much of the value is the lower part of a bar with two parts, or null when nobody counted that. `cells`: what the table says, when it is not the value alone.
 */
export type Bar = { name: string; value: number; about: ReactNode; part?: number | null; cells?: string[] };

/** The next round number that has a whole half, for the two lines of a chart. */
const roundUp = (n: number) => {
  const size = 10 ** Math.floor(Math.log10(Math.max(n, 1)));
  return Math.max([1, 2, 4, 6, 8, 10].find((step) => step * size >= n)! * size, 4);
};

/** The arrow keys read a chart too. The pointer goes through it, to what is drawn. */
const Reader = ({ what, at, last, says, onAt, onPick }: { what: string; at?: number; last: number; says: (at: number) => string; onAt: (at?: number) => void; onPick?: (at: number) => void }) => (
  <input type="range" className="reader" aria-label={what} min={0} max={last} value={at ?? last} aria-valuetext={says(at ?? last)} onChange={(e) => onAt(Number(e.target.value))} onFocus={() => onAt(at ?? last)} onBlur={() => onAt(undefined)} onKeyDown={(e) => e.key === "Enter" && onPick?.(at ?? last)} />
);

/**
 * One series of bars from zero, or with `parts` two that add up: the names of the lower and the upper part. A change of what it shows moves each bar to its new height. The table below it holds the same numbers, for a screen reader and to copy.
 * With `onPick`, a press on a bar, or Enter on it, opens it. `bare`: the page shows the numbers itself.
 */
export function Bars({ bars, what, names, parts, note, onPick, bare }: { bars: Bar[]; what: string; names: string[]; parts?: [string, string]; note?: string; onPick?: (at: number) => void; bare?: boolean }) {
  const [at, setAt] = useState<number>();
  const top = roundUp(Math.max(...bars.map(({ value }) => value)));
  const under = (e: React.MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(bars.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * bars.length)));
  };
  const find = (e: PointerEvent<HTMLElement>) => setAt(under(e));
  const shown = at === undefined ? undefined : bars[at];
  const cellsOf = ({ value, cells = [count(value)] }: Bar) => cells;
  const undivided = bars.some(({ part, value }) => part === null && value);
  return (
    <figure className="chart">
      <figcaption className="sr">{what}</figcaption>
      {parts && (
        <ul className="legend" aria-hidden="true">
          <li><i className="upper" />{parts[1]}</li>
          <li><i className="lower" />{parts[0]}</li>
          {undivided && <li><i className="undivided" />Not counted apart yet</li>}
        </ul>
      )}
      <div className="plot">
        <span className="guide" aria-hidden="true" style={{ bottom: "100%" }}><Figure n={top} /></span>
        <span className="guide" aria-hidden="true" style={{ bottom: "50%" }}><Figure n={top / 2} /></span>
        <div className="bars" aria-hidden="true" onPointerMove={find} onPointerDown={find} onPointerLeave={() => setAt(undefined)} onClick={onPick && ((e) => onPick(under(e)))}>
          {bars.map(({ name, value, part }, i) => (
            <i key={name} className={`${i === at ? "here" : ""} ${part === undefined ? "" : part === null ? "undivided" : "parted"}`} style={{ "--h": value / top, "--part": (part ?? 0) / top, "--i": i } as React.CSSProperties} />
          ))}
          {shown && (
            <div className={`tip ${at! > bars.length / 2 ? "before" : ""}`} style={{ "--x": (at! + 0.5) / bars.length } as React.CSSProperties}>
              <b>{shown.name}</b>
              {shown.about}
            </div>
          )}
        </div>
        <Reader what={what} at={at} last={bars.length - 1} says={(i) => `${bars[i]!.name}: ${cellsOf(bars[i]!).map((cell, n, { length }) => (length > 1 ? `${names[n + 1]} ${cell}` : cell)).join(", ")}`} onAt={setAt} onPick={onPick} />
      </div>
      <div className="ends" aria-hidden="true">
        <span>{bars[0]!.name}</span>
        <span>{bars.at(-1)!.name}</span>
      </div>
      {note && <p className="quiet small">{note}</p>}
      {!bare && (
        <details>
          <summary>Show as a table</summary>
          <table className="table">
            <thead>
              <tr>
                {names.map((name, i) => <th key={name} scope="col" className={i ? "n" : undefined}>{name}</th>)}
              </tr>
            </thead>
            <tbody>
              {bars.map((bar) => (
                <tr key={bar.name}>
                  <td data-name={names[0]} className="mono">{bar.name}</td>
                  {cellsOf(bar).map((cell, i) => <td key={i} data-name={names[i + 1]} className="n">{cell}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </figure>
  );
}

export type Trend = { name: string; values: number[] };
const short = (n: number) => n.toLocaleString("en", { notation: n >= 100_000 ? "compact" : "standard" });

/**
 * Up to 5 lines from zero over the same days, one for each thing that is compared. Each line has a color and a dash of its own,
 * so that color is never the only sign. The table below holds the same numbers, for a screen reader and to copy.
 */
export function Lines({ what, days, lines, called = (day) => `day ${day}`, first: head = "Day", note }: { what: string; days: number[]; lines: Trend[]; called?: (day: number) => string; first?: string; note?: string }) {
  const big = (day: number) => called(day).replace(/^d/, "D");
  const [at, setAt] = useState<number>();
  const top = roundUp(Math.max(...lines.flatMap(({ values }) => values)));
  const [first, last] = [days[0]!, days.at(-1)!];
  const x = (day: number) => (last === first ? 0.5 : (day - first) / (last - first));
  const find = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const here = (e.clientX - box.left) / box.width;
    setAt(days.reduce((best, day, i) => (Math.abs(x(day) - here) < Math.abs(x(days[best]!) - here) ? i : best), 0));
  };
  const day = at === undefined ? undefined : days[at];
  return (
    <figure className="chart">
      <figcaption className="sr">{what}</figcaption>
      <ul className="legend" aria-hidden="true">
        {lines.map(({ name }, i) => (
          <li key={name}>
            <svg viewBox="0 0 28 4" className="trend">
              <path className={`s${i + 1}`} d="M0 2h28" />
            </svg>
            <span className="long">{name}</span>
          </li>
        ))}
      </ul>
      <div className="plot">
        <span className="guide" aria-hidden="true" style={{ bottom: "100%" }}>{short(top)}</span>
        <span className="guide" aria-hidden="true" style={{ bottom: "50%" }}>{short(top / 2)}</span>
        <div className="bars" aria-hidden="true" onPointerMove={find} onPointerDown={find} onPointerLeave={() => setAt(undefined)}>
          <svg className="trend" viewBox="0 0 1000 1000" preserveAspectRatio="none">
            {/* A part of length 0 is drawn as a dot, so that one day alone is seen too. */}
            {lines.map(({ name, values }, i) => (
              <path key={name} className={`s${i + 1}`} d={days.length === 1 ? `M500 ${1000 - (values[0]! / top) * 1000}h0` : `M${values.map((value, n) => `${x(days[n]!) * 1000} ${1000 - (value / top) * 1000}`).join("L")}`} />
            ))}
          </svg>
          {day !== undefined && (
            <>
              <span className="cross" style={{ left: `${x(day) * 100}%` }} />
              <div className={`tip ${x(day) > 0.5 ? "before" : ""}`} style={{ "--x": x(day) } as React.CSSProperties}>
                <b>{big(day)}</b>
                {lines.map(({ name, values }) => (
                  <span key={name}>
                    {name}: {count(values[at!]!)}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
        <Reader what={what} at={at} last={days.length - 1} says={(i) => `${big(days[i]!)}. ${lines.map(({ name, values }) => `${name}: ${count(values[i]!)}`).join(", ")}`} onAt={setAt} />
      </div>
      <div className="ends" aria-hidden="true">
        <span>{called(first)}</span>
        <span>{called(last)}</span>
      </div>
      {note && <p className="quiet small">{note}</p>}
      <details>
        <summary>Show as a table</summary>
        <div className="scroll" tabIndex={0} role="group" aria-label={what}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{head}</th>
                {lines.map(({ name }) => (
                  <th key={name} scope="col" className="n">{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((one, n) => (
                <tr key={one}>
                  <td data-name={head} className="mono">{called(one).replace(/^day /, "")}</td>
                  {lines.map(({ name, values }) => (
                    <td key={name} data-name={name} className="n">{count(values[n]!)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
