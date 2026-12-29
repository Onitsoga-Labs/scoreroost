import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import type { BoardLine, LadderLine, ModuleRoomKindLine, Rewards, RoomKindLine, RulesModule, SavedRewards, Webhooks } from "../worker/contract";
import { listed } from "../worker/app-object/format";
import { NEAR_WARNING } from "../worker/consent";
import { MATCHMAKING, MODULE_ROOMS, ROOMS, STAND_INS } from "../worker/numbers";
import type { LadderInput, ModuleRoomKindInput, RoomKindInput } from "../worker/schemas";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Rules } from "./boards";
import { mayRooms, whyNoRooms } from "./live-rooms";
import { Need } from "./privacy";
import { useDirty, useNames, wrongName } from "./reward-kit";
import { actionsOf } from "./setup-form";
import { Gone } from "./shared";
import { SIGN, type Thing } from "./signs";
import "./settings.css";
import "./live-rooms.css";
import { Button, Check, Field, Fold, Go, Loaded, Num, Page, Part, Pick, Sign, State, Suggest, Wrong, count, wrongNumber } from "./ui";
import { SaveRow } from "./unsaved";

/* The forms of the rooms: a kind of match, a kind of module room, and a ladder. */

const None = ({ text }: { text: string }) => <Gone title="Rooms" text={text} to={`/app/${useApp().app.id}/rooms`} label="See the rooms" />;

/** Reads the setup and finds the line of the address. Without a key it is a new one. */
function Edit<List extends "rooms" | "ladders" | "module_rooms">({ list, most, one, children }: { list: List; most: number; one: string; children: (old: Rewards[List][number] | undefined, data: Rewards) => ReactNode }) {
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
/** Both kinds of rooms share the address of the form: `?module` is a module room kind. */
export const EditRoomKind = () => {
  const [query] = useSearchParams();
  return query.has("module") ? (
    <Edit list="module_rooms" most={MODULE_ROOMS.kinds} one="module room kind">{(old, data) => <ModuleKindForm key={old?.key ?? ""} old={old} data={data} />}</Edit>
  ) : (
    <Edit list="rooms" most={ROOMS.kinds} one="room kind">{(old, data) => <KindForm key={old?.key ?? ""} old={old} data={data} />}</Edit>
  );
};
export const EditLadder = () => <Edit list="ladders" most={ROOMS.ladders} one="ladder">{(old, data) => <LadderForm key={old?.key ?? ""} old={old} data={data} />}</Edit>;

/** A fold of settings that few change. It opens by itself once something in it is set, and never closes by itself. Also for tournament-form.tsx. */
export function More({ title, set, children }: { title: string; set: boolean; children: ReactNode }) {
  const open = useRef(set);
  open.current ||= set;
  return <Fold title={title} open={open.current}>{children}</Fold>;
}

/** The view of Rooms that lists each, and the name of its line there. */
const AFTER = { rooms: ["+kinds", "room"], ladders: ["+ladders", "ladder"], module_rooms: ["+module", "module-room"] } as const;

/** The frame of each. `item`: what a save sends, or null while something is missing, which `lacks` then names. */
function RoomSheet({ list, one, old, sign, item, lacks, why, children }: { list: keyof typeof AFTER; one: string; old?: { title: string; reads?: string }; sign: Thing; item: { key: string; title: string } | null; lacks: string; why?: (because: unknown) => string | undefined; children: ReactNode }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const [view, line] = AFTER[list];
  const back = `/app/${app.id}/rooms/${view}`;
  // The server explains it, so that this page and the engine cannot disagree.
  const { said, wrong, refused } = useCheck<SavedRewards>(`${at}/setup`, item ? JSON.stringify({ [list]: [item], check: true }) : "");
  const no = item && (refused && why?.(refused.because) || wrong);
  const reads = (item && said?.[list]?.[0]?.reads) || old?.reads;
  const { dirty, typed } = useDirty(!!old, item);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { [list]: [item], check: false } });
    go(`${back}#${line}-${item!.key}`);
  }, () => `The ${one} “${item!.title}” is ${old ? "saved" : "made"}.`);
  const submit = (e: FormEvent) => (e.preventDefault(), item && !no && void save.act());
  const label = old ? `Save the ${one}` : `Make the ${one}`;
  return (
    <Page logo={<Sign of={sign} />} title={old ? `Change ${old.title}` : `New ${one}`}>
      <form className="sheet under-form" onSubmit={submit} onChange={typed}>
        <div className="stack wide">{children}</div>
        <aside className="reads">
          <h2>What this {one} does</h2>
          <div aria-live="polite">{no ? <Wrong>{no}</Wrong> : reads ? <Rules reads={reads} /> : lacks && <p className="quiet">{lacks} Then you see here what it does.</p>}</div>
          {reads && !no && lacks && <p role="status">{lacks}</p>}
          {save.problem && <Wrong>{save.problem.message}</Wrong>}
          <div className="row">
            {old ? <SaveRow dirty={dirty} {...save.button} disabled={!item || !!no}>{label}</SaveRow> : <Button type="submit" kind="main" {...save.button} disabled={!item || !!no}>{label}</Button>}
            <Go to={back} kind="plain">Cancel</Go>
          </div>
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

/** Who judges the moves: the module in this copy, or a webhook, and whether it is on. Without one no match of this kind can be made, but the kind can be saved. */
function MoveHook() {
  const { app, at } = useApp();
  const hooks = useData<Webhooks>(`${at}/webhooks`);
  const own = useData<RulesModule>(`${at}/rules-module`);
  const link = (words: string) => <Link to={`/app/${app.id}/keys/webhooks`}>{words}</Link>;
  return (
    <div className="stack tight">
      <Loaded from={hooks} height="4rem">
        {({ webhooks }) => {
          const one = webhooks.find(({ events }) => events.includes("room.move"));
          if (own.data?.module?.can.judge)
            return (
              <>
                <p><State is={own.data.possible ? "good" : "warn"}>{own.data.possible ? "Your module judges the moves" : "This copy can't run your module"}</State></p>
                <p className="quiet small long">{own.data.possible ? "It runs in this copy, and no webhook is asked." : "Until it can, no match of this kind can start."} <Link to={`/app/${app.id}/rooms/+module`}>See the module</Link></p>
              </>
            );
          return (
            <>
              <p><State is={one && !one.off ? "good" : "warn"}>{!one ? "Nothing judges the moves yet" : one.off ? "The webhook that judges the moves is off" : "A webhook judges the moves"}</State></p>
              <p className="quiet small long">
                {!one ? (
                  <>Without one, no match of this kind can start. Save the room kind, then give one webhook the event “Judge the moves of a match”, or upload a module under Your module. {link("Go to the webhooks")}</>
                ) : one.off ? (
                  <>Until it's on, no match of this kind can start. {link("Turn it on")}</>
                ) : (
                  <>We ask <code>{new URL(one.url).host}</code> about each move. {link("See the webhook")}</>
                )}
              </p>
            </>
          );
        }}
      </Loaded>
      <p className="quiet small">So far this has only run in our own tests, so play a few whole matches before you release. <a href="/docs/match-rules">How your server judges a match</a></p>
    </div>
  );
}

/** Whether your server is told of the end of a match that it decides. A match waits for its result, and without one it doesn't count. */
function EndHook() {
  const { app, at } = useApp();
  const hooks = useData<Webhooks>(`${at}/webhooks`);
  return (
    <Loaded from={hooks} height="4rem">
      {({ webhooks }) => {
        const told = webhooks.some(({ events, off }) => !off && events.includes("room.finished"));
        return (
          <div className="stack tight">
            <p><State is={told ? "good" : "warn"}>{told ? "A webhook tells your server when a match ends" : "No webhook tells your server when a match ends"}</State></p>
            <p className="quiet small">
              {told ? `Your server has ${ROOMS.record.days} days to send the result.` : <>Give one the event “A match ended”, and turn it on. A match without a result after {ROOMS.record.days} days doesn't count. <Link to={`/app/${app.id}/keys/webhooks`}>Go to the webhooks</Link></>}
            </p>
          </div>
        );
      }}
    </Loaded>
  );
}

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
    missed: text(old?.missed),
    ladder: old?.ladder ?? "",
    rated: old?.rated ?? true,
    played: old?.counts_as?.played ?? "",
    won: old?.counts_as?.won ?? "",
    strangers: !!old?.matchmaking,
    wait: text(old?.matchmaking?.wait_seconds, "60"),
    match_on: old?.matchmaking?.match_on.join(", ") ?? "",
    wait_days: text(old?.matchmaking?.wait_days),
    leaves: !!old?.stand_ins,
    leaves_from: (old?.stand_ins?.from ?? "server") as NonNullable<RoomKindInput["stand_ins"]>["from"],
    offer: text(old?.stand_ins?.offer, String(STAND_INS.offer.usual)),
    keep: text(old?.stand_ins?.keep_days, String(STAND_INS.keep_days.usual)),
    rematch: old?.rematch ?? true,
    computers: old?.computers ?? false,
  }));
  const set = (some: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...some }));
  const { least, most, moves, turn, round, rounds, away, when_left, referee, missed, played, won, strangers, wait, wait_days, leaves_from, offer, keep, rated, rematch, computers } = draft;
  const free = moves === "free";
  const rules = referee === "rules"; // Your server says when a round is over, so the kind has none.
  const days = draft.days && !free;
  const fields = draft.match_on.split(/[\s,]+/).filter(Boolean);
  const usable = data.ladders.filter((one) => !one.off || one.key === old?.ladder);
  const ladders = usable.filter((one) => !rated || one.referee === (rules ? "server" : referee)); // Without a match that moves it, any ladder can find opponents.
  const ladder = ladders.some(({ key }) => key === draft.ladder) ? draft.ladder : null; // One with another referee does not go with this kind.
  // Your server plays the side of who is away, so it has to judge each move of a match for two that can wait.
  const missing = [!rules && "“Your server, move by move” under “Who says how it ended”", !days && "“Players can close the game between moves”", !(Number(least) === 2 && Number(most) === 2) && "exactly 2 players"].filter((one) => one !== false);
  const leaves = draft.leaves && !missing.length;

  const { seats, seconds } = ROOMS;
  const wrongSeats = !wrongNumber(least, seats.least, seats.most) && !wrongNumber(most, seats.least, seats.most) && Number(least) > Number(most) ? "This can't be lower than the fewest players." : undefined;
  const wrongFields = fields.length > MATCHMAKING.match_on ? `Use ${MATCHMAKING.match_on} names or fewer.` : fields.some((name) => !/^[a-z0-9_]{1,32}$/.test(name)) ? "Use small letters, numbers or _ for a name." : new Set(fields).size < fields.length ? "Name each one once." : undefined;
  const sound = [
    !wrongNumber(least, seats.least, seats.most) && !wrongNumber(most, seats.least, seats.most) && !wrongSeats,
    moves !== "turns" || !wrongNumber(turn, seconds.least, seconds.most),
    rules || (!wrongNumber(round, seconds.least, seconds.most, moves !== "together") && !wrongNumber(rounds, 1, ROOMS.rounds)),
    free || !wrongNumber(missed, 1, ROOMS.misses, true),
    days || !wrongNumber(away, ROOMS.away.least, ROOMS.away.most),
    referee === "none" || (!wrongName(played) && !wrongName(won)),
    !strangers || (!wrongNumber(wait, MATCHMAKING.wait.least, MATCHMAKING.wait.most) && !wrongFields && (!days || !wrongNumber(wait_days, 1, MATCHMAKING.days, true))),
    !leaves || (!wrongNumber(offer, 1, STAND_INS.offer.most) && !wrongNumber(keep, 1, STAND_INS.keep_days.most)),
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
          round_seconds: !rules && round.trim() ? Number(round) : null,
          rounds: rules ? 1 : Number(rounds),
          away_seconds: days ? null : Number(away),
          when_left,
          rematch,
          computers,
          referee,
          missed: !free && missed.trim() ? Number(missed) : null,
          ladder,
          rated: rated || !ladder,
          matchmaking: strangers ? { wait_seconds: Number(wait), match_on: fields, wait_days: days && wait_days.trim() ? Number(wait_days) : null } : null,
          stand_ins: leaves ? { from: leaves_from, offer: Number(offer), keep_days: Number(keep) } : null,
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
      <Part title="Players and turns">
        <div className="row bottom">
          <Num label="Fewest players" least={seats.least} most={seats.most} value={least} onChange={(least) => set({ least })} />
          <Field label="Most players" className="mono" inputMode="numeric" autoComplete="off" value={most} onChange={(most) => set({ most })} wrong={(most.trim() && wrongNumber(most, seats.least, seats.most)) || wrongSeats} />
        </div>
        <Pick
          label="Who moves when"
          hint={rules ? "Your own rules judge each move here, so they also say whose turn it is. That can be several players at once. For the other two, change “Who says how it ended” first." : undefined}
          value={moves}
          // Only a round in which all move at once needs an end. Our number for it goes again with it.
          onChange={(to) => set({ moves: to, round: to === "together" ? round || "30" : moves === "together" && round === "30" ? "" : round })}
          options={[
            { value: "turns", label: "One after the other", about: "As in chess. Only the player whose turn it is can move." },
            { value: "together", label: "All at the same time", about: "As in rock paper scissors. No one sees a move before the round is over.", disabled: rules },
            { value: "free", label: "Any time", about: "As in a race or a quiz. The others see every move right away.", disabled: rules },
          ]}
        />
        {moves === "turns" && <Num label="Seconds for a turn" hint={`Up to ${count(seconds.most)}, which is ${seconds.most / DAY} days.${long(turn)}${rules ? " Your server can give any turn another time." : ""}`} least={seconds.least} most={seconds.most} value={turn} onChange={(turn) => set({ turn })} />}
        {rules ? (
          <p className="quiet small">Your server also says when a round or the match is over, so there's nothing to set for rounds.</p>
        ) : (
          <>
            <Num label="Rounds" hint={`Up to ${ROOMS.rounds}. The match can end earlier.`} least={1} most={ROOMS.rounds} value={rounds} onChange={(rounds) => set({ rounds })} />
            <Num label="Seconds for a round" hint={`${moves === "together" ? "" : "Leave it empty for no limit."}${long(round)}`.trim() || undefined} least={seconds.least} most={seconds.most} optional={moves !== "together"} value={round} onChange={(round) => set({ round })} />
          </>
        )}
        {!free && (
          <div className="field">
            <Check label="Players can close the game between moves" about="For a match over days. Only missed turns or rounds cost a player their seat." checked={days} onChange={(days) => set({ days })} />
          </div>
        )}
      </Part>
      <Part title="The result">
        <Pick
          label="Who says how it ended"
          value={referee}
          onChange={(referee) => set({ referee })}
          options={[
            { value: "none", label: "No one", about: "The match is only for fun. No result is kept." },
            { value: "agree", label: "The players' games", about: "It counts when they all report the same. Two players who agree on a lie can still fake one, so give nothing of value for it." },
            { value: "server", label: "Your server, after the match", about: "When a match is over, your server checks it and sends back who won. Use this when ratings or rewards matter." },
            { value: "rules", label: "Your server, move by move", about: moves === "turns" ? "It checks each move, and says what every player sees and who moves next. Use this for hidden cards, or when no one should see a move that breaks the rules." : "For this, choose “One after the other” under “Who moves when” first. Your server can still let several players move at once.", disabled: moves !== "turns" },
          ]}
        />
        {referee === "server" && <EndHook />}
        {rules && <MoveHook />}
        {(referee !== "none" || !rated) && (
          <>
            {ladders.length > 0 ? (
              <Pick label="Ladder" hint={rated ? "Matches with strangers and those your server makes move its ratings. Matches with a code never do." : "Its ratings find opponents of about the same strength."} value={ladder ?? ""} onChange={(ladder) => set({ ladder })} options={[{ value: "", label: "None" }, ...ladders.map(({ key, title }) => ({ value: key, label: title }))]} />
            ) : (
              <p className="quiet small">For ratings you need a ladder where {referee === "agree" ? "the players' games decide" : "your server decides"} too. <Link to={`/app/${app.id}/rooms/ladders/+new`}>Make a ladder</Link></p>
            )}
            {usable.length > 0 && (ladder || !rated || !ladders.length) && (
              <div className="field">
                <Check label="Matches move these ratings" about="Turn it off to only find opponents with them. Then any ladder works here." checked={rated} onChange={(rated) => set({ rated })} />
              </div>
            )}
          </>
        )}
      </Part>
      <Part title="Finding others">
        <Check label="Players can look for a match" about="We put players of about the same rating together. Without this, they meet by a code, or your server puts them together." checked={strangers} onChange={(strangers) => set({ strangers })} />
        {strangers && (
          <>
            <Need of="matchmaking" />
            <Num label="Seconds to wait for others" least={MATCHMAKING.wait.least} most={MATCHMAKING.wait.most} value={wait} onChange={(wait) => set({ wait })} />
            {days && (
              <>
                <Num label="Days to wait with the game closed" hint={`Optional, from 1 to ${MATCHMAKING.days}. Empty: players only wait with the game open.`} least={1} most={MATCHMAKING.days} optional value={wait_days} onChange={(wait_days) => set({ wait_days })} />
                <Fold title="While they wait with the game closed">
                  <p className="quiet small">We keep looking, and the match can begin with nobody connected. Write a message for “A match is ready”, so that whoever waited hears of it.</p>
                </Fold>
              </>
            )}
            <Field label="Only players with the same" hint={`Optional. Up to ${MATCHMAKING.match_on} names that your game sends, such as language or map.`} className="mono" value={draft.match_on} onChange={(match_on) => set({ match_on })} maxLength={100} autoComplete="off" autoCapitalize="off" spellCheck={false} wrong={wrongFields} />
          </>
        )}
      </Part>
      <Part title="More settings">
        <More title="Leaving and missed turns" set={missed !== "" || (!days && away !== "60") || when_left !== "last"}>
          {days ? (
            <p className="quiet small">A room waits {ROOMS.waits.days / 24} days for players, or {ROOMS.waits.usual} hours if a guest made it. The match ends {ROOMS.life.days / 24} days after the last move, and after {ROOMS.life.most / 24} days at the latest. You can write a message for their turn, and a reminder before it runs out.</p>
          ) : (
            <Num label="Seconds to come back" hint="After that, a player who lost the connection loses their seat." least={ROOMS.away.least} most={ROOMS.away.most} value={away} onChange={(away) => set({ away })} />
          )}
          {!free && <Num label={`Missed ${moves === "turns" ? "turns" : "rounds"} until a player is out`} hint={`In a row, up to ${ROOMS.misses}. Leave it empty for our usual ${days ? 1 : ROOMS.missed}.`} least={1} most={ROOMS.misses} optional value={missed} onChange={(missed) => set({ missed })} />}
          <Pick
            label="When a player leaves for good"
            value={when_left}
            onChange={(when_left) => set({ when_left })}
            options={[
              { value: "last", label: "The others play on", about: "Whoever is left alone has won." },
              { value: "stop", label: "The match ends", about: "It doesn't count." },
            ]}
          />
        </More>
        {referee !== "none" && (
          <More title="Actions that a match counts" set={!!(played || won)}>
          <p className="hint">Optional. {referee !== "agree" ? "Streaks, achievements and rules can listen to them, as if your server had sent an event." : "Players could fake these, so they only reach streaks and achievements that take actions from the game."}</p>
          <div className="row bottom">
            <Suggest label="For every player" className="mono" value={played} onChange={(played) => set({ played })} choices={actions} maxLength={32} wrong={wrongName(played)} />
            <Suggest label="For the winner" className="mono" value={won} onChange={(won) => set({ won })} choices={actions} maxLength={32} wrong={wrongName(won)} />
          </div>
          </More>
        )}
        <More title="Playing against someone who is away" set={draft.leaves}>
          <Check
            label="Players can leave a team behind for others"
            about={missing.length ? `This needs ${listed(missing)}.` : "Or a deck, a base or the recording of a run. Others play against it while its owner is away, and your server plays that side."}
            checked={leaves}
            disabled={missing.length > 0}
            onChange={(leaves) => set({ leaves })}
          />
          {leaves && (
            <>
              <Need of="stand_ins" />
              <Pick
                label="Who saves it"
                value={leaves_from}
                onChange={(leaves_from) => set({ leaves_from })}
                options={[
                  { value: "server", label: "Your server", about: "The game can't save one itself." },
                  { value: "signed_in", label: "The game, for players who signed in", about: "We ask your server before we save it. Your server can save one too." },
                  { value: "everyone", label: "The game, for everyone", about: "Guests too, unless this room kind has a ladder. Then they have to sign in first." },
                ]}
              />
              <Num label="How many a player can choose from" hint={`From 1 to ${STAND_INS.offer.most}. We pick those with the nearest ratings.`} least={1} most={STAND_INS.offer.most} value={offer} onChange={(offer) => set({ offer })} />
              <Num label="Days until it is deleted" hint={`From 1 to ${STAND_INS.keep_days.most}, after the player last saved it.`} least={1} most={STAND_INS.keep_days.most} value={keep} onChange={(keep) => set({ keep })} />
              <p className="quiet small">So far this has only run in our own tests, so try it in your game before you release.</p>
            </>
          )}
        </More>
        <More title="Rematch and computer players" set={!rematch || computers}>
          <Check label="Rematch" about="When everyone wants another match, a new room opens with the same players." checked={rematch} onChange={(rematch) => set({ rematch })} />
          <Check label="Computer players" about={`The first player in a room can fill free seats with them. Your ${rules ? "server" : "game"} plays their moves.`} checked={computers} onChange={(computers) => set({ computers })} />
        </More>
      </Part>
      {names.onOff}
    </RoomSheet>
  );
}

/** The close codes of a new kind, as `moduleRoomKind` in worker/schemas.ts has them, and when each one is sent. */
export const CLOSES: [name: keyof ModuleRoomKindInput["close"], usual: number, label: string, hint: string][] = [
  ["moved", 4003, "Moved", "The same player opened a newer connection."],
  ["over", 4002, "Over", "The room has ended."],
  ["noisy", 4004, "Noisy", "A player sent too much."],
  ["old", 4005, "Old page", "The page has other rules than the room."],
];

function ModuleKindForm({ old, data }: { old?: ModuleRoomKindLine; data: Rewards }) {
  const names = useNames(data.module_rooms, old, "Only your studio sees it.", "No new room of this kind opens. Rooms that are open go on until they end.");
  const [place, setPlace] = useState<ModuleRoomKindInput["place"]>(old?.place ?? "eu");
  const [told, setTold] = useState(false);
  const [codes, setCodes] = useState(() => Object.fromEntries(CLOSES.map(([name, usual]) => [name, text(old?.close[name], String(usual))])));
  const [messages, setMessages] = useState(text(old?.messages, String(MODULE_ROOMS.messages.usual)));
  const [bytes, setBytes] = useState(text(old?.message_bytes, String(MODULE_ROOMS.message_bytes)));
  const asks = place === "near" && old?.place !== "near";
  const sound = CLOSES.every(([name]) => !wrongNumber(codes[name]!, 4000, 4999)) && !wrongNumber(messages, 1, MODULE_ROOMS.messages.most) && !wrongNumber(bytes, 1, MODULE_ROOMS.message_bytes);
  const item: ModuleRoomKindInput | null =
    names.ok && !names.taken && sound && (!asks || told)
      ? { key: names.key, title: names.title, off: names.off, place, close: Object.fromEntries(CLOSES.map(([name]) => [name, Number(codes[name])])) as ModuleRoomKindInput["close"], messages: Number(messages), message_bytes: Number(bytes) }
      : null;
  const lacks = item ? "" : names.taken ? "Write another key." : names.needs || (!sound ? "One field under More settings is not right yet." : "Tick the box about your privacy notice.");
  return (
    <RoomSheet list="module_rooms" one="module room kind" old={old} sign="room" item={item} lacks={lacks}>
      <Need of="module_rooms" />
      <p className="quiet small">A room opens once your module has a function <code>room</code> and a webhook takes <code>room.result</code>. Your server opens each one.</p>
      {names.fields}
      {old && <p className="quiet small">Rooms that are open keep the settings they began with.</p>}
      <Pick
        label="Where a match is stored"
        value={place}
        onChange={(to) => (setPlace(to), setTold(false))}
        options={[
          { value: "eu", label: "In the EU", about: "As the rest of your app." },
          { value: "near", label: "Near its players", about: "A shorter way for players far from Europe. Your server says where, for each room." },
        ]}
      />
      {place === "near" && (
        <Fold icon={SIGN.warning} title="Say this in your privacy notice" open>
          <p className="small">{NEAR_WARNING}</p>
          {asks && <Check label="Our privacy notice will say this" checked={told} onChange={setTold} />}
        </Fold>
      )}
      <More title="More settings" set={CLOSES.some(([name, usual]) => codes[name] !== String(usual)) || messages !== String(MODULE_ROOMS.messages.usual) || bytes !== String(MODULE_ROOMS.message_bytes)}>
          <fieldset className="field">
            <legend>Close codes</legend>
            <p className="hint">Your game reads these when we close a connection by ourselves. From 4000 to 4999.</p>
            <div className="row bottom">
              {CLOSES.map(([name, , label, hint]) => <Num key={name} label={label} hint={hint} least={4000} most={4999} value={codes[name]!} onChange={(to) => setCodes((now) => ({ ...now, [name]: to }))} />)}
            </div>
          </fieldset>
          <Num label={`Messages of one player in ${MODULE_ROOMS.messages.seconds} seconds`} hint={`Up to ${MODULE_ROOMS.messages.most}, and ${MODULE_ROOMS.messages.hour} times as many in an hour. Whoever sends more is closed as noisy.`} least={1} most={MODULE_ROOMS.messages.most} value={messages} onChange={setMessages} />
          <Num label="Largest message, in bytes" hint={`Up to ${count(MODULE_ROOMS.message_bytes)}.`} least={1} most={MODULE_ROOMS.message_bytes} value={bytes} onChange={setBytes} />
      </More>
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
          { value: "server", label: "Your server", about: "After the match or move by move. No one can make up a rating. Guests need to sign in to play for one." },
          { value: "agree", label: "The players' games", about: "Two players can agree on a lie, and one person can play against themselves. So these ratings can't give prizes." },
        ]}
      />
      {names.onOff}
    </RoomSheet>
  );
}
