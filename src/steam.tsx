import { useState } from "react";
import { Link } from "react-router";
import { MOST_STEAM_APP } from "../worker/sign-in-words";
import type { BoardLine, GoalLine, SteamLeaderboards, SteamSync } from "../worker/contract";
import { STEAM_GONE_DAYS } from "../worker/end-dates";
import { type Problem, api, useAct, useData } from "./api";
import { useApp } from "./app";
import { Turn } from "./player-settings";
import { Ask, Button, Field, Loaded, Part, Pick, State, Suggest, When, Wrong, count } from "./ui";

/* Scores and achievements on Steam: the part of an app's settings, the fields of a board and of a goal, and the question before all of it ends. */

type Now = { data?: SteamSync; problem?: Problem; reload: () => Promise<void> };
const many = (n: number, one: string, more = `${one}s`) => `${count(n)} ${n === 1 ? one : more}`;
const toStudio = (id: string) => `/app/s/${encodeURIComponent(id)}/settings/sign-in#steam`;

/* ---- The question before it ends ---- */

type First = "" | "off" | "stay";
/**
 * Nobody can take either answer back, so none is chosen for the person. `closed`: a backup is being loaded, and the players are not there yet.
 * `goes`: what is being deleted. Its data waits for the answer of Steam.
 */
export const TakeOff = ({ value, onChange, closed, goes }: { value: First; onChange: (value: First) => void; closed?: boolean; goes?: "app" | "studio" }) => (
  <div className="stack tight">
    <Pick
      label="Take our scores off Steam first?"
      value={value}
      onChange={onChange}
      options={[
        { value: "off", label: "Yes, ask Steam to remove them", about: closed ? "Not while a backup is being loaded." : goes ? `The ${goes} closes now. Its data is deleted once the scores are off Steam, within about ${STEAM_GONE_DAYS} days.` : `We keep the SteamIDs for that, for up to ${STEAM_GONE_DAYS} days.`, disabled: closed },
        { value: "stay", label: "No, leave them on Steam", about: "The SteamIDs are deleted now, so we can't ask later. You can still clear a leaderboard in Steamworks." },
      ]}
    />
    <p className="quiet small">Achievements stay unlocked on Steam either way.</p>
  </div>
);

/**
 * The same for a deletion and for a key. It asks only when scores go to Steam, and also when that couldn't be read, so that nobody leaves scores there without knowing.
 * `sent` goes into the body of the call. `open`: whether the question around it is there.
 */
export function useTakeOff<T>(from: { data?: T; problem?: Problem }, open: boolean, sends: (data: T) => boolean, closed?: boolean, goes?: "app" | "studio") {
  const [first, setFirst] = useState<First>("");
  const asks = open && (from.data ? sends(from.data) : !!from.problem);
  const waits = open && !from.data && !from.problem;
  return {
    ready: !waits && (!asks || !!first),
    sent: asks ? { take_off: first === "off" } : {},
    off: asks && first === "off",
    question: waits ? <div role="status" className="loading" style={{ height: "9rem" }}><span className="sr">Loading</span></div> : asks && (
      <>
        {from.problem && <p className="quiet small">We couldn't read whether scores go to Steam. If none do, either answer is fine.</p>}
        <TakeOff value={first} onChange={setFirst} closed={closed} goes={goes} />
      </>
    ),
    clear: () => setFirst(""),
  };
}

/* ---- The settings of an app ---- */

/** `goals`: not there for somebody who may only take things away. */
export function SteamPart({ from, goals }: { from: Now; goals?: GoalLine[] }) {
  const { app } = useApp();
  return (
    <Part sign="steam" title="Steam" alone>
      <p className="quiet">Your players' scores and achievements can show up on Steam too. Each app here connects with one Steam app of its own. <a href="/docs/steam">How it works</a></p>
      {app.for_children && <p className="quiet">This app is made for children, so nothing can go to Steam. <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></p>}
      {app.test_of ? (
        <p className="quiet">This is a test app, so it can't send made-up scores to Steam. Connect the live app. <Link to={`/app/${app.test_of.id}/settings/steam`}>Open the live app</Link></p>
      ) : (
        <Loaded from={from} height="14rem">{(now) => <div className="turns"><Sync now={now} goals={goals} reload={from.reload} /></div>}</Loaded>
      )}
    </Part>
  );
}

function Sync({ now, goals, reload }: { now: SteamSync; goals?: GoalLine[]; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const { choices, state, linked, removing } = now;
  const on = state === "on" || state === "paused";
  const live = app.status === "live";
  const [asked, setAsked] = useState<boolean>(); // What the switch should become.
  const [picked, setPicked] = useState("");
  const [first, setFirst] = useState<First>("");
  const to = choices.length === 1 ? choices[0] : choices.find((one) => String(one) === picked); // Of several, the person says which one.
  const nothing = !linked && !removing; // No score of ours can be there.
  const close = () => (setAsked(undefined), setFirst(""), save.clear());
  const save = useAct(async (on: boolean, takeOff?: boolean) => {
    const said = await api<SteamSync>(`${at}/steam`, on ? { method: "PUT", body: { app_id: to } } : { method: "DELETE", body: takeOff ? { take_off: true } : {} });
    await reload();
    close();
    return said;
  }, (said, on, _takeOff?: boolean) => (on ? "The app is connected. Now pick what goes to Steam." : said.state === "leaving" ? "We're asking Steam to remove the scores." : "The app is disconnected from Steam."));
  return (
    <Turn id="steam-sync" needs={state === "leaving" ? undefined : "steam_sync"} name="Send scores to Steam" on={on} disabled={on ? !app.may.clear : !live || !app.may.manage || state === "leaving" || !choices.length} onChange={setAsked} about="A new score goes to the leaderboard that you pick on Steam, and an achievement unlocks there. Only for players who said yes in your game.">
      {state === "off" && !app.for_children && !choices.length && (
        <p>No Steam app is ready to connect. <Link to={toStudio(app.workspace.id)}>Add its App ID and key in the studio's settings</Link>. <span className="quiet">If another app of this studio uses it, disconnect it there first.</span></p>
      )}
      {state === "leaving" && <Leaving now={now} busy={save.busy} onEnd={() => setAsked(false)} reload={reload} />}
      {on && <Works now={now} goals={goals} reload={reload} />}
      {asked && (
        <Ask sign="steam" title="Send scores to Steam?" yes="Connect the app" calm disabled={!to} busy={save.busy} problem={save.problem} onYes={() => save.act(true)} onNo={close}>
          {choices.length > 1 ? <Pick label="Which Steam app, by its App ID" value={picked} onChange={setPicked} options={choices.map((one) => ({ value: String(one), label: String(one) }))} /> : <p>The scores go to App ID <span className="mono">{to}</span>.</p>}
          <p>Nothing is sent until a player says yes in your game. Everyone can then see their scores and achievements on Steam, under their name there.</p>
        </Ask>
      )}
      {asked === false && (
        <Ask sign="steam" title={state === "leaving" ? "Disconnect it now?" : "Stop sending scores to Steam?"} yes="Disconnect the app" disabled={state !== "leaving" && !nothing && !first} busy={save.busy} problem={save.problem} onYes={() => save.act(false, state !== "leaving" && first === "off")} onNo={close}>
          {state === "leaving" ? (
            <p>We stop asking, and the SteamIDs are deleted now. Scores that Steam hasn't removed yet stay there.</p>
          ) : (
            <>
              <p>{nothing ? "No player said yes yet, so nothing of theirs is on Steam." : "The app is disconnected, and players have to say yes again if you connect it later."} Boards and achievements keep the leaderboards and names that you picked.</p>
              {!nothing && <TakeOff value={first} onChange={setFirst} closed={app.status === "restoring"} />}
            </>
          )}
        </Ask>
      )}
    </Turn>
  );
}

const Again = ({ reload }: { reload: () => Promise<void> }) => {
  const read = useAct(reload, null); // It only reads.
  return <Button kind="plain" busy={read.busy} onClick={() => read.act()}>Read the numbers again</Button>;
};

function Leaving({ now: { app_id, linked, removing, until }, busy, onEnd, reload }: { now: SteamSync; busy: boolean; onEnd: () => void; reload: () => Promise<void> }) {
  return (
    <>
      <p className="row"><State is="wait">Scores are coming off Steam</State>{app_id && <span>App ID <span className="mono">{app_id}</span></span>}</p>
      <p>We're asking Steam to remove them{!linked && removing > 0 && `, and ${many(removing, "score is", "scores are")} left`}. When that's done, the app is disconnected and the SteamIDs are deleted. That happens <When time={until} /> at the latest.</p>
      <div className="row">
        <Button kind="danger" disabled={busy} onClick={onEnd}>Disconnect it now</Button>
        <Again reload={reload} />
      </div>
    </>
  );
}

/** What goes to Steam now, whether it arrives, and what to do when it does not. */
function Works({ now, goals, reload }: { now: SteamSync; goals?: GoalLine[]; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const { app_id, state, why, until, linked, waiting, failed, too_large, removing, not_removed, calls_today } = now;
  const live = app.status === "live";
  const again = useAct(async () => {
    await api(`${at}/steam/again`, { method: "POST" });
    await reload();
  }, "Everything goes to Steam again. With many players that takes a while.");
  const goes = [
    ...app.boards.filter(({ steam }) => steam).map(({ key, title, steam }) => ({ to: `/app/${app.id}/boards/${key}/edit`, title, at: String(steam) })),
    ...(goals ?? []).filter(({ steam }) => steam?.length).map(({ key, title, steam }) => ({ to: `/app/${app.id}/rewards/goals/${key}`, title, at: steam!.join(", ") })),
  ];
  const boards = app.boards.filter(({ steam }) => steam).length;
  const none = !!goals && !goes.length;
  return (
    <>
      <p className="row">
        {why === "steam_refused" ? <State is="bad">Steam refuses the key</State> : state === "paused" ? <State is="wait">Paused for a while</State> : !live ? <State is="wait">Waits for the app</State> : none ? <State is="warn">Nothing is picked yet</State> : <State is="good">Connected</State>}
        <span>App ID <span className="mono">{app_id}</span></span>
      </p>
      {why === "steam_refused" && <p>Nothing is sent now. Check in Steamworks that the key still works for this app, or <Link to={toStudio(app.workspace.id)}>replace it in the studio's settings</Link>. With a new key it goes on at once. We try the old one again <When time={until} />.</p>}
      {why === "steam_slow" && <p>Steam asked us to slow down. It goes on by itself <When time={until} />.</p>}
      {!live && <p className="quiet">New scores wait until the app is open again. We still ask Steam to remove what has to go.</p>}

      {none && <p>Open <Link to={`/app/${app.id}/boards`}>a board</Link> and pick its leaderboard on Steam, or open <Link to={`/app/${app.id}/rewards`}>an achievement</Link> and add its name there. You find both under “Steam” in the form.</p>}
      {goes.length > 0 && (
        <details>
          <summary>{[boards > 0 && many(boards, "board"), goes.length > boards && many(goes.length - boards, "achievement")].filter(Boolean).join(" and ")} {goes.length === 1 ? "goes" : "go"} to Steam</summary>
          <ul className="tries at-steam">
            {goes.map(({ to, title, at }) => <li key={to}><Link to={to}>{title}</Link><span className="mono small quiet long">{at}</span></li>)}
          </ul>
        </details>
      )}

      <dl className="facts">
        <div><dt>Players who said yes</dt><dd>{count(linked)}</dd></div>
        <div><dt>Waiting to be sent</dt><dd>{count(waiting)}</dd></div>
        <div><dt>Calls to Steam today</dt><dd>{count(calls_today)}</dd></div>
      </dl>
      {(failed > 0 || too_large > 0 || removing > 0 || not_removed > 0) && (
        <ul className="dots">
          {failed > 0 && <li>Steam didn't take the scores or achievements of {many(failed, "player")}. Check the numbers and names that you picked. We try a player again when something of theirs changes, or when you send everything again.</li>}
          {too_large > 0 && <li>{many(too_large, "score is", "scores are")} too large or too small for Steam, so {too_large === 1 ? "it isn't" : "they aren't"} sent. Steam takes whole numbers from -2,147,483,648 to 2,147,483,647.</li>}
          {removing > 0 && <li>We're asking Steam to remove {many(removing, "score")}.</li>}
          {not_removed > 0 && <li>Steam didn't remove {many(not_removed, "score")} within {STEAM_GONE_DAYS} days. You can remove {not_removed === 1 ? "it" : "them"} in Steamworks.</li>}
        </ul>
      )}
      <div className="row">
        {app.may.manage && <Button {...again.button} disabled={!live || none || !linked} onClick={() => again.act()}>Send everything again</Button>}
        <Again reload={reload} />
      </div>
      {again.problem && <Wrong>{again.problem.message}</Wrong>}
    </>
  );
}

/* ---- In the form of a board ---- */

const MOST_IN_LIST = 200; // Steam allows thousands, and nobody reads that many. Typing finds the rest.

/** Why this board can't send to that leaderboard, or nothing. */
export function wrongLeaderboard(text: string, key: string, boards: Only<BoardLine, "key" | "title" | "steam">[]) {
  const typed = text.trim();
  if (!typed) return undefined;
  if (!/^\d+$/.test(typed) || !Number(typed) || Number(typed) > MOST_STEAM_APP) return "Pick a leaderboard from the list, or write its number.";
  const other = boards.find((one) => one.key !== key && one.steam === Number(typed));
  return other && `“${other.title}” goes there already. Each leaderboard takes one board.`;
}
type Only<T, K extends keyof T> = { [P in K]: T[P] };

/** Whether the form of a board or a goal has a part about Steam: when the app is connected, or when something is picked from before. */
export function useSteam(picked: boolean) {
  const { app, at } = useApp();
  const { data } = useData<SteamSync>(app.may.manage && !app.test_of ? `${at}/steam` : null);
  const on = data?.state === "on" || data?.state === "paused";
  return { on, shows: on || picked, known: !!data || !!app.test_of };
}
type Has = ReturnType<typeof useSteam>;

/** Says when what is picked goes nowhere now. */
function NotNow({ has }: { has: Has }) {
  const { app } = useApp();
  if (app.test_of) return <p className="quiet">A test app sends nothing to Steam.</p>;
  if (has.on || !has.known) return null;
  return <p><State is="none">Not sent now</State> This app isn't connected with Steam. <Link to={`/app/${app.id}/settings/steam`}>Connect it in the settings</Link></p>;
}

export function BoardSteam({ value, onChange, wrong, resets, game, has }: { value: string; onChange: (value: string) => void; wrong?: string; resets: boolean; game: boolean; has: Has }) {
  const { app, at } = useApp();
  const [open, setOpen] = useState(!!value);
  // Each read asks Steam, so only for somebody who looks.
  const list = useData<SteamLeaderboards>(open && has.on && !resets && app.may.manage ? `${at}/steam/leaderboards` : null);
  if (!has.shows) return null;
  const all = list.data?.leaderboards ?? [];
  const typed = value.trim().toLowerCase();
  const mine = all.find(({ id }) => String(id) === typed);
  const fits = (mine || !typed ? all : all.filter(({ id, name }) => `${id} ${name}`.toLowerCase().includes(typed))).slice(0, MOST_IN_LIST);
  return (
    <details className="more" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Steam{wrong && !resets && <State is="warn">needs a change</State>}</summary>
      <div className="stack">
        {resets ? (
          <p className="quiet">A leaderboard on Steam never starts again and keeps old scores, so only a board for all time, or one that runs once, can go there.{value && " Its scores stop going to Steam when you save."}</p>
        ) : !app.may.manage ? (
          <p className="quiet">The scores go to leaderboard <span className="mono">{value}</span> on Steam. Only an owner or an admin can change that.</p>
        ) : (
          <>
            <NotNow has={has} />
            <Suggest
              label="Leaderboard on Steam"
              hint={<>{all.length ? "Type a part of its name, or its number." : "Its number from Steamworks."} Leave it empty to send nothing. In Steamworks, set Writes to Trusted, and use the same order as here.</>}
              className="mono"
              value={value}
              onChange={onChange}
              choices={fits.map(({ id, name }) => ({ value: String(id), about: name }))}
              wrong={wrong && !(fits.length && !/^\d+$/.test(typed)) ? wrong : undefined}
              maxLength={128}
            />
            <div aria-live="polite">
              {list.problem ? (
                <div className="stack tight">
                  <p><State is="warn">No list from Steam</State> {list.problem.message} You can write the number yourself.</p>
                  <div><Button icon="arrows-clockwise" onClick={() => list.reload()}>Ask Steam again</Button></div>
                </div>
              ) : mine ? (
                <p>On Steam it's called <b className="long">{mine.name}</b>.</p>
              ) : list.data && !all.length ? (
                <p>Steam has no leaderboard for this app yet. Create one in Steamworks, then open this form again. <a href="/docs/steam#steamworks">How to set it up</a></p>
              ) : list.data && typed && !wrong ? (
                <p><State is="warn">Not in Steam's list</State> Steam has no leaderboard with this number for your app.</p>
              ) : open && has.on && !list.data ? (
                <p className="quiet">Asking Steam for your leaderboards…</p>
              ) : null}
            </div>
            {typed && <p className="quiet small">{game ? "Players can fake the scores of this board, and a fake one goes to Steam too." : "Scores that are here already go there too, for every player who said yes."}</p>}
          </>
        )}
      </div>
    </details>
  );
}

/* ---- In the form of a goal ---- */

/** The names as a save takes them: without empty ones at the end, and null for none. */
export function namesOf(names: string[], levels: number) {
  const all = names.slice(0, levels).map((name) => name.trim());
  while (all.length && !all.at(-1)) all.pop();
  return all.length ? all : null;
}
/** What is wrong with the name of this level, or nothing. The names go by their place, so none can be left out in between. */
export function wrongApiName(names: string[], at: number, levels: number, others: Only<GoalLine, "title" | "steam">[]) {
  const all = namesOf(names, levels) ?? [];
  const name = all[at];
  if (name === undefined) return undefined;
  if (!name) return "Add this one too, or empty those after it.";
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name)) return "Use the API name from Steamworks: letters, numbers, _, . and -.";
  if (all.indexOf(name) !== at) return "Another level has this name already.";
  const other = others.find(({ steam }) => steam?.includes(name));
  return other && `“${other.title}” unlocks this one already.`;
}

export function GoalSteam({ names, onChange, counts, alone, others, has }: { names: string[]; onChange: (names: string[]) => void; counts: number[] | null; alone: boolean; others: GoalLine[]; has: Has }) {
  const { app } = useApp();
  const [start] = useState(() => names.some(Boolean));
  if (!has.shows) return null;
  const levels = counts ? Math.min(counts.length, 10) : 1; // More levels than that are wrong, and the field above says so.
  const wrong = names.map((_, i) => wrongApiName(names, i, levels, others));
  return (
    <details className="more" open={start}>
      <summary>Steam{alone && wrong.some(Boolean) && <State is="warn">needs a change</State>}</summary>
      <div className="stack">
        {!alone ? (
          <p className="quiet">Only what each player reaches alone can unlock an achievement on Steam.</p>
        ) : !app.may.manage ? (
          <p className="quiet">It unlocks <span className="mono long">{names.filter(Boolean).join(", ")}</span> on Steam. Only an owner or an admin can change that.</p>
        ) : !levels ? (
          <p className="quiet">Write the count of each level first. Each level can then unlock an achievement on Steam.</p>
        ) : (
          <>
            <NotNow has={has} />
            <p className="hint">The API name of the achievement in Steamworks, such as ACH_WIN_10. Leave it empty to unlock nothing. What a player unlocked on Steam stays unlocked, even if you take it back here.</p>
            {Array.from({ length: levels }, (_, i) => (
              <Field key={i} label={counts ? `API name for level ${i + 1}${counts[i]! > 0 ? `, at ${count(counts[i]!)}` : ""}` : "API name on Steam"} className="mono" value={names[i] ?? ""} onChange={(name) => onChange(Array.from({ length: Math.max(names.length, i + 1) }, (_, at) => (at === i ? name : (names[at] ?? ""))))} wrong={wrong[i]} maxLength={128} autoComplete="off" autoCapitalize="off" spellCheck={false} />
            ))}
          </>
        )}
      </div>
    </details>
  );
}
