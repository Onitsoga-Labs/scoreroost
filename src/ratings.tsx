import { useState } from "react";
import type { RatingLine } from "../worker/contract";
import { LADDER } from "../worker/numbers";
import { api, useAct } from "./api";
import { useApp } from "./app";
import { usePost } from "./shared";
import { Ask, Button, Part, State, Trouble, count, useTell } from "./ui";

/** The ratings of one player, with the way back to the start for an owner or an admin. */
export function RatingsOf({ player }: { player: string }) {
  const { app, at } = useApp();
  const tell = useTell();
  const read = usePost(() => api<{ ratings: RatingLine[] }>(`${at}/players/ratings`, { method: "POST", body: { player } }));
  const [asked, setAsked] = useState<RatingLine>();
  const reset = useAct(async ({ ladder }: RatingLine) => {
    await api(`${at}/players/rating`, { method: "POST", body: { player, ladder } });
    await read.reload();
    setAsked(undefined);
    tell(`The rating is ${count(LADDER.start)} again.`);
  });
  if (read.problem) return <Part sign="ladder" title="Ratings"><Trouble problem={read.problem} retry={read.reload} /></Part>;
  if (!read.data?.ratings.length) return null; // Most apps have no ladder, so this stays quiet while it reads too.
  const may = app.may.manage && app.status === "live";
  return (
    <Part sign="ladder" title="Ratings">
      <ul className="holds">
        {read.data.ratings.map((one) => (
          <li key={one.ladder}>
            <div className="stack tight">
              <p><b className="mono">{count(one.rating)}</b> <span className="quiet">on</span> <code>{one.ladder}</code></p>
              <p className="quiet small">{one.games === 1 ? "1 match" : `${count(one.games)} matches`}{one.provisional && `. The rating moves faster in the first ${LADDER.first}`}</p>
              {one.disputes > 0 && <p className="small"><State is="warn">{one.disputes === 1 ? "1 match" : `${count(one.disputes)} matches`} where the games disagreed</State></p>}
            </div>
            {may && <Button onClick={() => setAsked(one)}>Reset<span className="sr"> the rating on {one.ladder}</span></Button>}
          </li>
        ))}
      </ul>
      {read.data.ratings.some(({ disputes }) => disputes > 0) && <p className="quiet small">A fair player can meet a cheater often. So a high number says that a look is worth it, and not who lied.</p>}
      {asked && (
        <Ask title={`Reset the rating on ${asked.ladder}?`} yes="Reset the rating" busy={reset.busy} problem={reset.problem} onYes={() => reset.act(asked)} onNo={() => (setAsked(undefined), reset.clear())}>
          <p>It goes from {count(asked.rating)} back to {count(LADDER.start)}, also on the board, and the disagreements back to 0. The matches still count. You can't undo it.</p>
        </Ask>
      )}
    </Part>
  );
}
