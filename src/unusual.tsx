import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { BoardLine, Unusual, UnusualLine } from "../worker/contract";
import { formatScore, nth } from "../worker/app-object/format";
import { UNUSUAL_DAYS } from "../worker/end-dates";
import { UNUSUAL } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { goesToo } from "./player-place";
import { type From, HIDDEN, HIDE, undoing, useUndone } from "./progress";
import { SIGN } from "./signs";
import { tell } from "./tell";
import { Ask, Button, Fold, Loaded, Named, Part, Pick, State, When, Wrong, useNextLine } from "./ui";

const idOf = ({ player, period }: UnusualLine) => `${player} ${period}`;

/** The scores of a board that got a mark, for a person to decide about. It is on the page of the board, and only while its setting is on. `named`: a period in words. `onCount` hears how many there are, because the list stands under all the places. */
export function UnusualScores({ board, named, onCount }: { board: BoardLine; named: (period: string) => string; onCount: (count: number) => void }) {
  const { app, at } = useApp();
  const { manage, clear } = app.may;
  const marks = useData<Unusual>(`${at}/boards/${board.key}/unusual`);
  useUndone(marks.reload);
  const count = marks.data?.list.length ?? 0;
  useEffect(() => void onCount(count), [count]);
  const [on, setOn] = useState(""); // The line that the last "It is fine" was about.
  const [asked, setAsked] = useState<{ what: "remove" | "hide"; line: UnusualLine }>();
  const [from, setFrom] = useState<From>("public");
  const fine = useAct(async (line: UnusualLine) => {
    setOn(idOf(line));
    next.from(marks.data!.list.findIndex((one) => idOf(one) === idOf(line)));
    const said = await api<{ fine: boolean }>(`${at}/boards/${board.key}/unusual/fine`, { method: "POST", body: { player: line.player, period: line.period } });
    await marks.reload();
    return said.fine;
  }, (fine) => (fine ? "The mark is gone, and the score stays." : "That mark was gone already."));
  const act = useAct(async ({ what, line }: NonNullable<typeof asked>) => {
    const { player, period, hidden_by_you } = line;
    next.from(marks.data!.list.findIndex((one) => idOf(one) === idOf(line)));
    const before: From = hidden_by_you ?? "nobody"; // Not `hidden`: that can be the player's own wish.
    if (what === "remove") {
      await api(`${at}/players/remove-entry`, { method: "POST", body: { player, board: board.key, period: period ?? undefined } });
      tell("The score is removed.");
    } else {
      const put = (from: From) => api(`${at}/players/hidden`, { method: "POST", body: { player, from } });
      await put(from);
      tell(HIDDEN[from], undoing(() => put(before), () => HIDDEN[before]));
    }
    await marks.reload();
    setAsked(undefined);
  }, null);
  const ask = (what: "remove" | "hide", line: UnusualLine) => (act.clear(), setFrom(line.hidden_by_you ? "everyone" : "public"), setAsked({ what, line }));
  const next = useNextLine("unusual", fine.busy || act.busy);
  const score = (line: UnusualLine) => formatScore(line.score, board.shown);

  return (
    <Part id="unusual" sign="unusual" title="Unusual scores">
      <p className="quiet">These scores are far better than what most good players reach here. That proves nothing, so look before you decide.{!(manage && clear) && ` An owner or an admin of ${app.workspace.name} can decide.`}</p>
      <Loaded from={marks} height="6rem">
        {({ list: lines }) =>
          lines.length ? (
            <ul className="holds" ref={next.list}>
              {lines.map((line) => (
                <li key={idOf(line)}>
                  <div className="stack tight">
                    <span className="row">
                      <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(line.player)}`}>{line.player}</Link>
                      {line.name && <Named name={line.name} tag={line.tag} label={line.label} />}
                      {line.hidden && <State is="none" icon={SIGN.hidden}>hidden from {line.hidden === "public" ? "the public" : "everyone"}</State>}
                    </span>
                    <p><b className="mono">{score(line)}</b> <span className="quiet">in {nth(line.place)} place{line.period && `, ${named(line.period)}`}</span></p>
                    <p className="small">{line.times.toLocaleString("en")} times further out than usual <span className="quiet">· marked <When time={line.at} ahead={app.ahead} /></span></p>
                  </div>
                  {(manage || clear) && (
                    <div className="row">
                      {manage && <Button busy={fine.busy && on === idOf(line)} failed={!!fine.problem && on === idOf(line)} disabled={fine.busy && on !== idOf(line)} onClick={() => fine.act(line)}>It is fine<span className="sr">: {score(line)} of {line.player}</span></Button>}
                      {clear && <Button kind="danger" icon={SIGN.delete} disabled={fine.busy} onClick={() => ask("remove", line)}>Remove the score<span className="sr"> of {line.player}</span></Button>}
                      {manage && app.status === "live" && <Button icon={SIGN.hidden} disabled={fine.busy} onClick={() => ask("hide", line)}>Hide the player<span className="sr"> {line.player}</span></Button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet">No score stands out now. We only check new scores, and only once this period or the one before it has {UNUSUAL.entries} players.</p>
          )
        }
      </Loaded>
      <Fold title="What a mark does"><p className="quiet small">A marked score counts like any other, and only your studio sees this list. The number compares two gaps: from a middle score to this one, and from a middle score to the best tenth. A mark goes away after {UNUSUAL_DAYS} days, and the score stays.</p></Fold>
      {fine.problem && <Wrong>{fine.problem.message}</Wrong>}
      {asked && (
        <Ask
          title={asked.what === "remove" ? "Remove this score?" : "Hide this player?"}
          yes={asked.what === "remove" ? "Remove the score" : "Hide the player"}
          calm={asked.what === "hide"}
          disabled={asked.what === "hide" && from === asked.line.hidden_by_you}
          busy={act.busy}
          problem={act.problem}
          onYes={() => act.act(asked)}
          onNo={() => setAsked(undefined)}
        >
          {asked.what === "remove" ? (
            <p className="long">The score of {score(asked.line)} from <code>{asked.line.player}</code> goes, and others move up.{goesToo(board)} A new result can put the player back.</p>
          ) : (
            <>
              <p className="long"><code>{asked.line.player}</code> is hidden on every board of this app, and the results stay. You can undo it on the player's page.</p>
              <Pick label="Who can't see this player" hideLabel value={from} onChange={setFrom} options={HIDE.filter(({ value }) => value !== "nobody")} />
              {!app.test_of && app.boards.some(({ steam }) => steam) && <p className="quiet small">When you hide a player whose scores go to Steam, we ask Steam to remove them there too. The player can notice that.</p>}
            </>
          )}
        </Ask>
      )}
    </Part>
  );
}
