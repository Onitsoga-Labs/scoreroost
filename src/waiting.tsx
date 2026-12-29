import { useEffect, useState } from "react";
import { Link } from "react-router";
import { DAY } from "../worker/app-object/day";
import { formatScore } from "../worker/app-object/format";
import type { BoardLine, Waiting, WaitingLine } from "../worker/contract";
import { PROOFS } from "../worker/numbers";
import { useApp } from "./app";
import { api, isProblem, useAct, useData } from "./api";
import { SIGN } from "./signs";
import { Ask, Button, Fold, Loaded, Named, Part, State, When, Wrong, count, inKb, useNextLine } from "./ui";

type Said = { result: "counted" | "kept" | "refused"; reason?: string; unusual?: true };

/**
 * The scores of a board that wait for the yes of the developer's server. A person can answer too, for when that server is down. Also after `proof` went off, while some are left.
 * `named`: a period in words. `onCount` hears how many wait, and whether the oldest ends within a day, because the list stands under all the places. `onMark`: a yes gave the score a mark.
 */
export function WaitingScores({ board, named, onCount, onMark }: { board: BoardLine; named: (period: string) => string; onCount: (waits: { of: number; soon: boolean }) => void; onMark: () => void }) {
  const { app, at } = useApp();
  const { manage } = app.may;
  const waiting = useData<Waiting>(`${at}/boards/${board.key}/waiting`);
  const of = waiting.data?.of ?? 0;
  const oldest = waiting.data?.list[0];
  const soon = !!oldest && Date.parse(oldest.ends) - Date.now() - (app.ahead ?? 0) < DAY;
  useEffect(() => void onCount({ of, soon }), [of, soon]);
  const [on, setOn] = useState(""); // The line that the last answer was about.
  const [asked, setAsked] = useState<WaitingLine>();
  const wordsOf = ({ result, reason, unusual }: Said, ok: boolean) =>
    !ok ? "The score is refused."
    : result === "counted" ? `The score counts now.${unusual ? " It got a mark as unusual." : ""}`
    : reason ? "The score did not count, because the total would be too large."
    : `The board stays as it is. The player has ${board.mode === "first" ? "an earlier" : "a better"} score there, or this one is too old for it.`;
  const answer = useAct(async (line: WaitingLine, ok: boolean) => {
    setOn(line.id);
    next.from(waiting.data!.list.findIndex(({ id }) => id === line.id));
    let words = "This score was answered before, or its time was over.";
    try {
      const said = await api<Said>(`${at}/waiting`, { method: "POST", body: { id: line.id, ok } });
      words = wordsOf(said, ok);
      if (said.unusual) onMark();
    } catch (problem) {
      if (!isProblem(problem) || problem.code !== "no_proof") throw problem; // The server of the developer can be faster.
    }
    await waiting.reload();
    setAsked(undefined);
    return words;
  }, (words) => words);
  const next = useNextLine("waiting", answer.busy);
  if (!board.proof && !of && !waiting.problem) return null;
  const may = manage && app.status === "live";
  const score = (line: WaitingLine) => formatScore(line.score, board.shown);

  return (
    <Part id="waiting" sign="waiting" title="Waiting for your server">
      <p className="quiet">Your server says yes or no to each score. Without an answer, a score is deleted after {PROOFS.days} days.{may ? " If it was down, you can answer here." : !manage && ` If it was down, an owner or an admin of ${app.workspace.name} can answer here.`}</p>
      <Loaded from={waiting} height="6rem">
        {({ list: lines, of }) =>
          lines.length ? (
            <>
              <p><b>{of === 1 ? "One score waits." : `${count(of)} scores wait.`}</b>{of > lines.length && ` These are the oldest ${count(lines.length)}. The next ones show when these are answered.`}</p>
              {soon && <p><State is="warn">The oldest one is deleted within a day.</State></p>}
              <ul className="holds" ref={next.list}>
                {lines.map((line) => (
                  <li key={line.id}>
                    <div className="stack tight">
                      <span className="row">
                        <Link className="whole mono long" to={`/app/${app.id}/players#${encodeURIComponent(line.player)}`}>{line.player}</Link>
                        {line.name && <Named name={line.name} tag={line.tag} label={line.label} />}
                      </span>
                      <p><b className="mono">{score(line)}</b>{line.period && <span className="quiet"> for {named(line.period)}</span>}</p>
                      <p className="small quiet">sent <When time={line.at} ahead={app.ahead} /> · deleted <When time={line.ends} ahead={app.ahead} /> · recording of {inKb(line.bytes)}</p>
                    </div>
                    {may && (
                      <div className="row">
                        <Button icon={SIGN.done} busy={answer.busy && !asked && on === line.id} failed={!!answer.problem && !asked && on === line.id} disabled={answer.busy && on !== line.id} onClick={() => answer.act(line, true)}>It counts<span className="sr">: {score(line)} of {line.player}</span></Button>
                        <Button kind="danger" icon={SIGN.stop} disabled={answer.busy} onClick={() => (answer.clear(), setAsked(line))}>Refuse<span className="sr"> {score(line)} of {line.player}</span></Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="quiet">No score waits now.</p>
          )
        }
      </Loaded>
      <Fold title="How this works"><p className="quiet small">Your server gets a recording of each round, and answers. A score counts only after a yes. We don't show the recording.</p></Fold>
      {answer.problem && !asked && <Wrong>{answer.problem.message}</Wrong>}
      {asked && (
        <Ask sign="stop" title="Refuse this score?" yes="Refuse the score" busy={answer.busy} problem={answer.problem} onYes={() => answer.act(asked, false)} onNo={() => (setAsked(undefined), answer.clear())}>
          <p className="long">The score of {score(asked)} from <code>{asked.player}</code> is deleted with its recording, and never counts. You can't undo this. The player isn't told.</p>
        </Ask>
      )}
    </Part>
  );
}
