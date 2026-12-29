import { useState } from "react";
import type { Counted, Replayed, Rewards, SavedRewards } from "../worker/contract";
import { useApp } from "./app";
import { api, useAct } from "./api";
import type { Kind } from "./reward-kit";
import { Button, Fold, Part, Wrong, count } from "./ui";

/*
 * What an edit would change: the last events of the log, counted with the setup of now and with the draft. Counts only, and nothing is saved.
 * Give it the draft as its `key`, so that an old answer does not stand beside a new draft.
 */

type Row = { what: string; now?: { n: number; players?: number }; then?: { n: number; players?: number } };

/** One line for each thing that either side counted. */
function rowsOf({ now, then }: Replayed, title: (list: "currencies" | "goals" | "rules" | "streaks", key: string) => string) {
  const rows = new Map<string, Row>();
  const put = (side: "now" | "then", { points, goals, rules, streaks }: Counted) => {
    const add = (what: string, n: number, players?: number) => rows.set(what, { ...rows.get(what), what, [side]: { n, players } });
    for (const one of points) add(`Points of ${title("currencies", one.currency)}`, one.amount, one.players);
    for (const one of goals) add(`${title("goals", one.goal)}, times it is reached`, one.times, one.players);
    for (const one of rules) add(`${title("rules", one.rule)}, times the rule runs`, one.times, one.players);
    for (const one of streaks) add(`${title("streaks", one.streak)}, longest run`, one.longest);
  };
  put("now", now);
  put("then", then);
  // What changes stands first.
  return [...rows.values()].map((row) => ({ ...row, by: (row.then?.n ?? 0) - (row.now?.n ?? 0) })).sort((a, b) => Number(!a.by) - Number(!b.by));
}

const Sum = ({ side }: { side: Row["now"] }) => (
  <span>
    {count(side?.n ?? 0)}
    {side?.players !== undefined && <span className="quiet small"> for {count(side.players)} {side.players === 1 ? "player" : "players"}</span>}
  </span>
);

function Totals({ rows }: { rows: ReturnType<typeof rowsOf> }) {
  return (
    <table className="table totals">
      <thead>
        <tr>
          <th scope="col">What</th>
          <th scope="col" className="n">As it is now</th>
          <th scope="col" className="n">With your change</th>
          <th scope="col" className="n">Difference</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ what, now, then, by }) => (
          <tr key={what}>
            <td data-name="What" className="long">{what}</td>
            <td data-name="As it is now" className="n"><Sum side={now} /></td>
            <td data-name="With your change" className="n"><Sum side={then} /></td>
            <td data-name="Difference" className="n">{by ? <b>{`${count(Math.abs(by))} ${by > 0 ? "more" : "fewer"}`}</b> : <span className="quiet">same total</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Replay({ kind, item, data }: { kind: Kind; item: object | null; data: Rewards }) {
  const { at } = useApp();
  const [said, setSaid] = useState<Replayed>();
  const run = useAct(async () => {
    const answer = await api<SavedRewards & { replay: Replayed }>(`${at}/setup`, { method: "POST", body: { [kind]: [item], check: true, replay: true } });
    setSaid(answer.replay);
  }, null);
  // The draft's own title wins: it may be new.
  const title = (list: "currencies" | "goals" | "rules" | "streaks", key: string) =>
    (kind === list && (item as { key?: string } | null)?.key === key ? (item as { title: string }).title : data[list].find((one) => one.key === key)?.title) ?? key;
  const rows = said ? rowsOf(said, title) : [];
  const [moved, same] = [rows.filter(({ by }) => by), rows.filter(({ by }) => !by)];
  return (
    <Part sign="again" title="What would change">
      <p className="quiet">Try this change on the last events of your log. Nothing is saved.</p>
      <div>
        <Button icon="arrows-clockwise" {...run.button} disabled={!item} onClick={run.act}>
          {said ? "Count again" : "Count the last events"}
        </Button>
      </div>
      <Fold title="How this works">
        <p className="quiet small">We take 100 events at most, from the last 7 days. Made-up players do them once with your setup as it is, and once with this change. It counts against today's limit, and stops when half of that is used.</p>
      </Fold>
      {run.problem && <Wrong>{run.problem.message}</Wrong>}
      <div role="status" className="stack">
        {said && !said.events && <p>Your log has no counted event from the last 7 days, so there is nothing to compare. Send an event, then count again.</p>}
        {said && said.events > 0 && (
          <>
            <p>
              Counted {count(said.events)} {said.events === 1 ? "event" : "events"} of {count(said.players)} {said.players === 1 ? "player" : "players"}.
              {rows.length === 0 ? " Neither setup gives anything for them." : rows.every(({ by }) => !by) && " Every total stays the same."}
            </p>
            {moved.length > 0 && <Totals rows={moved} />}
            {same.length > 0 && (
              <details>
                <summary>{same.length} {same.length === 1 ? "total stays" : "totals stay"} the same</summary>
                <Totals rows={same} />
              </details>
            )}
            {said.now.streaks.length + said.then.streaks.length > 0 && <p className="quiet small">The log keeps no time zone, so a streak's days go by UTC here.</p>}
          </>
        )}
      </div>
    </Part>
  );
}
