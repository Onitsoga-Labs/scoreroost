import { type FormEvent, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MINUTE, windowOf } from "../worker/app-object/day";
import type { BoardLine, GiftLine, Rewards, SavedRewards, TournamentLine } from "../worker/contract";
import { TOURNAMENTS } from "../worker/numbers";
import type { TournamentInput } from "../worker/schemas";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Moment, Rules, momentOf, written } from "./boards";
import { type GiftDraft, Gifts, type Goods, draftsOf, readGifts } from "./gift-picker";
import { useLooks } from "./looks";
import { CheckFirst, Need } from "./privacy";
import { useDirty, useNames } from "./reward-kit";
import { More } from "./room-forms";
import { Conditions, complete, unwritten } from "./rule-form";
import { type When, fromCondition, namesToEnter, namesToSeed, toCondition, wrongSide } from "./setup-form";
import { Gone, keyOf } from "./shared";
import "./settings.css";
import "./items.css";
import "./tournaments.css";
import { clockWords, mayCups, prizePlaces, whyNoCups } from "./tournaments";
import { Button, Check, Field, Go, Loaded, Num, Page, Part, Pick, Sign, Suggest, Wrong, count, putIn, takeOut, wrongNumber } from "./ui";
import { SaveRow } from "./unsaved";

/* The form of a tournament. The server says what it does and why it can't be: worker/app-object/tournament.ts. */

const None = ({ text }: { text: string }) => <Gone title="Tournaments" text={text} to={`/app/${useApp().app.id}/tournaments`} label="See the tournaments" />;

export function EditTournament() {
  const { key } = useParams();
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  if (!mayCups(app)) return <None text={whyNoCups(app)} />;
  return (
    <Loaded from={setup} height="60vh">
      {(data) => {
        const old = data.tournaments.find((one) => one.key === key);
        if (key && !old) return <None text="This app has no tournament with that key." />;
        if (!key && data.tournaments.length >= TOURNAMENTS.set_up) return <None text={`An app can have ${TOURNAMENTS.set_up} tournaments. Change one that you no longer need.`} />;
        return <Form key={old?.key ?? ""} old={old} data={data} />;
      }}
    </Loaded>
  );
}

/** Minutes as a person says them, for a hint under the field. */
const long = (minutes: string) => {
  const n = Number(minutes);
  if (!(n >= 120)) return "";
  const [by, word] = n >= 2880 ? [1440, "days"] : [60, "hours"];
  return ` That's ${count(Math.round((n / by) * 10) / 10)} ${word}.`;
};
const LENGTH = { never: Infinity, day: 1440, week: 10_080 } as const; // REPEATS of worker/schemas.ts, which would bring Zod into the page.
const REPEAT = { never: "Once", day: "Every day", week: "Every week" } as const;

/** What the server says about a board, as `wrongCups` and `plainBoard` name it. */
const NOT_THIS: Record<string, string> = {
  missing: "This board isn't there any more. Choose another one.",
  archived: "This board is archived. Choose another one.",
  creations: "This board has a list for each creation. Choose another one.",
  ladder: "This board shows the ratings of a ladder. Choose another one.",
  unchecked: "Games can send scores to this board that nobody checks. Choose another one.",
  window: "This board only keeps the last hours or days. Choose another one.",
};
/** What a tournament by score can use. The server has the last word. */
const fits = (board: BoardLine, data: Rewards) => !board.archived && !board.creations && !board.unchecked && !windowOf(board) && data.ladders.every((one) => one.board !== board.key);

type PrizeDraft = { to: string; gives: GiftDraft[] };
/** What the prizes say, or null while one is not right. */
function readPrizes(goods: Goods, drafts: PrizeDraft[], most: number): { to: number; gives: GiftLine[] }[] | null {
  const read = drafts.map(({ to, gives }) => ({ to: Number(to), gives: gives.length > TOURNAMENTS.gives ? null : readGifts(goods, gives) }));
  return read.every(({ to, gives }, i) => gives && !wrongNumber(drafts[i]!.to, 1, most) && (!i || to > read[i - 1]!.to)) ? (read as { to: number; gives: GiftLine[] }[]) : null;
}

type Kind = TournamentInput["kind"];
const FRESH: When = { any: false, rows: [] };

function Form({ old, data }: { old?: TournamentLine; data: Rewards }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const names = useNames(data.tournaments, old, "Players see it.", "It opens no new sign-up. One that is open or running goes on to its end.");
  const looks = useLooks("tournament", old, { title: names.title });
  const boards = app.boards.filter((one) => fits(one, data) || (old?.kind === "score" && one.key === old.board));
  const rooms = data.rooms.filter(({ key, off, referee, seats }) => (!off && (referee === "server" || referee === "rules") && seats.least === 2 && seats.most === 2) || (old && old.kind !== "score" && old.room === key));
  const [draft, setDraft] = useState(() => {
    const score = old?.kind === "score" ? old : undefined;
    const pairs = old && old.kind !== "score" ? old : undefined;
    const text = (n: number | null | undefined, usual: number | "") => String(n ?? usual);
    return {
      kind: (old?.kind ?? "knockout") as Kind,
      starts: written(old?.starts),
      repeats: (old?.repeats ?? "week") as TournamentInput["repeats"],
      sign_up: text(old?.sign_up_minutes, 1440),
      from: old?.from ?? ("signed_in" as TournamentInput["from"]),
      least: text(old?.least, 2),
      most: text(old?.most, TOURNAMENTS.players.usual),
      board: score?.board ?? boards[0]?.key ?? "",
      counts: score?.counts ?? ("best" as "best" | "total"),
      lasts: text(score?.lasts_minutes, 1440),
      late: score?.late ?? false,
      seed: pairs?.seed_by ?? "",
      best_of: String(pairs?.best_of ?? 1) as "1" | "3" | "5" | "7",
      ready: text(pairs?.ready_minutes, 0),
      round: text(pairs?.round_minutes, TOURNAMENTS.round.usual),
      pause: text(pairs?.break_minutes, TOURNAMENTS.pause.usual),
      room: pairs?.room ?? "",
      rounds: text(old?.kind === "swiss" ? old.rounds : null, ""),
      costs: !!old?.fee,
      currency: old?.fee?.currency ?? "",
      fee: text(old?.fee?.amount, ""),
      public: old?.public ?? false,
      tell: text(old?.tell_before, TOURNAMENTS.tell.usual),
    };
  });
  const set = (some: Partial<typeof draft>) => setDraft((now) => ({ ...now, ...some }));
  // Null: a condition that came over the API, deeper than this form shows. It stays as it is.
  const [shape] = useState(() => fromCondition(old?.when ?? null));
  const [when, setWhen] = useState<When>(shape ?? FRESH);
  const [prizes, setPrizes] = useState<PrizeDraft[]>(() => (old?.prizes ?? []).map(({ to, gives }) => ({ to: String(to), gives: draftsOf(gives as GiftLine[]) })));

  const { kind, starts, repeats, sign_up, from, least, most, board, counts, lasts, late, seed, best_of, ready, round, pause, room, rounds, costs, fee, tell: before } = draft;
  const byScore = kind === "score";
  const { players } = TOURNAMENTS;
  const mostPlayers = byScore ? players.score : players.matches;
  const usable = data.currencies.filter(({ key, off }) => !off || key === old?.fee?.currency);
  const currency = draft.currency || usable[0]?.key || "";
  const sides = namesToEnter(data);
  const seeds = namesToSeed(data);

  const start = momentOf(starts);
  const whole = start && Date.parse(start) % MINUTE === 0;
  const longest = Math.min(TOURNAMENTS.sign_up, LENGTH[repeats]);
  const leastSignUp = byScore && late ? 0 : 1;
  const longestScore = Math.min(TOURNAMENTS.lasts.most, LENGTH[repeats]);
  const wrongLeast = !wrongNumber(least, 2, mostPlayers) && !wrongNumber(most, 2, mostPlayers) && Number(least) > Number(most) ? "This can't be lower than the fewest players." : undefined;
  const wrongReady = !wrongNumber(ready, 0, TOURNAMENTS.ready) && !wrongNumber(round, 1, TOURNAMENTS.round.most) && Number(ready) >= Number(round) ? "A round has to be longer than this." : undefined;
  const conditions = shape ? (when.rows.every((row) => complete(row, sides)) ? toCondition(when) : undefined) : old!.when;
  const paid = readPrizes(data, prizes, mostPlayers);
  const sound = [
    whole,
    !wrongNumber(sign_up, leastSignUp, longest),
    !wrongNumber(least, 2, mostPlayers) && !wrongNumber(most, 2, mostPlayers) && !wrongLeast,
    !costs || (currency && !wrongNumber(fee, 1, TOURNAMENTS.fee)),
    !wrongNumber(before, 0, TOURNAMENTS.tell.most),
    byScore
      ? board && !wrongNumber(lasts, TOURNAMENTS.lasts.least, longestScore)
      : !wrongNumber(ready, 0, TOURNAMENTS.ready) && !wrongNumber(round, 1, TOURNAMENTS.round.most) && !wrongReady && !wrongNumber(pause, 0, TOURNAMENTS.pause.most) && (!seed || seeds.some(({ value }) => value === seed)),
    kind !== "swiss" || !wrongNumber(rounds, 1, TOURNAMENTS.rounds, true),
    conditions !== undefined,
    paid,
  ].every(Boolean);
  const all = {
    key: names.key,
    title: names.title,
    off: names.off,
    ...looks.settings,
    starts: start!,
    repeats,
    sign_up_minutes: Number(sign_up),
    from,
    least: Number(least),
    most: Number(most),
    when: conditions ?? null,
    fee: costs ? { currency, amount: Number(fee) } : null,
    prizes: (paid ?? []) as TournamentInput["prizes"],
    public: draft.public,
    tell_before: Number(before),
  };
  const pairs = { seed_by: seed || null, best_of: Number(best_of) as 1 | 3 | 5 | 7, ready_minutes: Number(ready), round_minutes: Number(round), break_minutes: Number(pause), room: room || null };
  const item: TournamentInput | null =
    !names.ok || names.taken || !sound
      ? null
      : kind === "score"
        ? { ...all, kind, board, counts, lasts_minutes: Number(lasts), late }
        : kind === "swiss"
          ? { ...all, kind, ...pairs, rounds: rounds.trim() ? Number(rounds) : null }
          : { ...all, kind, ...pairs };
  const lacks = item
    ? ""
    : names.needs ||
      (names.taken && "Write another key.") ||
      (byScore && !board && "Make a board first.") ||
      (!starts.trim() && "Write when it starts.") ||
      (when.rows.some(unwritten) && "Write both sides of the condition.") ||
      (prizes.some(({ gives }) => !gives.length) && "Add what each prize gives.") ||
      "One field is not right yet.";
  const { said, wrong, refused } = useCheck<SavedRewards>(`${at}/setup`, item ? JSON.stringify({ tournaments: [item], check: true }) : "");
  const no = item && ((refused && NOT_THIS[String(refused.because)]) || wrong);
  const reads = (item && said?.tournaments?.[0]?.reads) || old?.reads;
  const back = `/app/${app.id}/tournaments`;
  const { dirty, typed } = useDirty(!!old, item, looks.picked);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { tournaments: [await looks.withPictures(item!)], check: false } });
    go(`${back}#tournament-${names.key}`);
  }, () => `The tournament “${names.title}” is ${old ? "saved" : "made"}.`);
  const label = old ? "Save the tournament" : "Make the tournament";
  const submit = (e: FormEvent) => (e.preventDefault(), item && !no && void save.act());
  const change = (at: number, part: Partial<PrizeDraft>) => setPrizes(prizes.map((one, i) => (i === at ? { ...one, ...part } : one)));
  const places = prizePlaces(prizes.map(({ to }) => ({ to: Number(to) || 0 })));

  return (
    <Page logo={<Sign of="tournament" />} title={old ? `Change ${old.title}` : "New tournament"}>
      <form className="sheet under-form" onSubmit={submit} onChange={typed}>
        <div className="stack wide">
          <Need of="tournaments" />
          <CheckFirst of="tournaments" />
          {old && <p className="quiet small">A sign-up that is open and a tournament that is running keep the settings they began with.</p>}
          <Pick
            label="How it is played"
            value={kind}
            onChange={(kind) => set({ kind })}
            options={[
              { value: "knockout", label: "Knockout", about: "A bracket. Whoever loses a match is out." },
              { value: "swiss", label: "Swiss rounds", about: "Everyone plays every round, against someone with about as many points." },
              { value: "score", label: "By score", about: "Everyone plays at the same time, and the best score on a board wins." },
            ]}
          />
          {names.fields}
          <Part title="When">
            <Moment label="First start, in UTC" value={starts} onChange={(starts) => set({ starts })} />
            {start && <p className="hint">{whole ? `${clockWords(start)}.` : "Use a whole minute."}</p>}
            <Pick label="How often" hint={repeats === "never" ? undefined : "It goes by UTC, so where the clocks change in summer it starts an hour earlier or later for players."} value={repeats} onChange={(repeats) => set({ repeats })} options={(["never", "day", "week"] as const).map((value) => ({ value, label: REPEAT[value] }))} />
            <Num label="Minutes to sign up before the start" hint={`Up to ${count(longest)}.${long(sign_up)}`} least={leastSignUp} most={longest} value={sign_up} onChange={(sign_up) => set({ sign_up })} />
          </Part>
          <Part title="Players">
            <div className="row bottom">
              <Num label="Fewest players" least={2} most={mostPlayers} value={least} onChange={(least) => set({ least })} />
              <Field label="Most players" className="mono" inputMode="numeric" autoComplete="off" value={most} onChange={(most) => set({ most })} wrong={(most.trim() && wrongNumber(most, 2, mostPlayers)) || wrongLeast} />
            </div>
            <p className="hint">With fewer players at the start, it's cancelled. Up to {count(mostPlayers)}.</p>
          </Part>
          {byScore ? (
            <Part title="The score">
              {boards.length ? (
                <Pick label="Board" hint="Only scores that this board gets while the tournament runs count for it." value={board} onChange={(board) => set({ board })} options={boards.map(({ key, title }) => ({ value: key, label: title }))} />
              ) : (
                <p className="quiet">You need a board whose scores come from your server or are checked. <Link to={`/app/${app.id}/boards/+new`}>Make a board</Link></p>
              )}
              <Pick label="What counts" value={counts} onChange={(counts) => set({ counts })} options={[{ value: "best", label: "The best score" }, { value: "total", label: "All scores together" }]} />
              <Num label="Minutes that it lasts" hint={`Up to ${count(longestScore)}.${long(lasts)}`} least={TOURNAMENTS.lasts.least} most={longestScore} value={lasts} onChange={(lasts) => set({ lasts })} />
            </Part>
          ) : (
            <Part title="The matches">
              <Pick label="Best of" hint="Whoever wins more than half of the games wins the match." value={best_of} onChange={(best_of) => set({ best_of })} options={(["1", "3", "5", "7"] as const).map((value) => ({ value, label: value }))} />
              <Num label="Minutes for a round" hint={`Up to ${count(TOURNAMENTS.round.most)}. Then the clock decides what is still open.${long(round)}`} least={1} most={TOURNAMENTS.round.most} value={round} onChange={(round) => set({ round })} />
              {rooms.length > 0 ? (
                <Pick label="Where they play" hint="In a room, your server decides each game there, and the result comes here by itself." value={room} onChange={(room) => set({ room })} options={[{ value: "", label: "In your game" }, ...rooms.map(({ key, title }) => ({ value: key, label: title }))]} />
              ) : (
                <p className="quiet small">Your server sends the result of each game. To play the matches in live rooms, you need a room kind for 2 players where your server decides. <Link to={`/app/${app.id}/rooms/+new`}>Make a room kind</Link></p>
              )}
            </Part>
          )}
          <Part title="Prizes">
            <p className="hint">Optional, and paid once when it ends. Everyone who shares a place gets its prize.</p>
            {prizes.map((prize, i) => (
              <div key={keyOf(prize)} className="stack group" role="group" aria-label={`Prize ${i + 1}`}>
                <Field label="Up to place" hint={wrongNumber(prize.to, 1, mostPlayers) ? undefined : `${places[i]}.`} className="mono" inputMode="numeric" autoComplete="off" value={prize.to} onChange={(to) => change(i, { to })} wrong={(prize.to.trim() && wrongNumber(prize.to, 1, mostPlayers)) || (prize.to.trim() && i && Number(prize.to) <= Number(prizes[i - 1]!.to) ? "This has to be higher than in the prize before." : undefined)} />
                <Gifts label="What it gives" hint={`Up to ${TOURNAMENTS.gives} things.`} goods={{ ...data, goals: data.goals.filter((one) => one.for === "player" && !one.unchecked) }} kinds={["currency", "item", "goal"]} bundles most={TOURNAMENTS.gives} drafts={prize.gives} onChange={(gives) => change(i, { gives })} />
                <div>
                  <Button kind="plain" icon="trash" onClick={(e) => takeOut(e.currentTarget, () => setPrizes(prizes.filter((_, at) => at !== i)), '[data-add="prize"]')}>
                    Remove prize {i + 1}
                  </Button>
                </div>
              </div>
            ))}
            {prizes.length < TOURNAMENTS.prizes && (
              <div>
                <Button icon="plus" data-add="prize" onClick={() => putIn(() => setPrizes([...prizes, { to: String((Number(prizes.at(-1)?.to) || 0) + 1), gives: [] }]))}>
                  Add a prize
                </Button>
              </div>
            )}
          </Part>
          <Part title="Fee">
            <Check label="Entering costs something" about="In a currency that players earn in your game. It goes back to them if they leave before the start or the tournament is cancelled." checked={costs} onChange={(costs) => set({ costs })} />
            {costs &&
              (usable.length ? (
                <>
                  <Pick label="Currency" value={currency} onChange={(currency) => set({ currency })} options={usable.map(({ key, title }) => ({ value: key, label: title }))} />
                  <Num label="Fee" least={1} most={TOURNAMENTS.fee} value={fee} onChange={(fee) => set({ fee })} />
                  <p className="hint">Never use a currency that players can buy with real money, here or anywhere else. That can be gambling. <a href="/docs/tournaments#money">Why</a></p>
                </>
              ) : (
                <p className="quiet">This app has no currency yet. <Link to={`/app/${app.id}/rewards/currencies/+new`}>Make a currency</Link> first.</p>
              ))}
          </Part>
          <Part title="More settings">
            <More title="Description and pictures" set={!!(looks.settings.description || looks.settings.icon || looks.settings.banner || looks.picked)}>
              {looks.fields}
            </More>
            <More title="Signing up" set={from !== "signed_in" || before !== String(TOURNAMENTS.tell.usual) || late || when.rows.length > 0 || !shape}>
              <Pick
                label="Who signs players up"
                value={from}
                onChange={(from) => set({ from })}
                options={[
                  { value: "signed_in", label: "The game, and your server", about: "Only players who signed in. Guests can't enter from the game." },
                  { value: "server", label: "Only your server", about: "Your server decides who is in." },
                ]}
              />
              <Num label="Minutes before the start to remind players" hint="A message in the game's inbox, if you wrote a text for it. 0 sends none." least={0} most={TOURNAMENTS.tell.most} value={before} onChange={(tell) => set({ tell })} />
              {byScore && <Check label="Players can join while it runs" about="Only the scores that come after they join count." checked={late} onChange={(late) => set({ late })} />}
              <fieldset className="field">
                <legend>Who can enter</legend>
                {shape ? <Conditions when={when} onChange={setWhen} names={sides} hint="Optional. It is checked when a player signs up." /> : <p className="quiet">This condition came from your server or an agent, and has more levels than this form shows. It stays as it is.</p>}
              </fieldset>
            </More>
            {!byScore && (
              <More title="Match rules" set={ready !== "0" || pause !== String(TOURNAMENTS.pause.usual) || rounds !== "" || seed !== ""}>
                <Field label="Minutes to say they're there" hint={`Whoever doesn't loses the match. 0 to ${TOURNAMENTS.ready}, and with 0 nobody has to.`} className="mono" inputMode="numeric" autoComplete="off" value={ready} onChange={(ready) => set({ ready })} wrong={(ready.trim() && wrongNumber(ready, 0, TOURNAMENTS.ready)) || wrongReady} />
                <Num label="Minutes between rounds" hint="You can correct a result until this break is over. With 0, you can't once a round has ended." least={0} most={TOURNAMENTS.pause.most} value={pause} onChange={(pause) => set({ pause })} />
                {kind === "swiss" && <Num label="Rounds" hint={`Up to ${TOURNAMENTS.rounds}. Leave it empty, and the number of players decides.`} least={1} most={TOURNAMENTS.rounds} optional value={rounds} onChange={(rounds) => set({ rounds })} />}
                <Suggest label="Put players in order by" hint="Optional. The strongest meet late. Without it, the order is drawn." className="mono" value={seed} onChange={(to) => set({ seed: to.trim() })} choices={seeds} maxLength={64} wrong={seed && !seeds.some(({ value }) => value === seed) ? (wrongSide(seed, seeds) ?? "Choose a name from the list.") : undefined} />
              </More>
            )}
            <More title="Public results" set={draft.public}>
              <Check label="Public" about="Anyone with your public key can read the players and the results, for example on your website. Tell your players." checked={draft.public} onChange={(open) => set({ public: open })} />
            </More>
          </Part>
          {names.onOff}
        </div>
        <aside className="reads">
          <h2>What this tournament does</h2>
          <div aria-live="polite">{no ? <Wrong>{no}</Wrong> : reads ? <Rules reads={reads} /> : <p className="quiet">{lacks} Then you read here what it does.</p>}</div>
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
