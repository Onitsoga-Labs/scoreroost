import { type FormEvent, type ReactNode, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { BoardLine, LadderLine, Rewards, RoomKindLine, SavedRewards } from "../worker/contract";
import { MATCHMAKING, ROOMS } from "../worker/numbers";
import type { LadderInput, RoomKindInput } from "../worker/schemas";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Rules } from "./boards";
import { mayRooms, whyNoRooms } from "./live-rooms";
import { Need } from "./privacy";
import { useNames, wrongName } from "./reward-kit";
import { actionsOf } from "./setup-form";
import { Gone, SaveRow } from "./shared";
import type { Thing } from "./signs";
import "./settings.css";
import "./live-rooms.css";
import { Check, Field, Go, Loaded, Num, Page, Pick, Sign, Suggest, Wrong, count, useTell, wrongNumber } from "./ui";

/* The two forms of the rooms: a kind of match, and a ladder. */

const None = ({ text }: { text: string }) => <Gone title="Rooms" text={text} to={`/app/${useApp().app.id}/rooms`} label="See the rooms" />;

/** Reads the setup and finds the line of the address. Without a key it is a new one. */
function Edit<List extends "rooms" | "ladders">({ list, most, one, children }: { list: List; most: number; one: string; children: (old: Rewards[List][number] | undefined, data: Rewards) => ReactNode }) {
  const { key } = useParams();
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  if (!mayRooms(app)) return <None text={whyNoRooms(app)} />;
  return (
    <Loaded from={setup} height="60vh">
      {(data) => {
        const lines = data[list] as Rewards[List][number][];
        const old = lines.find((line) => line.key === key);
        if (key && !old) return <None text={`This app has no ${one} with that key.`} />;
        if (!key && lines.length >= most) return <None text={`An app can have ${most} of these. Change a ${one} that you no longer need.`} />;
        return children(old, data);
      }}
    </Loaded>
  );
}
export const EditRoomKind = () => <Edit list="rooms" most={ROOMS.kinds} one="room kind">{(old, data) => <KindForm key={old?.key ?? ""} old={old} data={data} />}</Edit>;
export const EditLadder = () => <Edit list="ladders" most={ROOMS.ladders} one="ladder">{(old, data) => <LadderForm key={old?.key ?? ""} old={old} data={data} />}</Edit>;

/** The frame of both. `item`: what a save sends, or null while something is missing, which `lacks` then names. */
function RoomSheet({ list, one, old, sign, item, lacks, why, children }: { list: "rooms" | "ladders"; one: string; old?: { title: string; reads: string }; sign: Thing; item: { key: string } | null; lacks: string; why?: (because: unknown) => string | undefined; children: ReactNode }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const tell = useTell();
  const back = `/app/${app.id}/rooms`;
  // The server explains it, so that this page and the engine cannot disagree.
  const { said, wrong, refused } = useCheck<SavedRewards>(`${at}/setup`, item ? JSON.stringify({ [list]: [item], check: true }) : "");
  const no = item && (refused && why?.(refused.because) || wrong);
  const reads = (item && said?.[list]?.[0]?.reads) || old?.reads;
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { [list]: [item], check: false } });
    tell(`The ${one} is ${old ? "saved" : "made"}.`);
    go(`${back}#${list === "rooms" ? "room" : "ladder"}-${item!.key}`);
  });
  const submit = (e: FormEvent) => (e.preventDefault(), item && !no && void save.act());
  return (
    <Page logo={<Sign of={sign} />} title={old ? `Change ${old.title}` : `New ${one}`}>
      <form className="sheet under-form" onSubmit={submit}>
        <div className="stack wide">{children}</div>
        <aside className="reads">
          <h2>What this {one} does</h2>
          <div aria-live="polite">{no ? <Wrong>{no}</Wrong> : reads ? <Rules reads={reads} /> : lacks && <p className="quiet">{lacks} Then you see here what it does.</p>}</div>
          {reads && !no && lacks && <p role="status">{lacks}</p>}
          <SaveRow save={save} disabled={!item || !!no} back={back}>{old ? `Save the ${one}` : `Make the ${one}`}</SaveRow>
        </aside>
      </form>
    </Page>
  );
}

const text = (n: number | null | undefined, usual = "") => (n === null || n === undefined ? usual : String(n));
const [DAY, HOUR] = [86_400, 3600];
/** Seconds as a person says them, for a hint under the field. */
const long = (seconds: string) => {
  const n = Number(seconds);
  if (!(n >= 120)) return "";
  const [by, word] = n >= DAY ? [DAY, "day"] : n >= HOUR ? [HOUR, "hour"] : [60, "minute"];
  const many = Math.round((n / by) * 10) / 10;
  return ` That's ${count(many)} ${word}${many === 1 ? "" : "s"}.`;
};

function KindForm({ old, data }: { old?: RoomKindLine; data: Rewards }) {
  const { app } = useApp();
  const names = useNames(data.rooms, old, "Only your studio sees it.", "No one can open a room of this kind any more. Matches that are being played can finish.");
  const [draft, setDraft] = useState(() => ({
    least: text(old?.seats.least, "2"),
    most: text(old?.seats.most, "2"),
    moves: (old?.moves ?? "turns") as RoomKindInput["moves"],
    turn: text(old?.turn_seconds, "30"),
    round: text(old?.round_seconds),
    rounds: text(old?.rounds, "1"),
    days: old?.away_seconds === null,
    away: text(old?.away_seconds, "60"),
    when_left: old?.when_left ?? "last",
    referee: old?.referee ?? "none",
    ladder: old?.ladder ?? "",
    played: old?.counts_as?.played ?? "",
    won: old?.counts_as?.won ?? "",
    strangers: !!old?.matchmaking,
    wait: text(old?.matchmaking?.wait_seconds, "60"),
    match_on: old?.matchmaking?.match_on.join(", ") ?? "",
    rematch: old?.rematch ?? true,
    computers: old?.computers ?? false,
  }));
  const set = (some: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...some }));
  const { least, most, moves, turn, round, rounds, away, when_left, referee, played, won, strangers, wait, rematch, computers } = draft;
  const free = moves === "free";
  const days = draft.days && !free;
  const fields = draft.match_on.split(/[\s,]+/).filter(Boolean);
  const ladders = data.ladders.filter((one) => one.referee === referee && (!one.off || one.key === old?.ladder));
  const ladder = ladders.some(({ key }) => key === draft.ladder) ? draft.ladder : null; // One with another referee does not go with this kind.

  const { seats, seconds } = ROOMS;
  const wrongSeats = !wrongNumber(least, seats.least, seats.most) && !wrongNumber(most, seats.least, seats.most) && Number(least) > Number(most) ? "This can't be lower than the fewest players." : undefined;
  const wrongFields = fields.length > MATCHMAKING.match_on ? `Use ${MATCHMAKING.match_on} names or fewer.` : fields.some((name) => !/^[a-z0-9_]{1,32}$/.test(name)) ? "Use small letters, numbers or _ for a name." : new Set(fields).size < fields.length ? "Name each one once." : undefined;
  const sound = [
    !wrongNumber(least, seats.least, seats.most) && !wrongNumber(most, seats.least, seats.most) && !wrongSeats,
    moves !== "turns" || !wrongNumber(turn, seconds.least, seconds.most),
    !wrongNumber(round, seconds.least, seconds.most, moves !== "together"),
    !wrongNumber(rounds, 1, ROOMS.rounds),
    days || !wrongNumber(away, ROOMS.away.least, ROOMS.away.most),
    referee === "none" || (!wrongName(played) && !wrongName(won)),
    !strangers || (!wrongNumber(wait, MATCHMAKING.wait.least, MATCHMAKING.wait.most) && !wrongFields),
  ].every(Boolean);
  const item: RoomKindInput | null =
    names.ok && !names.taken && sound
      ? {
          key: names.key,
          title: names.title,
          off: names.off,
          seats: { least: Number(least), most: Number(most) },
          moves,
          turn_seconds: moves === "turns" ? Number(turn) : null,
          round_seconds: round.trim() ? Number(round) : null,
          rounds: Number(rounds),
          away_seconds: days ? null : Number(away),
          when_left,
          rematch,
          computers,
          referee,
          ladder,
          matchmaking: strangers ? { wait_seconds: Number(wait), match_on: fields } : null,
          counts_as: referee !== "none" && (played || won) ? { ...(played && { played }), ...(won && { won }) } : null,
        }
      : null;
  const lacks = item ? "" : names.taken ? "Write another key." : names.needs || "One field is not right yet.";
  const actions = actionsOf(data).map((value) => ({ value }));
  return (
    <RoomSheet list="rooms" one="room kind" old={old} sign="room" item={item} lacks={lacks}>
      <Need of="rooms" />
      {names.fields}
      {old && <p className="quiet small">Matches that are being played keep the settings they began with.</p>}
      <fieldset className="field">
        <legend>How many play</legend>
        <div className="row bottom">
          <Num label="Fewest players" least={seats.least} most={seats.most} value={least} onChange={(least) => set({ least })} />
          <Field label="Most players" className="mono" inputMode="numeric" autoComplete="off" value={most} onChange={(most) => set({ most })} wrong={(most.trim() && wrongNumber(most, seats.least, seats.most)) || wrongSeats} />
        </div>
      </fieldset>
      <Pick
        label="Who moves when"
        value={moves}
        // Only a round in which all move at once needs an end. Our number for it goes again with it.
        onChange={(to) => set({ moves: to, round: to === "together" ? round || "30" : moves === "together" && round === "30" ? "" : round })}
        options={[
          { value: "turns", label: "One after the other", about: "As in chess. Only the player whose turn it is can move." },
          { value: "together", label: "All at the same time", about: "As in rock paper scissors. No one sees a move before the round is over." },
          { value: "free", label: "Any time", about: "As in a race or a quiz. The others see every move right away." },
        ]}
      />
      {moves === "turns" && <Num label="Seconds for a turn" hint={`Up to ${count(seconds.most)}, which is 7 days.${long(turn)}`} least={seconds.least} most={seconds.most} value={turn} onChange={(turn) => set({ turn })} />}
      <Num label="Rounds" hint={`Up to ${ROOMS.rounds}. The match can end earlier.`} least={1} most={ROOMS.rounds} value={rounds} onChange={(rounds) => set({ rounds })} />
      <Num label="Seconds for a round" hint={`${moves === "together" ? "" : "Leave it empty for no limit."}${long(round)}`.trim() || undefined} least={seconds.least} most={seconds.most} optional={moves !== "together"} value={round} onChange={(round) => set({ round })} />
      <fieldset className="field">
        <legend>When someone loses the connection</legend>
        <div className="stack">
          {!free && <Check label="Players can close the game between moves" about="For a match over days. Only a missed turn or round costs a player their seat. You can write a message for their turn, and a reminder before it runs out." checked={days} onChange={(days) => set({ days })} />}
          {!days && <Num label="Seconds to come back" hint="After that, they lose their seat." least={ROOMS.away.least} most={ROOMS.away.most} value={away} onChange={(away) => set({ away })} />}
        </div>
      </fieldset>
      <Pick
        label="When a player leaves for good"
        value={when_left}
        onChange={(when_left) => set({ when_left })}
        options={[
          { value: "last", label: "The others play on", about: "Whoever is left alone has won." },
          { value: "stop", label: "The match ends", about: "It doesn't count." },
        ]}
      />
      <Pick
        label="Who says how it ended"
        value={referee}
        onChange={(referee) => set({ referee })}
        options={[
          { value: "none", label: "No one", about: "The match is only for fun. No result is kept." },
          { value: "agree", label: "The players' games", about: "It counts when they all report the same. Two players who agree on a lie can still fake one, so give nothing of value for it." },
          { value: "server", label: "Your server", about: "It gets the whole record and decides. Use this when ratings or rewards matter." },
        ]}
      />
      {referee !== "none" && (
        <>
          {ladders.length > 0 ? (
            <Pick label="Ladder" hint="Matches with strangers and those your server makes move its ratings. Matches with a code never do." value={ladder ?? ""} onChange={(ladder) => set({ ladder })} options={[{ value: "", label: "None" }, ...ladders.map(({ key, title }) => ({ value: key, label: title }))]} />
          ) : (
            <p className="quiet small">For ratings you need a ladder where {referee === "agree" ? "the players' games decide" : "your server decides"} too. <Link to={`/app/${app.id}/rooms/ladders/+new`}>Make a ladder</Link></p>
          )}
          <fieldset className="field">
            <legend>Actions that a match counts</legend>
            <p className="hint">Optional. {referee === "server" ? "Streaks, achievements and rules can listen to them, as if your server had sent an event." : "Players could fake these, so they only reach streaks and achievements that take actions from the game."}</p>
            <div className="row bottom">
              <Suggest label="For every player" className="mono" value={played} onChange={(played) => set({ played })} choices={actions} maxLength={32} wrong={wrongName(played)} />
              <Suggest label="For the winner" className="mono" value={won} onChange={(won) => set({ won })} choices={actions} maxLength={32} wrong={wrongName(won)} />
            </div>
          </fieldset>
        </>
      )}
      <fieldset className="field">
        <legend>Strangers</legend>
        <div className="stack">
          <Check label="Players can look for a match" about="We put players of about the same rating together. Without this, they meet by a code, or your server puts them together." checked={strangers} onChange={(strangers) => set({ strangers })} />
          {strangers && (
            <>
              <Need of="matchmaking" />
              <Num label="Seconds to wait for others" least={MATCHMAKING.wait.least} most={MATCHMAKING.wait.most} value={wait} onChange={(wait) => set({ wait })} />
              <Field label="Only players with the same" hint={`Optional. Up to ${MATCHMAKING.match_on} names that your game sends, such as language or map.`} className="mono" value={draft.match_on} onChange={(match_on) => set({ match_on })} maxLength={100} autoComplete="off" autoCapitalize="off" spellCheck={false} wrong={wrongFields} />
            </>
          )}
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>More</legend>
        <Check label="Rematch" about="When everyone wants another match, a new room opens with the same players." checked={rematch} onChange={(rematch) => set({ rematch })} />
        <Check label="Computer players" about="The first player in a room can fill free seats with them. Your game plays their moves." checked={computers} onChange={(computers) => set({ computers })} />
      </fieldset>
      {names.onOff}
    </RoomSheet>
  );
}

/** Why a board can't show ratings, as `check` in worker/app-object/rooms.ts says it. */
const NOT_THIS: Record<string, string> = {
  archived: "This board is archived. Choose another one.",
  creations: "This board has a list for each creation. Choose another one.",
  ladder: "Another ladder uses this board. Choose another one.",
  mode: "This board doesn't keep the latest score. Choose another one.",
  order: "On this board the lowest score wins. Choose another one.",
  ties: "This board needs a second number for ties. Choose another one.",
  limits: "This board has limits for scores that a game sends. Choose another one.",
  prizes: "This board gives prizes, and players can fake these ratings. Let your server decide, or choose another board.",
  steam: "This board sends its scores to Steam, and players can fake these ratings. Let your server decide, or choose another board.",
};
/** What a ladder can use. The server has the last word. */
const fits = ({ mode, order, ties, archived }: BoardLine) => mode === "latest" && order === "high" && ties !== "tiebreak" && !archived;

function LadderForm({ old, data }: { old?: LadderLine; data: Rewards }) {
  const { app } = useApp();
  const names = useNames(data.ladders, old, "Only your studio sees it.", "No match changes a rating any more. The ratings are kept.");
  const boards = app.boards.filter((one) => one.key === old?.board || (fits(one) && !data.ladders.some(({ board }) => board === one.key)));
  const [board, setBoard] = useState(old?.board ?? boards[0]?.key ?? "");
  const fixed = old ? " It can't change once a player has a rating." : "";
  const [referee, setReferee] = useState<LadderInput["referee"]>(old?.referee ?? "server");
  const item: LadderInput | null = names.ok && !names.taken && board ? { key: names.key, title: names.title, off: names.off, board, referee } : null;
  const lacks = item ? "" : !board ? "Make a board first." : names.taken ? "Write another key." : names.needs || "One field is not right yet.";
  return (
    <RoomSheet list="ladders" one="ladder" old={old} sign="ladder" item={item} lacks={lacks} why={(because) => NOT_THIS[String(because)]}>
      <Need of="rooms" />
      {names.fields}
      {boards.length ? (
        <Pick label="Board that shows the ratings" hint={`No other score gets on it. A new period of the board starts everyone closer to the middle again.${fixed}`} value={board} onChange={setBoard} options={boards.map(({ key, title }) => ({ value: key, label: title }))} />
      ) : (
        <div className="stack">
          <p className="quiet">Ratings need a board of their own that keeps the latest score and puts the highest first. You don't have a free one yet.</p>
          <div><Go to={`/app/${app.id}/boards/+new`} icon="plus">New board</Go></div>
        </div>
      )}
      <Pick
        label="Who says how a match ended"
        hint={`The room kinds of this ladder need the same.${fixed}`}
        value={referee}
        onChange={setReferee}
        options={[
          { value: "server", label: "Your server", about: "No one can make up a rating. Guests need to sign in to play for one." },
          { value: "agree", label: "The players' games", about: "Two players can agree on a lie, and one person can play against themselves. So these ratings can't give prizes." },
        ]}
      />
      {names.onOff}
    </RoomSheet>
  );
}
