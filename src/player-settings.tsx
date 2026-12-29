import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { Rewards, SavesSetup } from "../worker/contract";
import { SAVES_OFF_DAYS } from "../worker/end-dates";
import { useApp } from "./app";
import { api, follow, useAct } from "./api";
import { type Feature, lineOf } from "../worker/consent";
import { FRIENDS, MB, NAME_DEFAULTS, NAME_LENGTH, NAME_WAIT, SAVES_ROOM, TEAM_SIZE } from "../worker/numbers";
import { BlockedNames, linesOf, wrongWords } from "./blocked-names";
import { wrongNotice } from "./notice";
import { Need } from "./privacy";
import { SIGN } from "./signs";
import { Ask, Button, Check, Field, Fold, Meter, Named, Num, Part, Pick, State, Switch, When, Wrong, count, useWayTo, wrongNumber } from "./ui";
import { SaveRow } from "./unsaved";

/* What players can do and see in this app, and their names. All of it is part of the setup. */

type Works = { reload: () => Promise<void>; live: boolean };

/** One short line for each thing. What can be set about it opens under it while it is on. */
export function PlayerSettings({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app } = useApp();
  const works = { reload, live: app.status === "live" };
  useWayTo("feedback", "friends", "online", "saves", "teams", "platforms", "visitors");
  return (
    <>
      {app.for_children && <p className="quiet">This app is made for children, so what is not for them stays off. <Link to={`/app/${app.id}/settings/privacy#children`} state={{ view: true }}>Change the answer</Link></p>}
      <Part sign="friends" title="Together">
        <div className="turns">
          <Friends now={setup.friends} ending={setup.friends_ending} online={setup.online} social={!!setup.invites || !!setup.recent_players} {...works} />
          <Online on={setup.online} friends={!!setup.friends} {...works} />
          <Teams size={setup.teams?.size} {...works} />
        </div>
      </Part>
      <Part sign="player" title="Progress and feedback">
        <div className="turns">
          <Saves of={setup.saves} {...works} />
          <Messages on={setup.feedback} days={setup.feedback_days} {...works} />
        </div>
      </Part>
      <Part sign="stats" title="Numbers">
        <div className="turns">
          <Platforms on={setup.show_platforms} {...works} />
          <Visitors on={setup.unique_visitors} notice={setup.privacy_url} {...works} />
        </div>
      </Part>
    </>
  );
}

/** One thing that can be on or off: its name and the switch on one line, then what it does, what it needs towards players, and what belongs to it. */
export function Turn({ id, name, about, on, needs, disabled, onChange, children }: { id: string; name: string; about: ReactNode; on: boolean; needs?: Feature; disabled: boolean; onChange: (on: boolean) => void; children?: ReactNode }) {
  const { app } = useApp();
  const closed = !on && !!app.for_children && !!needs && !!lineOf(needs).children;
  return (
    <section className="turn" id={id}>
      <h3><Switch label={name} checked={on} disabled={disabled || closed} onChange={onChange} /></h3>
      <p className="quiet">{about}</p>
      {needs && !closed && <Need of={needs} />}
      {children}
    </section>
  );
}

type Names = NonNullable<Rewards["names"]>;

/** Both ways ask first: on shows names to everybody, and off deletes them. */
export function PlayerNames({ names, checked, reload, live }: Works & { names: Names | null; checked: boolean }) {
  const { at, reload: again } = useApp();
  const [asked, setAsked] = useState<boolean>(); // What the switch should become.
  const save = useAct(async (names: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { names, check: false } });
    await reload();
    void again(); // Off also ends every report of a name.
    setAsked(undefined);
  }, (_, names) => (names ? "Player names are on." : "Player names are off, and every name is deleted."));
  return (
    <Part sign="player" title="Player names" alone>
      <div className="turns">
        <Turn id="names" needs="names" name="Players have public names" on={!!names} disabled={!live} onChange={setAsked} about={<>We can't tell a real name from a nickname. <a href="/docs/names">How names work</a></>}>
          {names && <NamesForm names={names} checked={checked} reload={reload} live={live} />}
          {asked !== undefined && (
            <Ask title={asked ? "Turn on player names?" : "Turn off player names?"} yes={asked ? "Turn on names" : "Delete every name"} calm={asked} busy={save.busy} problem={save.problem} onYes={() => save.act(asked)} onNo={() => (setAsked(undefined), save.clear())}>
              <p>{asked ? "Anyone who can see a public board can read these names. Tell your players before you turn this on. Not for games made for children." : "This deletes every name of a player or a team now, with its number. You can't undo it. The settings for names stay."}</p>
            </Ask>
          )}
        </Turn>
      </div>
    </Part>
  );
}

/** What a board shows when two players want to be Ann, for each way to tell them apart. */
const EXAMPLE = {
  shared: [["Ann"], ["Ann", 7310], ["Bob"]],
  always: [["Ann", 4821], ["Ann", 7310], ["Bob", 2956]],
  never: [["Ann"], ["Ann72"], ["Bob"]],
} as const satisfies Record<Names["number"], (readonly [name: string, tag?: number])[]>;

type Often = "any" | "wait" | "never";
const draftOf = ({ change_days: days, longest, allow, ...rest }: Names) => ({
  ...rest,
  often: (days === null ? "never" : days === 0 ? "any" : "wait") as Often,
  days: String(days || NAME_DEFAULTS.change_days),
  longest: String(longest),
  allow: allow.join("\n"),
});

/** The three choices that make up how names work, then what a name may hold. Nothing is saved before the button. */
function NamesForm({ names, checked, reload, live }: Works & { names: Names; checked: boolean }) {
  const { app, at } = useApp();
  const [draft, setDraft] = useState(() => draftOf(names));
  const kept = JSON.stringify(names);
  useEffect(() => setDraft(draftOf(names)), [kept]);
  const set = (some: Partial<typeof draft>) => (save.clear(), setDraft((old) => ({ ...old, ...some })));
  const wrong = wrongWords(draft.allow, NAME_LENGTH.most);
  const fits = !wrong && !wrongNumber(draft.longest, NAME_LENGTH.least, NAME_LENGTH.most) && (draft.often !== "wait" || !wrongNumber(draft.days, 1, NAME_WAIT));
  const to: Names = {
    from: draft.from,
    number: draft.number,
    longest: Number(draft.longest),
    spaces: draft.spaces,
    characters: draft.characters,
    change_days: draft.often === "never" ? null : draft.often === "any" ? 0 : Number(draft.days),
    refuse: draft.refuse,
    allow: linesOf(draft.allow),
    unblock: draft.unblock,
  };
  const same = (Object.keys(to) as (keyof Names)[]).every((key) => JSON.stringify(to[key]) === JSON.stringify(names[key]));
  const usual = (["from", "number", "longest", "spaces", "characters", "change_days"] as const).every((key) => to[key] === NAME_DEFAULTS[key]);
  const [more] = useState(names.characters !== NAME_DEFAULTS.characters || names.longest !== NAME_DEFAULTS.longest || names.spaces);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { names: to, check: false } });
    await reload();
  }, "New names go by these settings now.");
  return (
    <form className="stack wide" onSubmit={(e) => (e.preventDefault(), live && fits && !same && save.act())}>
      <div className="stack tight">
        <Pick
          label="Who chooses the name"
          value={draft.from}
          onChange={(from) => set({ from })}
          options={[
            { value: "server", label: "Your server", about: "It sends the name of a player.", disabled: !live },
            { value: "signed_in", label: "Players who signed in", about: "They type it in your game. Guests have to sign in first.", disabled: !live },
            { value: "everyone", label: "All players, guests too", about: "Anyone with your public key can then make names, so expect more bad ones.", disabled: !live },
          ]}
        />
        {draft.from !== "server" && <p className="small">Your game needs a screen for it. A name that your server sends with an event then changes nothing. <a href="/docs/names#choose">Get the code for the screen</a></p>}
        {draft.from === "everyone" && !checked && <p className="small"><State is="warn">New names aren't checked</State> Turn on <Link to={`/app/${app.id}/settings/checks`} state={{ view: true }}>the AI check of names</Link> too. If somebody floods it, new names of guests wait longer.</p>}
      </div>
      <div className="stack tight">
        <Pick
          label="When two players choose the same name"
          value={draft.number}
          onChange={(number) => set({ number })}
          options={[
            { value: "shared", label: "The second one gets a number", about: "The first one keeps the plain name.", disabled: !live },
            { value: "always", label: "Everyone gets a number", about: "Every name shows with its number, from the first player on.", disabled: !live },
            { value: "never", label: "Refuse the second one", about: "They get 3 free names to pick from. Players can then find out which names exist, even those of hidden players and private boards.", disabled: !live },
          ]}
        />
        <div className="names-eg" aria-live="polite">
          <p className="small quiet">Two players want to be Ann. {draft.number === "never" ? "The second one hears that Ann is taken, and picks Ann72. " : ""}Your board shows:</p>
          <ol className="lines">
            {EXAMPLE[draft.number].map(([name, tag], i) => (
              <li key={i}><span className="mono quiet">{i + 1}</span><Named name={name} tag={tag} label={tag ? `${name}#${tag}` : name} /></li>
            ))}
          </ol>
        </div>
      </div>
      <div className="stack">
        <Pick
          label="How often a player may change it"
          hint={draft.from === "server" ? <>This counts only for names that your server sends with <code>by_player</code>.</> : undefined}
          value={draft.often}
          onChange={(often) => set({ often })}
          options={[
            { value: "any", label: "As often as they like", disabled: !live },
            { value: "wait", label: "After a wait", disabled: !live },
            { value: "never", label: "Never", disabled: !live },
          ]}
        />
        {draft.often === "wait" && <Num label="Days between two changes" hint="The first change is free, so a typing mistake is easy to correct." least={1} most={NAME_WAIT} value={draft.days} onChange={(days) => set({ days })} disabled={!live} />}
        {draft.often === "any" && <p className="quiet small">Up to 20 times a day.</p>}
        {draft.often === "never" && <p className="quiet small">The first change is still possible. Players can always remove their name, but then get no new one.</p>}
      </div>
      <Fold title="Characters and length" open={more || !!wrongNumber(draft.longest, NAME_LENGTH.least, NAME_LENGTH.most)} side={<span className="quiet">up to {draft.longest} characters</span>}>
        <div className="stack">
          <Pick
            label="Characters in a name"
            hint="For new names of players and teams. The ones they have stay."
            value={draft.characters}
            onChange={(characters) => set({ characters })}
            options={[
              { value: "plain", label: "Letters, digits and _", about: "Letters of any language, such as Zoë_99.", disabled: !live },
              { value: "marks", label: "Hyphens and apostrophes too", about: "For names such as Anne-Marie and O'Brien.", disabled: !live },
              { value: "english", label: "Only A to Z, digits and _", about: "Such as Night_Owl7. A name like Zoë is refused.", disabled: !live },
            ]}
          />
          <Num label="Longest name, in characters" least={NAME_LENGTH.least} most={NAME_LENGTH.most} value={draft.longest} onChange={(longest) => set({ longest })} disabled={!live} />
          <div className="field"><Check label="Allow spaces" about="Most full real names have one, so this is off at first." checked={draft.spaces} onChange={(spaces) => set({ spaces })} disabled={!live} /></div>
          <div>
            <Button kind="plain" icon="arrows-clockwise" disabled={!live || usual} onClick={() => set({ ...draftOf(NAME_DEFAULTS), refuse: draft.refuse, allow: draft.allow, unblock: draft.unblock })}>Back to the defaults</Button>
            <p className="quiet small">Your list of blocked names stays. Nothing changes until you save.</p>
          </div>
        </div>
      </Fold>
      <BlockedNames own={draft.refuse} out={draft.unblock} onChange={live ? ({ own, out }) => set({ refuse: own, unblock: out }) : undefined} />
      <Fold title="Names that may pass anyway" open={!!wrong} side={<span className="quiet">{linesOf(draft.allow).length || "none"}</span>}>
        <Field label="Names that may pass anyway" hideLabel hint="One on each line, for a good name that the defaults stop, such as Penistone. Only this exact name passes, and the word stays blocked in all others." rows={4} value={draft.allow} onChange={(allow) => set({ allow })} wrong={wrong} disabled={!live} />
      </Fold>
      <SaveRow dirty={!same} {...save.button} disabled={!live || !fits} onUndo={() => set(draftOf(names))}>Save the settings for names</SaveRow>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
    </form>
  );
}

/** On asks first, because players need a notice and a way to delete what they sent. Off deletes nothing. */
function Messages({ on, days, reload, live }: Works & { on: boolean; days: number }) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState(false);
  const save = useAct(async (feedback: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { feedback, check: false } });
    await reload();
    setAsked(false);
  }, (_, on) => (on ? "Players can send you feedback now." : "Players can't send feedback any more. What you have stays until its last day."));
  return (
    <Turn id="feedback" needs="feedback" name="Feedback from players" on={on} disabled={!live || save.busy} onChange={(on) => (on ? setAsked(true) : void save.act(false))} about="A bug, an idea or something else, sent from inside your game. Only your studio reads it, on the page Feedback.">
      {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      <p className="small row">
        <Link to={`/app/${app.id}/feedback`}>Read the feedback{app.feedback ? ` (${count(app.feedback)} new)` : ""}</Link>
        <a href="/docs/feedback">How to build it into your game</a>
      </p>
      {asked && (
        <Ask title="Turn on feedback from players?" yes="Turn on feedback" calm busy={save.busy} problem={save.problem} onYes={() => save.act(true)} onNo={() => (setAsked(false), save.clear())}>
          <p>Your game needs a form with a notice above its Send button, and a list where players see and delete what they sent. <a href="/docs/feedback#notice" target="_blank">The text of the notice</a></p>
          <p>Feedback is deleted {days} days after it was sent, or sooner. Not for games made for children.</p>
        </Ask>
      )}
    </Turn>
  );
}

const FRIENDS_OF = { off: null, codes: "codes", open: "open" } as const;

const FRIENDS_ARE = { off: "off", codes: "by code only", open: "codes, requests and followers" };
/** Three choices, so they wait for a button. Less than before deletes something for good, so that asks first. */
function Friends({ now, ending, online, social, reload, live }: Works & { now: Rewards["friends"]; ending: boolean; online: boolean; social: boolean }) {
  const { app, at } = useApp();
  const is = now ?? "off";
  const [want, setWant] = useState<keyof typeof FRIENDS_OF>(is);
  const [asked, setAsked] = useState(false);
  useEffect(() => setWant(is), [is]);
  useEffect(() => {
    if (!ending) return;
    return follow(() => document.visibilityState === "visible" && void reload(), 20_000);
  }, [ending]);
  const save = useAct(async (friends: Rewards["friends"]) => {
    try {
      await api(`${at}/setup`, { method: "POST", body: { friends, check: false } });
    } catch (problem) {
      if ((problem as { code?: string }).code === "friends_ending") await reload(); // Somebody else turned them off or down meanwhile.
      throw problem;
    }
    await reload();
    setAsked(false);
  }, (_, friends) => (!friends ? "Friends are off." : now === "open" ? "Requests and followers are off. Friends stay." : friends === "open" ? "Friends are on, with requests and followers." : "Friends are on, with codes only."));
  const closed = !now && !!app.for_children;
  // What was there before must be gone first: worker/app-object/friends.ts, mustWait.
  const waits = { off: false, codes: ending && !now, open: ending && now !== "open" };
  const less = want === "off" || (want === "codes" && now === "open");
  const can = live && want !== is && !waits[want];
  return (
    <section className="turn" id="friends">
      <h3 className="row apart">Friends <State is={now ? "good" : "none"}>{FRIENDS_ARE[is]}</State></h3>
      <p className="quiet">Players become friends and compare scores on a board of just their friends. Your game needs its own screens for it. <a href="/docs/friends">How friends work</a></p>
      {!closed && <Need of="friends" />}
      <div role="status">
        {ending && (
          <>
            <p><State is="wait">{now ? "Requests and followers are still being removed" : "Old friendships are still being removed"}</State></p>
            <p className="quiet small">In a large app this takes some minutes. Until then you can't {now ? "turn requests and followers on again" : "turn friends on again"}.</p>
          </>
        )}
      </div>
      {!closed && <Fold title={now ? "Change how players become friends" : "Turn on friends"} icon={SIGN.appSettings}>
        <form className="stack" onSubmit={(e) => (e.preventDefault(), can && (less ? setAsked(true) : void save.act(FRIENDS_OF[want])))}>
          <Pick
            label="How players become friends"
            value={want}
            onChange={(to) => (setWant(to), save.clear())}
            options={[
              { value: "off", label: "Off", about: "Players can't add friends.", disabled: !live },
              { value: "codes", label: "By code only", about: "One player gives a friend code, and the other one types it in.", disabled: !live || waits.codes },
              { value: "open", label: "Codes, requests and followers", about: "Players can also send requests and follow each other, once the other player allows it in your game.", disabled: !live || waits.open },
            ]}
          />
          {want !== "off" && (
            <div className="stack tight">
              <p>{want === is ? "Players can:" : "Players can then:"}</p>
              <ul className="dots">
                <li>become friends with a code that works once, for {FRIENDS.code_hours} hours</li>
                {want === "open" && <li>send a request, which ends after {FRIENDS.asked_days} days</li>}
                {want === "open" && <li>follow a player without being friends</li>}
                <li>see a leaderboard of just their friends</li>
                <li>remove a friend or block a player at any time</li>
              </ul>
              <p className="quiet small">A player can have up to {FRIENDS.friends} friends{want === "open" && ` and follow up to ${FRIENDS.following} players. A guest that your game made has to sign in before they send a request or follow anyone`}.</p>
            </div>
          )}
          {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
          <SaveRow dirty={want !== is} {...save.button} disabled={!can} onUndo={() => (setWant(is), save.clear())}>Save the choice</SaveRow>
        </form>
      </Fold>}
      {asked && (
        <Ask
          title={want === "off" ? "Turn off friends?" : "Turn off requests and followers?"}
          typed={want === "off" ? app.name : undefined}
          yes={want === "off" ? "Delete all friendships" : "Delete requests and followers"}
          busy={save.busy}
          problem={save.problem}
          onYes={() => save.act(FRIENDS_OF[want])}
          onNo={() => (setAsked(false), save.clear())}
        >
          <p>{want === "off" ? "This deletes every friend, follower, request and block, for all players. You can't undo it, and if you turn friends on again, everyone starts with none." : "This deletes every open request and every follower, for all players. You can't undo it. Friends and blocks stay."}</p>
          {want === "off" && online && <p>Online status goes off with it, and every player who is online goes offline.</p>}
          {want === "off" && social && <p>Invites to play and recent players go off with it.</p>}
          <p>Your game stops showing them at once. In a large app, deleting them takes some minutes, and you can't turn {want === "off" ? "friends" : "requests and followers"} on again until it's done.</p>
        </Ask>
      )}
    </section>
  );
}

/** On asks first, because each player has to be asked in the game. Off asks too: it takes back what each player chose. */
function Online({ on, friends, reload, live }: Works & { on: boolean; friends: boolean }) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState<boolean>(); // What the switch should become.
  const save = useAct(async (online: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { online, check: false } });
    await reload();
    setAsked(undefined);
  }, (_, on) => (on ? "Online status is on. Now add the switch for players to your game." : "Online status is off."));
  return (
    <Turn id="online" needs="online" name="Online status" on={on} disabled={!live || !friends} onChange={setAsked} about={<>Friends see each other online, if both turned it on in your game. We keep no record of who was online or when. <a href="/docs/online">How to build it</a></>}>
      {!friends && !app.for_children && <p className="small"><State is="none" icon="lock-simple">Online status needs friends.</State> <Link to="#friends">Turn on friends first</Link></p>}
      {on && <p className="small"><Link to={`/app/${app.id}/analytics/online`}>See how many are online now</Link></p>}
      {asked !== undefined && (
        <Ask title={asked ? "Turn on online status?" : "Turn off online status?"} yes={asked ? "Turn on online status" : "Turn off online status"} calm={asked} busy={save.busy} problem={save.problem} onYes={() => save.act(asked)} onNo={() => (setAsked(undefined), save.clear())}>
          {asked ? (
            <>
              <p>It stays off for each player until they turn it on, so your game needs a switch that says friends will see it. Put this in your privacy notice too:</p>
              <p className="quiet">{lineOf("online").notice}</p>
              <p>Not for games made for children.</p>
            </>
          ) : (
            <p>Everyone who is online goes offline now. If you turn it on again, each player has to choose again.</p>
          )}
        </Ask>
      )}
    </Turn>
  );
}

const inMb = (bytes: number) => (bytes && bytes < MB / 10 ? "less than 0.1" : (bytes / MB).toLocaleString("en", { maximumFractionDigits: 1 }));

/** Off asks first, because the saves go some time later. What is left then can still go at once. */
function Saves({ of, reload, live }: Works & { of: SavesSetup | null }) {
  const { app, at } = useApp();
  const on = !!of?.from;
  const [asked, setAsked] = useState<"off" | "delete">();
  const turn = useAct(async (saves: { from: "server" | "game"; room_mb: number } | null) => {
    await api(`${at}/setup`, { method: "POST", body: { saves, check: false } });
    await reload();
    setAsked(undefined);
  }, (_, saves) => (saves ? "Game saves are on, for your server only. If your game has no server, change who can save." : "Game saves are off."));
  const remove = useAct(async () => {
    // One part in each call. A second try after a failure goes on where the first one ended.
    for (let more = true; more; ) more = (await api<{ more: boolean }>(`${at}/saves/delete`, { method: "POST", body: {} })).more;
    await reload();
    setAsked(undefined);
  }, "Every save is deleted.");
  const close = () => (setAsked(undefined), turn.clear(), remove.clear());
  return (
    <Turn
      id="saves"
      needs="saves"
      name="Game saves"
      on={on}
      disabled={!live || turn.busy}
      onChange={(on) => (on ? void turn.act({ from: "server", room_mb: of?.room_mb ?? SAVES_ROOM.usual }) : of?.bytes ? setAsked("off") : void turn.act(null))}
      about={<>A player's progress is kept, so they can go on with a new phone or another browser. <a href="/docs/saves">How saves work</a></>}
    >
      {turn.problem && !asked && <Wrong>{turn.problem.message}</Wrong>}
      {on && <SavesForm key={`${of!.from} ${of!.room_mb}`} of={of!} reload={reload} live={live} />}
      {!on && of && of.bytes > 0 && (
        <>
          <p>{inMb(of.bytes)} MB of saves are left. {of.ends_at && <>They go <b><When time={of.ends_at} ahead={app.ahead} /></b>, on {of.ends_at.slice(0, 10)}. Turn saves on again before that, and they stay.</>}</p>
          {app.may.clear && <div><Button kind="danger" icon="trash" onClick={() => setAsked("delete")}>Delete them now</Button></div>}
        </>
      )}
      {asked === "off" && (
        <Ask title="Turn off game saves?" yes="Turn off saves" busy={turn.busy} problem={turn.problem} onYes={() => turn.act(null)} onNo={close}>
          <p>Players can save nothing more. What they have, {inMb(of?.bytes ?? 0)} MB, can still be loaded for {SAVES_OFF_DAYS} days.</p>
          <p>Every save is deleted on <b>{new Date(Date.now() + (app.ahead ?? 0) + SAVES_OFF_DAYS * 86_400_000).toISOString().slice(0, 10)}</b>. Turn saves on again before that day, and nothing goes.</p>
        </Ask>
      )}
      {asked === "delete" && (
        <Ask sign="delete" title="Delete every save now?" typed={app.name} yes="Delete every save" busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={close}>
          <p>Every player of this app loses the progress that is saved here. You cannot undo it.</p>
          {remove.busy && <p className="quiet small">This can take a moment. Keep the page open.</p>}
        </Ask>
      )}
    </Turn>
  );
}

function SavesForm({ of: { from, room_mb, bytes, guest_bytes }, reload, live }: Works & { of: SavesSetup }) {
  const { at } = useApp();
  const [who, setWho] = useState(from!);
  const [room, setRoom] = useState(String(room_mb));
  const fits = !wrongNumber(room, SAVES_ROOM.least, SAVES_ROOM.most);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { saves: { from: who, room_mb: Number(room) }, check: false } });
    await reload();
  }, () => `${who === "game" ? "Your server and the game" : "Only your server"} can save now, with room for ${count(Number(room))} MB.`);
  const dirty = room.trim() !== String(room_mb) || who !== from;
  // Guests that games made can have half of the room, so their part can be full first.
  const [all, guests] = [bytes / (room_mb * MB), guest_bytes / ((room_mb * MB) / 2)];
  const full = Math.floor(Math.max(all, guests) * 100);
  return (
    <>
      <div className="used">
        <p><b className="mono">{inMb(bytes)}</b> <span className="quiet">of {count(room_mb)} MB used</span></p>
        <Meter at={all} />
        {guest_bytes > 0 && <p className="quiet small">Of that, {inMb(guest_bytes)} MB is from guests that your game made. They can use half of the room.</p>}
        {full >= 80 && (
          <p>
            <State is={full >= 100 ? "bad" : "warn"}>{guests > all ? "The part of the guests is" : "The room is"} {full >= 100 ? "full" : `${full}% full`}</State>{" "}
            <span className="small">{full >= 100 ? "New and larger saves are refused." : "When it is full, new and larger saves are refused."}</span>
          </p>
        )}
      </div>
      <Fold title="Who can save, and how much room" icon={SIGN.appSettings} side={<span className="quiet">{from === "game" ? "your server and the game" : "only your server"}</span>}>
        <form className="stack" onSubmit={(e) => (e.preventDefault(), fits && dirty && save.act())}>
          <Pick
            label="Who can save"
            value={who}
            onChange={setWho}
            options={[
              { value: "server", label: "Only your server", about: "Your server sends the save of a player who is signed in to your game.", disabled: !live },
              { value: "game", label: "Your server and the game", about: "A game without a server can save too, for the guest that it made. A player can change what is in such a save.", disabled: !live },
            ]}
          />
            <Num label="Room for all saves, in MB" hint="The owners get an email at 80%, if this copy can send email." least={SAVES_ROOM.least} most={SAVES_ROOM.most} value={room} onChange={setRoom} disabled={!live} />
          {fits && Number(room) * MB < bytes && <p className="small"><State is="warn">Less room than the saves use now</State> Nothing is deleted, but new and larger saves are refused.</p>}
          <SaveRow dirty={dirty} {...save.button} disabled={!live || !fits} onUndo={() => (setWho(from!), setRoom(String(room_mb)), save.clear())}>Save the settings for saves</SaveRow>
          {save.problem && <Wrong>{save.problem.message}</Wrong>}
        </form>
      </Fold>
    </>
  );
}

/** Off removes nothing, so neither way asks. */
function Teams({ size, reload, live }: Works & { size?: number }) {
  const { app, at } = useApp();
  const [most, setMost] = useState(String(size ?? TEAM_SIZE.usual));
  useEffect(() => setMost(String(size ?? TEAM_SIZE.usual)), [size]);
  const last = useRef(size); // The setup forgets the size with "off", and the next "on" must not shrink the teams.
  if (size) last.current = size;
  const fits = !wrongNumber(most, TEAM_SIZE.least, TEAM_SIZE.most);
  const save = useAct(async (teams: { size: number } | null) => {
    await api(`${at}/setup`, { method: "POST", body: { teams, check: false } });
    await reload();
  }, (_, teams) => (!teams ? "Teams are off. The ones you have stay." : size ? `A team can have ${count(teams.size)} members now.` : "Teams are on. Your server can make them now."));
  return (
    <Turn id="teams" name="Teams" on={!!size} disabled={!live || save.busy} onChange={(on) => save.act(on ? { size: last.current ?? TEAM_SIZE.usual } : null)} about="Your server puts players into teams, and boards and achievements can count for a team. If you turn it off, nothing more counts for them, and what they have stays.">
      {size && (
        <Fold title="Size of a team" icon={SIGN.appSettings} side={<span className="quiet">up to {count(size)}</span>}>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), fits && Number(most) !== size && save.act({ size: Number(most) }))}>
            <Num label="Most members of a team" hint="A larger team from before keeps its members." least={TEAM_SIZE.least} most={TEAM_SIZE.most} value={most} onChange={(to) => (setMost(to), save.clear())} disabled={!live} />
            <SaveRow dirty={most.trim() !== String(size)} {...save.button} disabled={!live || !fits || Number(most) === size} onUndo={() => (setMost(String(size)), save.clear())}>Save the size</SaveRow>
          </form>
        </Fold>
      )}
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <p className="small"><Link to={`/app/${app.id}/players/teams`}>See the teams</Link></p>
    </Turn>
  );
}

/** Whether players can see on which platforms the game is opened. Shares of counts, so it shows nobody and neither way asks. */
function Platforms({ on, reload, live }: Works & { on: boolean }) {
  const { app, at } = useApp();
  const save = useAct(async (show_platforms: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { show_platforms, check: false } });
    await reload();
  }, (_, on) => (on ? "Your game can show its players the platforms now." : "Players no longer see the platforms."));
  return (
    <Turn id="platforms" needs="platforms" name="Players see the platforms" on={on} disabled={!live || save.busy} onChange={save.act} about="Your game can show which platforms others play on, everywhere and in the player's country, such as “62% of plays in Portugal are on iOS”. It uses your counts of opens, so nothing is stored about a player.">
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <p className="small row"><a href="/docs/stats#platforms">How to show it</a><Link to={`/app/${app.id}/analytics`}>See your own numbers</Link></p>
    </Turn>
  );
}

/** On asks first, because players have to be asked in the game. It needs the address of a notice, so the question takes one where there is none. */
function Visitors({ on, notice, reload, live }: Works & { on: boolean; notice: string | null }) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState(false);
  const [url, setUrl] = useState("");
  const wrong = notice === null ? wrongNotice(url) : undefined;
  const save = useAct(async (unique_visitors: boolean) => {
    await api(`${at}/setup`, { method: "POST", body: { unique_visitors, ...(unique_visitors && notice === null && { privacy_url: url.trim() }), check: false } });
    await reload();
    setAsked(false);
  }, (_, on) => (on ? "Unique visitors are on. Now add the question to your game." : "Unique visitors are off. Set UNIQUE to false in your game too."));
  return (
    <Turn
      id="visitors"
      needs="unique_visitors"
      name="Unique visitors of your web game"
      on={on}
      disabled={!live || save.busy}
      onChange={(on) => (on ? setAsked(true) : void save.act(false))}
      about="How many different people open your web game. You don't need it for active players: Analytics counts those already."
    >
      {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      {on && (
        <>
          <p>Only people who say yes in your game are counted. <Link to={`/app/${app.id}/analytics/opens#code`}>Get the question and the code</Link></p>
          <p className="quiet small">Before you turn it off, set <code>UNIQUE</code> to <code>false</code> in your game, so that browsers forget the day.</p>
        </>
      )}
      {asked && (
        <Ask title="Count unique visitors?" yes="Count unique visitors" calm disabled={notice === null && (!url.trim() || !!wrong)} busy={save.busy} problem={save.problem} onYes={() => save.act(true)} onNo={() => (setAsked(false), save.clear())}>
          <p>The law in the EU and in other places asks for a yes before a browser is counted like this. What counts is where your players are.</p>
          <p>Nothing is counted until the question and the code are in your game, and then only people who say yes. <a href="/docs/privacy#unique-visitors" target="_blank">How to ask</a></p>
          <p>Not for games made for children.</p>
          {notice === null && <Field label="Where is your privacy notice?" hint="Players must be able to read who asks." inputMode="url" className="mono" value={url} onChange={(to) => (setUrl(to), save.clear())} maxLength={300} autoComplete="off" spellCheck={false} placeholder="https://game.example/privacy" wrong={wrong} />}
        </Ask>
      )}
    </Turn>
  );
}
