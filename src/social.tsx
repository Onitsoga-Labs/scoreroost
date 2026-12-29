import { type ReactNode, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router";
import { type Feature, lineOf } from "../worker/consent";
import type { GroupLine, PlayerSocial, ProfilePage, Rewards, SocialCounts, SocialSetup } from "../worker/contract";
import { LINK_WORDS } from "../worker/link-words";
import { PLATFORMS } from "../worker/listing-words";
import { GROUPS, INVITES, INVITE_LINKS, PLAYER_CARDS, RECENT } from "../worker/numbers";
import { type Problem, api, follow, useAct, useData } from "./api";
import { useApp } from "./app";
import { keyFrom } from "./boards";
import { Turn } from "./player-settings";
import { CheckFirst, Need } from "./privacy";
import { actionsOf } from "./setup-form";
import { usePost } from "./shared";
import { type GroupDraft, type LinksDraft, canOpen, cardChoices, endsSooner, groupDraft, linksDraft, opensMore, readGroup, readLinks, valuesOf, wrongAction, wrongPlace, wrongValues } from "./social-form";
import { Ask, Button, Check, type Choice, Field, Fold, Loaded, Logo, Named, Num, Part, Pick, State, Suggest, Trouble, Wrong, count, takeOut, wrongNumber } from "./ui";
import { SaveRow, useUnsaved } from "./unsaved";
import "./settings.css";

/* Invites to play, recent players, invite links, groups and player cards: the part of an app's settings, and what the page of one player shows of it. */

export const TITLE = "Invites, groups and cards";
const MOST_COUNTED = 10_000; // The server stops counting here.
const upTo = (n: number) => (n >= MOST_COUNTED ? `${count(MOST_COUNTED)} or more` : count(n));
const many = (n: number, one: string, more = `${one}s`) => `${upTo(n)} ${n === 1 ? one : more}`;
/* The setup has the time of an invite in minutes. It is shown in the largest unit that holds it without a rest. */
const MINUTES_IN = { minutes: 1, hours: 60, days: 1440 };
type Unit = keyof typeof MINUTES_IN;
const unitOf = (minutes: number): Unit => (minutes % 1440 === 0 ? "days" : minutes % 60 === 0 ? "hours" : "minutes");
const lasts = (minutes: number) => many(minutes / MINUTES_IN[unitOf(minutes)], unitOf(minutes).slice(0, -1));

type Numbers = { data?: SocialCounts; problem?: Problem; reload: () => Promise<void> };
/** `live`: this person can change it now. */
type Works = { setup: Rewards; numbers: Numbers; reload: () => Promise<void>; live: boolean };

const isOn = ({ invites, invite_links, groups }: SocialSetup) => !!invites || !!invite_links || groups.some(({ off }) => !off);
/** Nothing is counted while all of it is off. */
function useNumbers(setup: SocialSetup) {
  const { at } = useApp();
  return useData<SocialCounts>(isOn(setup) ? `${at}/social` : null);
}

export function SocialPart({ setup, reload: again }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app } = useApp();
  const numbers = useNumbers(setup);
  // A save changes what is counted too, such as the players in a group that went off.
  const reload = async () => void (await Promise.all([again(), numbers.reload()]));
  const works = { setup, numbers, reload, live: app.status === "live" };
  return (
    <Part sign="invite" title={TITLE} alone>
      {!setup.friends && !app.for_children && <p className="quiet">Invites and recent players need friends, which you turn on under <Link to={`/app/${app.id}/settings/players#friends`}>Friends, teams and saves</Link>.</p>}
      <div className="turns">
        <Invites {...works} />
        <Recent {...works} />
        <Links {...works} />
        <Groups {...works} />
        <Cards {...works} />
      </div>
    </Part>
  );
}

/** For who can't change the settings: what is on, in one line each, with its numbers. */
export function SocialSeen() {
  const { at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  return <Loaded from={setup} height="12rem">{(data) => <Seen setup={data} />}</Loaded>;
}
function Seen({ setup }: { setup: Rewards }) {
  const { invites, invite_links, player_cards, recent_players } = setup;
  const numbers = useNumbers(setup);
  const groups = setup.groups.filter(({ off }) => !off);
  const some = invites || invite_links || player_cards || recent_players || groups.length > 0;
  return (
    <Part sign="invite" title={TITLE} alone>
      {!some && <p className="quiet">All of it is off: invites to play, recent players, invite links, groups and player cards.</p>}
      {some && (
        <ul className="dots">
          {invites && <li>A player can invite a friend to play. An invite ends after {lasts(invites.minutes)}.</li>}
          {recent_players && <li>Players see {listWords(recent_players)}.</li>}
          {invite_links && <li>Players can share invite links that work for {many(invite_links.days, "day")}.{invite_links.referral && ` Up to ${many(invite_links.referral.most, "new player")} count for who shared one.`}</li>}
          {groups.map((group) => <li key={group.key}><b>{group.title}:</b> {groupWords(group)}</li>)}
          {player_cards && <li>A player can open the card of another one.</li>}
        </ul>
      )}
      <Figures of={setup} numbers={numbers} />
    </Part>
  );
}

/** The counts of what is on. None of them names a player. */
function Figures({ of: { invites, invite_links }, numbers: { data, problem, reload } }: { of: Pick<SocialSetup, "invites" | "invite_links">; numbers: Numbers }) {
  if (!invites && !invite_links) return null;
  if (!data) return problem ? <Trouble problem={problem} retry={reload} /> : <div role="status" className="loading" style={{ height: "3rem" }}><span className="sr">Loading</span></div>;
  return (
    <dl className="facts">
      {invites && <div><dt>Invites today, UTC</dt><dd>{upTo(data.invites_today ?? 0)}</dd></div>}
      {invite_links && <div><dt>Links that work now</dt><dd>{upTo(data.open_links ?? 0)}</dd></div>}
      {invite_links && <div><dt>New players by a link who count, last {INVITE_LINKS.wait_days} days</dt><dd>{upTo(data.referrals ?? 0)}</dd></div>}
    </dl>
  );
}

/** Saves one thing of this part. `asked`: what the switch should become, while a question is open. */
function useSetting(reload: () => Promise<void>) {
  const { at } = useApp();
  const [asked, setAsked] = useState<boolean>();
  const save = useAct(async (some: { [name in keyof SocialSetup]?: SocialSetup[name] }, _said: string) => {
    try {
      await api(`${at}/setup`, { method: "POST", body: { ...some, check: false } });
    } catch (problem) {
      if (["friends_off", "groups_ending"].includes((problem as Problem).code)) await reload(); // Somebody else turned it off meanwhile.
      throw problem;
    }
    await reload();
    setAsked(undefined);
    return true;
  }, (_, __, said) => said);
  return { save, asked, setAsked, close: () => (setAsked(undefined), save.clear()) };
}
type Setting = ReturnType<typeof useSetting>;

/** The question before one of them goes on: what the game needs first, and the sentence for the notice. */
const BeforeOn = ({ of, title, yes, setting: { save, close }, onYes, children }: { of: Feature; title: string; yes: string; setting: Setting; onYes: () => void; children: ReactNode }) => (
  <Ask title={title} yes={yes} calm busy={save.busy} problem={save.problem} onYes={onYes} onNo={close}>
    <p>{children} Put this in your privacy notice too:</p>
    <p className="quiet">{lineOf(of).notice}</p>
    {lineOf(of).children && <p>Not for games made for children.</p>}
  </Ask>
);

/** The question before one goes off whose settings are gone then. */
const BeforeOff = ({ title, setting: { save, close }, onYes, children }: { title: string; setting: Setting; onYes: () => void; children: ReactNode }) => (
  <Ask title={title} yes="Turn off and delete" busy={save.busy} problem={save.problem} onYes={onYes} onNo={close}>
    <p>{children} If you turn it on again, you have to fill them in again.</p>
  </Ask>
);

function NeedsFriends({ what }: { what: string }) {
  const { app } = useApp();
  return app.for_children ? null : <p className="small"><State is="none" icon="lock-simple">{what} need friends.</State> <Link to={`/app/${app.id}/settings/players#friends`}>Turn on friends first</Link></p>;
}

/** Off ends nothing that lasts, so only on asks. */
function Invites({ setup: { invites, friends }, numbers, reload, live }: Works) {
  const { app } = useApp();
  const setting = useSetting(reload);
  const { save, asked, setAsked } = setting;
  const kept = invites?.minutes ?? INVITES.minutes.usual;
  const [unit, setUnit] = useState<Unit>(unitOf(kept));
  const [time, setTime] = useState(String(kept / MINUTES_IN[unitOf(kept)]));
  useEffect(() => (setUnit(unitOf(kept)), setTime(String(kept / MINUTES_IN[unitOf(kept)]))), [kept]);
  const most = Math.floor(INVITES.minutes.most / MINUTES_IN[unit]);
  const minutes = Number(time) * MINUTES_IN[unit];
  const dirty = !!invites && minutes !== invites.minutes;
  const can = live && !wrongNumber(time, INVITES.minutes.least, most) && dirty;
  const undo = () => (save.clear(), setUnit(unitOf(kept)), setTime(String(kept / MINUTES_IN[unitOf(kept)])));
  return (
    <Turn
      id="invites"
      needs="play_invites"
      name="Invites to play"
      on={!!invites}
      disabled={!live || save.busy || (!friends && !invites)}
      onChange={(on) => (on ? setAsked(true) : void save.act({ invites: null }, "Invites to play are off."))}
      about={<>A player invites a friend to play, and your game sends the code of the room with it. <a href="/docs/social#invites">How to build it</a></>}
    >
      {!friends && <NeedsFriends what="Invites" />}
      {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      {invites && (
        <>
          <form className="stack" onSubmit={(e) => (e.preventDefault(), can && save.act({ invites: { minutes } }, `An invite now ends after ${lasts(minutes)}.`))}>
            <div className="pair">
              <Num label="An invite ends after" least={INVITES.minutes.least} most={most} value={time} onChange={(to) => (save.clear(), setTime(to))} disabled={!live} />
              <Pick
                label="Unit"
                value={unit}
                onChange={(to) => (save.clear(), setUnit(to))}
                options={[{ value: "minutes", label: "Minutes", disabled: !live }, { value: "hours", label: "Hours", disabled: !live }, { value: "days", label: "Days", disabled: !live }]}
              />
            </div>
            <p className="hint">Minutes for a round that starts now, days for a match over days, up to {lasts(INVITES.minutes.most)}. It counts for new invites.</p>
            <SaveRow dirty={dirty} {...save.button} disabled={!can} onUndo={undo}>Save the time</SaveRow>
          </form>
          <p className="quiet small">Your game asks for the list of invites. For the inbox too, add a text for <code>invite</code> under <Link to={`/app/${app.id}/messages`}>Messages</Link>.</p>
          <Figures of={{ invites, invite_links: null }} numbers={numbers} />
        </>
      )}
      {asked && (
        <BeforeOn of="play_invites" title="Turn on invites to play?" yes="Turn on invites" setting={setting} onYes={() => save.act({ invites: { minutes: INVITES.minutes.usual } }, "Invites to play are on. Now add the list and the switch to your game.")}>
          Your game needs a list with Accept and Decline, and a switch that turns invites off.
        </BeforeOn>
      )}
    </Turn>
  );
}

const listWords = ({ players, days }: { players: number; days: number }) => `the last ${many(players, "person", "people")} they played with, for ${many(days, "day")}`;
function Recent({ setup: { recent_players: now, friends }, reload, live }: Works) {
  const setting = useSetting(reload);
  const { save, asked, setAsked } = setting;
  const is = now ?? { players: RECENT.players.usual, days: RECENT.days.usual };
  const [players, setPlayers] = useState(String(is.players));
  const [days, setDays] = useState(String(is.days));
  useEffect(() => (setPlayers(String(is.players)), setDays(String(is.days))), [is.players, is.days]);
  const fits = !wrongNumber(players, RECENT.players.least, RECENT.players.most) && !wrongNumber(days, RECENT.days.least, RECENT.days.most);
  const dirty = !!now && (Number(players) !== is.players || Number(days) !== is.days);
  const can = live && fits && dirty;
  return (
    <Turn
      id="recent"
      needs="recent_players"
      name="Recent players"
      on={!!now}
      disabled={!live || save.busy || (!friends && !now)}
      onChange={(on) => (on ? setAsked(true) : void save.act({ recent_players: null }, "Recent players are off. If you turn them on again, every list starts empty."))}
      about={<>A player sees {listWords(is)}, and can ask them to be friends. A live room notes who played together when its match ends with a result. For module rooms and other rounds your server says it. <a href="/docs/social#recent">How to build it</a></>}
    >
      {!friends && <NeedsFriends what="Recent players" />}
      {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      {now && (
        <form className="stack" onSubmit={(e) => (e.preventDefault(), can && save.act({ recent_players: { players: Number(players), days: Number(days) } }, `Players now see ${listWords({ players: Number(players), days: Number(days) })}.`))}>
          <div className="pair">
            <Num label="People in the list" least={RECENT.players.least} most={RECENT.players.most} value={players} onChange={(to) => (save.clear(), setPlayers(to))} disabled={!live} />
            <Num label="Days they stay" least={RECENT.days.least} most={RECENT.days.most} value={days} onChange={(to) => (save.clear(), setDays(to))} disabled={!live} />
          </div>
          <p className="hint">Say the same number of days in your privacy notice. A longer time also counts for the people who are in a list now.</p>
          <SaveRow dirty={dirty} {...save.button} disabled={!can} onUndo={() => (save.clear(), setPlayers(String(is.players)), setDays(String(is.days)))}>Save the list</SaveRow>
        </form>
      )}
      {asked && (
        <BeforeOn of="recent_players" title="Turn on recent players?" yes="Turn on recent players" setting={setting} onYes={() => save.act({ recent_players: { players: RECENT.players.usual, days: RECENT.days.usual } }, "Recent players are on. Your server can send who played together now, and live rooms add their players.")}>
          Put a switch beside the list, so that a player can leave the lists of others.
        </BeforeOn>
      )}
    </Turn>
  );
}

/* ---- Invite links ---- */

/** Off closes the links and deletes none. It does delete the settings, so it asks when there are some. */
function Links({ setup, numbers, reload, live }: Works) {
  const { invite_links: now } = setup;
  const setting = useSetting(reload);
  const { save, asked, setAsked } = setting;
  const turnOff = () => save.act({ invite_links: null }, "Invite links are off. The ones players shared don't work now.");
  return (
    <Turn
      id="invite-links"
      needs="invite_links"
      name="Invite links"
      on={!!now}
      disabled={!live || save.busy}
      onChange={(on) => (on || now?.open || now?.web || now?.referral ? setAsked(on) : void turnOff())}
      about={<>A player shares a link, and its page opens your game with a code. You can count who brings in new players. <a href="/docs/social#links">How to build it</a></>}
    >
      {save.problem && asked === undefined && !now && <Wrong>{save.problem.message}</Wrong>}
      {now && <Figures of={{ invites: null, invite_links: now }} numbers={numbers} />}
      {asked === false && (
        <BeforeOff title="Turn off invite links?" setting={setting} onYes={turnOff}>
          The links players shared don't work while this is off. It also deletes the settings here: the addresses of your game, and how new players count.
        </BeforeOff>
      )}
      {now && <LinksForm now={now} setup={setup} save={save} live={live} />}
      {asked && (
        <BeforeOn of="invite_links" title="Turn on invite links?" yes="Turn on invite links" setting={setting} onYes={() => save.act({ invite_links: { days: INVITE_LINKS.days.usual } }, "Invite links are on. Now say where the page leads.")}>
          Your game needs a list of a player's links with a button that takes one back, and a field for the code of a new player.
        </BeforeOn>
      )}
    </Turn>
  );
}

function LinksForm({ now, setup, save, live }: { now: NonNullable<SocialSetup["invite_links"]>; setup: Rewards; save: Setting["save"]; live: boolean }) {
  const { app } = useApp();
  const [draft, setDraft] = useState(() => linksDraft(now));
  const kept = JSON.stringify(now);
  useEffect(() => setDraft(linksDraft(now)), [kept]);
  const set = (some: Partial<LinksDraft>) => (save.clear(), setDraft((old) => ({ ...old, ...some })));
  const to = readLinks(draft);
  const same = JSON.stringify(draft) === JSON.stringify(linksDraft(now)) || (!!to && JSON.stringify(readLinks(linksDraft(now))) === JSON.stringify(to));
  const actions = actionsOf(setup);
  const choices = actions.map((value) => ({ value }));
  const gives = draft.counts_as.trim();
  const wrong = { on: wrongAction(draft.on), gives: wrongAction(gives) };
  return (
    <form className="stack wide" onSubmit={(e) => (e.preventDefault(), live && to && !same && save.act({ invite_links: to }, "The settings for invite links are saved."))}>
      <Num label="Days that a link works" hint="It counts for new links. Those that players shared keep their last day." least={INVITE_LINKS.days.least} most={INVITE_LINKS.days.most} value={draft.days} onChange={(days) => set({ days })} disabled={!live} />
      <div className="stack">
        <Field label="Address that opens your game" hint="Optional. Write {code} where the code belongs." className="mono" inputMode="url" autoComplete="off" spellCheck={false} maxLength={300} placeholder="mygame://join/{code}" value={draft.open} onChange={(open) => set({ open })} wrong={wrongPlace(draft.open, true)} disabled={!live} />
        <Field label="Address of your game in a browser" hint="Optional, for a game that runs on the web." className="mono" inputMode="url" autoComplete="off" spellCheck={false} maxLength={300} placeholder="https://game.example/?invite={code}" value={draft.web} onChange={(web) => set({ web })} wrong={wrongPlace(draft.web)} disabled={!live} />
      </div>
      <Behind draft={draft} notice={setup.privacy_url} />
      <div className="stack">
        <div className="field"><Check label="Count who brings in new players" about="Who shared the link then gets an action, and you can give points or an achievement for it." checked={draft.counts} onChange={(counts) => set({ counts })} disabled={!live} /></div>
        {draft.counts && (
          <>
            <Pick
              label="When does a new player count?"
              value={draft.by}
              onChange={(by) => set({ by })}
              options={[
                { value: "action", label: "After an action", about: "When your server sends this action for the new player. One that a game sends doesn't count.", disabled: !live },
                { value: "server", label: "When your server says so", about: "Your server makes one call for each new player.", disabled: !live },
              ]}
            />
            {draft.by === "action" && <Suggest label="The action of the new player" hint="Pick one that takes time, such as level_done. One person can make many accounts." className="mono" choices={choices} maxLength={32} autoComplete="off" spellCheck={false} value={draft.on} onChange={(on) => set({ on })} wrong={wrong.on} disabled={!live} />}
            <div className="stack tight">
              <Suggest label="The action that the inviter gets" hint="Such as friend_joined. It counts like any other action." className="mono" choices={choices} maxLength={32} autoComplete="off" spellCheck={false} value={draft.counts_as} onChange={(counts_as) => set({ counts_as })} wrong={wrong.gives} disabled={!live} />
              <CheckFirst of="referral" />
              {gives && !wrong.gives && !actions.includes(gives) && <p className="small"><State is="warn">Nothing counts this action yet.</State> The inviter gets nothing for it. <Link to={`/app/${app.id}/rewards`}>Add a reward for it</Link></p>}
            </div>
            <Num label="New players that count for one player" hint="More can still join by the link." least={INVITE_LINKS.most.least} most={INVITE_LINKS.most.most} value={draft.most} onChange={(most) => set({ most })} disabled={!live} />
          </>
        )}
      </div>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <SaveRow dirty={!same} {...save.button} disabled={!live || !to} onUndo={() => (save.clear(), setDraft(linksDraft(now)))}>Save the settings for links</SaveRow>
    </form>
  );
}

type Behind = "works" | "full" | "ended" | "wrong";
const MADE_UP = "H7KQ2MXA";
const NOTES: Record<Behind, string> = {
  works: "It names nobody. The new player sees who shared the link in your game, after they send the code.",
  full: "The page stays the same. New players still get what was sent with the link, but no one counts any more.",
  ended: "The link reached its last day, or the player took it back.",
  wrong: "A wrong code has the same page as one that ended, so that no one learns which codes existed.",
};
/** The page behind a link, with the words of the page itself: worker/link-page.ts. The stores come from the profile, as there. */
function Behind({ draft, notice }: { draft: LinksDraft; notice: string | null }) {
  const { app, at } = useApp();
  const page = useData<ProfilePage>(app.test_of ? `/api/apps/${encodeURIComponent(app.test_of.id)}/profile` : `${at}/profile`);
  const [picked, setPicked] = useState<Behind>("works");
  const state = picked === "full" && !draft.counts ? "works" : picked;
  const { headline, platforms = [] } = page.data?.profile ?? {};
  const say = (text: string, platform = "") => text.replace("{game}", app.name).replace("{platform}", platform);
  const filled = (text: string, game?: boolean) => (text.trim() && !wrongPlace(text, game) ? text.trim().replace("{code}", MADE_UP) : undefined);
  const hostOf = (to: string) => (to.startsWith("https:") ? new URL(to).host : undefined);
  const [open, own] = [filled(draft.open, true), filled(draft.web)];
  const stores = platforms.flatMap(({ platform, url }) => (url ? [{ platform, url }] : []));
  const web = own ?? stores.find(({ platform }) => platform === "web")?.url;
  const buttons = [
    ...(open ? [{ says: LINK_WORDS.open, host: hostOf(open) }] : []),
    ...(web ? [{ says: LINK_WORDS.web, host: hostOf(web) }] : []),
    ...stores.flatMap(({ platform, url }) => (platform === "web" ? [] : [{ says: say(LINK_WORDS.store, PLATFORMS[platform]), host: hostOf(url) }])),
  ];
  const first = !open && !own; // Then the code comes before the buttons.
  const code = <div className="behind-code"><b>{LINK_WORDS.code}</b><p className="mono">{MADE_UP}</p><p className="quiet small">{LINK_WORDS.how}</p></div>;
  const bare = !page.problem && !!page.data && !stores.length;
  return (
    <div className="stack tight">
      <Fold title="See what people see behind a link" icon="browser" side={bare && !buttons.length && <State is="warn">no button yet</State>}>
      <Pick
        label="What people see behind a link"
        hideLabel
        hint="With a made-up code. The buttons do nothing here."
        value={state}
        onChange={setPicked}
        options={[{ value: "works", label: "It works" }, ...(draft.counts ? [{ value: "full" as const, label: "Enough joined" }] : []), { value: "ended", label: "It ended" }, { value: "wrong", label: "Wrong code" }]}
      />
      <div aria-live="polite" className="stack tight">
        <div className="behind">
          {state === "ended" || state === "wrong" ? (
            <>
              <p className="behind-title">{LINK_WORDS.gone_title}</p>
              <p className="quiet">{LINK_WORDS.gone}</p>
            </>
          ) : (
            <>
              <p className="row behind-who"><Logo of={app} /><b className="long"><bdi>{app.name}</bdi></b></p>
              <p className="behind-title long">{say(LINK_WORDS.invites)}</p>
              {headline && <p className="quiet long"><bdi>{headline}</bdi></p>}
              {first && code}
              {buttons.length > 0 && <ul>{buttons.map(({ says, host }, i) => <li key={says} className={i || first ? undefined : "main"}><b>{says}</b>{host && <span className="quiet small">{host}</span>}</li>)}</ul>}
              {!first && code}
              {notice && <p className="quiet small">{LINK_WORDS.privacy}</p>}
            </>
          )}
        </div>
        <p className="quiet small">{NOTES[state]}</p>
      </div>
      {page.problem ? (
        <p className="quiet small">We couldn't read the profile of the app, so the buttons for its stores are missing here.</p>
      ) : (
        bare && <p className="small"><Link to={`/app/${app.test_of?.id ?? app.id}/settings/profile`}>Add a store address to the profile</Link>, so that the page can lead there.</p>
      )}
      </Fold>
    </div>
  );
}

/* ---- Groups ---- */

const groupWords = ({ from, values, least, open, forget_days }: GroupLine) =>
  `${from === "player" ? `Players choose from a list of ${values?.length ?? 0}.` : "Your server puts players in."} A ranking shows from ${least} players on. ${open ? "Anyone can read all of them." : from === "player" ? "A player reads the one they chose." : "A player reads only their own."}${forget_days ? ` It's forgotten ${many(forget_days, "day")} after ${from === "player" ? "the last choice" : "your server last sent it"}.` : ""}`;

function Groups({ setup: { groups, groups_ending: ending }, numbers, reload, live }: Works) {
  const { app } = useApp();
  const setting = useSetting(reload);
  const { save } = setting;
  const [edits, setEdits] = useState<string>(); // The key of one, or "" for a new one.
  const [gone, setGone] = useState<GroupLine>();
  const [pressed, setPressed] = useState(""); // The group whose "Turn on" shows how the press goes.
  const closed = !!app.for_children;
  useEffect(() => {
    if (!ending) return;
    return follow(() => document.visibilityState === "visible" && void reload(), 20_000);
  }, [ending]);
  const turnOff = async (group: GroupLine) => {
    setPressed("");
    if (await save.act({ groups: [{ ...group, off: true }] }, `${group.title} is off. Who was in which one is being deleted.`)) setGone(undefined);
  };
  /** The form goes with the button that had the keyboard. It goes on at the group, or at the button for a new one. */
  const close = (key?: string) => {
    flushSync(() => setEdits(undefined));
    document.querySelector<HTMLElement>(key ? `#group-${key} button` : "#groups [data-add]")?.focus();
  };
  return (
    <section className="turn" id="groups">
      <h3>Groups on boards</h3>
      <p className="quiet">Players can see how they rank inside their own city or school. You set up a kind, such as City, and each player can be in one group of it, such as Lisbon. Your game shows that ranking, and the board pages here don't. <a href="/docs/social#groups">How to build it</a></p>
      <p className="quiet small">For players who score together, <Link to={`/app/${app.id}/settings/players#teams`}>use teams</Link>.</p>
      {!closed && <Need of="groups" />}
      <div role="status">
        {ending && (
          <>
            <p><State is="wait">The values of a group that you turned off are still being deleted</State></p>
            <p className="quiet small">In a large app this takes some minutes. Until then you can't turn that group on again.</p>
          </>
        )}
      </div>
      {save.problem && !gone && edits === undefined && <Wrong>{save.problem.message}</Wrong>}
      {!groups.length && edits === undefined && <p>No groups yet. Players rank against everyone.</p>}
      {numbers.problem && !numbers.data && groups.length > 0 && <p className="quiet small">We couldn't count who is in them. <Button kind="plain" onClick={numbers.reload}>Try again</Button></p>}
      {groups.length > 0 && (
        <ul className="holds">
          {groups.map((group) => {
            const members = numbers.data?.groups?.[group.key] ?? 0;
            return (
              <li key={group.key} id={`group-${group.key}`}>
                {edits === group.key ? (
                  <GroupForm old={group} members={members} groups={groups} setting={setting} live={live} onDone={close} />
                ) : (
                  <>
                    <div className="stack tight">
                      <h4 className="long">{group.title} <code className="quiet small">{group.key}</code></h4>
                      {group.off ? <State is="none">Off</State> : <State is={group.open ? "warn" : "good"} icon={group.open ? "globe" : undefined}>{group.open ? "On, and open to anyone" : "On"}</State>}
                      {!group.off && <p className="quiet small">{groupWords(group)}</p>}
                      {!group.off && numbers.data && <p className="small">{members ? `${many(members, "player")} ${members === 1 ? "is" : "are"} in a group.` : group.from === "player" ? "No player has chosen a group yet." : "Your server hasn't put anyone in a group yet."}</p>}
                    </div>
                    <div className="row">
                      {group.off ? (
                        <Button busy={save.busy && pressed === group.key} failed={!!save.problem && pressed === group.key} disabled={!live || closed || ending || (save.busy && pressed !== group.key)} onClick={() => (setPressed(group.key), save.act({ groups: [{ ...group, off: false }] }, `${group.title} is on. Everyone starts without a group.`))}>Turn on<span className="sr"> {group.title}</span></Button>
                      ) : (
                        <>
                          <Button disabled={!live} onClick={() => (save.clear(), setPressed(""), setEdits(group.key))}>Change<span className="sr"> {group.title}</span></Button>
                          <Button kind="danger" disabled={!live} onClick={() => (save.clear(), setGone(group))}>Turn off<span className="sr"> {group.title}</span></Button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {edits === "" && <GroupForm groups={groups} setting={setting} live={live} onDone={close} />}
      {edits !== "" && !closed && (groups.length < GROUPS.kinds ? <div><Button icon="plus" data-add="" disabled={!live} onClick={() => (save.clear(), setPressed(""), setEdits(""))}>Add a kind of group</Button></div> : <p className="quiet small">An app can have {GROUPS.kinds} kinds of groups. One that is off counts too, and you can turn it on again.</p>)}
      {groups.length > 0 && groups.length < GROUPS.kinds && <p className="quiet small">{groups.length} of {GROUPS.kinds} kinds.</p>}
      {gone && (
        <Ask title={`Turn off ${gone.title}?`} yes="Turn off and delete" busy={save.busy} problem={save.problem} onYes={() => turnOff(gone)} onNo={() => (setGone(undefined), save.clear())}>
          <p>This deletes which group each player is in{numbers.data?.groups?.[gone.key] ? `, for ${many(numbers.data.groups[gone.key]!, "player")}` : ""}. You can't undo it. Scores stay on the boards.</p>
          <p>If you turn it on again, everyone starts without a group.</p>
        </Ask>
      )}
    </section>
  );
}

function GroupForm({ old, members = 0, groups, setting: { save }, live, onDone }: { old?: GroupLine; members?: number; groups: GroupLine[]; setting: Setting; live: boolean; onDone: (key?: string) => void }) {
  const [draft, setDraft] = useState(() => groupDraft(old));
  const [ownKey, setOwnKey] = useState(false);
  const [asked, setAsked] = useState(false);
  const set = (some: Partial<GroupDraft>) => (save.clear(), setDraft((was) => ({ ...was, ...some })));
  const taken = !old && groups.some(({ key }) => key === draft.key.trim());
  const to = taken ? null : readGroup(draft);
  const same = !!old && JSON.stringify(readGroup(groupDraft(old))) === JSON.stringify(to);
  const fewer = !!old?.values && !!to && old.values.some((one) => !to.values?.includes(one)) && !!to.values;
  const known = GROUPS.least.least <= Number(draft.least) && Number(draft.least) < 5;
  const send = async () => {
    if (await save.act({ groups: [to!] }, `${to!.title} is ${old ? "saved" : "on"}.`)) onDone(to!.key);
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(groupDraft(old));
  useUnsaved(!old && dirty); // A change of one that is there says it in its `SaveRow`.
  const cancel = <Button kind="plain" onClick={() => (save.clear(), onDone(old?.key))}>Cancel</Button>;
  return (
    <>
      <form className="stack wide group-form" aria-label={old ? `Change ${old.title}` : "New kind of group"} onSubmit={(e) => (e.preventDefault(), live && to && !same && (opensMore(old, to) ? setAsked(true) : void send()))}>
        <div className="stack">
          <Field label="Title" hint="Players see it, such as City." autoFocus maxLength={80} autoComplete="off" value={draft.title} onChange={(title) => set({ title, ...(!old && !ownKey && { key: keyFrom(title, groups) }) })} disabled={!live} />
          {!old && <Field label="Key" hint="Your game and your server name the group with it. It cannot change later." className="mono" maxLength={32} autoComplete="off" spellCheck={false} value={draft.key} onChange={(key) => (setOwnKey(true), set({ key }))} wrong={taken ? "This app has a group with that key." : wrongAction(draft.key)} disabled={!live} />}
        </div>
        <Pick
          label="Who puts a player into a group"
          hint={members > 0 && "This can't change while players are in one. Turn the group off first, which deletes who is in it."}
          value={draft.from}
          onChange={(from) => set({ from })}
          options={[
            { value: "player", label: "The player chooses", about: `From your list, up to ${GROUPS.changes} times a day. They can choose another one and read that, so it isn't closed.`, disabled: !live || members > 0 },
            { value: "server", label: "Only your server", about: "For a school, a class or a company.", disabled: !live || members > 0 },
          ]}
        />
        <div className="stack tight">
          <Field label={draft.from === "player" ? "Groups to choose from" : "Groups that are allowed"} hint={`${draft.from === "player" ? "" : "Optional. Without a list, your server can send any. "}One on each line, up to ${GROUPS.values}, such as lisbon. Your game shows its own names for them.`} rows={6} className="mono" value={draft.values} onChange={(values) => set({ values })} wrong={wrongValues(draft.values)} disabled={!live} />
          <p className="quiet small">{many(valuesOf(draft.values).length, "group")}. Never use something sensitive, such as a religion or health.</p>
          {fewer && <p className="small"><State is="warn">You took one off the list.</State> Players who are in it keep it until they choose again{to?.forget_days ? " or it ends" : ""}.</p>}
        </div>
        <div className="stack tight">
          <Num label="Players with a score before a ranking shows" hint="In a small group, everyone can tell who is who." least={GROUPS.least.least} most={GROUPS.least.most} value={draft.least} onChange={(least) => set({ least })} disabled={!live} />
          {known && <p className="small"><State is="warn">That is a small group.</State> With two players in it, each one knows the score of the other.</p>}
        </div>
        <div className="stack tight">
          <Num label="Days until it's forgotten" hint={`Optional, ${GROUPS.forget.least} to ${GROUPS.forget.most}. Counted from the day the player last chose it or your server last sent it. Playing doesn't extend it.`} optional least={GROUPS.forget.least} most={GROUPS.forget.most} value={draft.forget} onChange={(forget) => set({ forget })} disabled={!live} />
          {!!to?.forget_days && <p className="quiet small">Players who don't choose again are taken out of the group. It isn't in new backups, and after a restore they choose again.</p>}
          {!!to?.forget_days && !old?.forget_days && members > 0 && <p className="small">{members === 1 ? "The player who is in one now keeps" : `The ${many(members, "player")} who are in one now keep`} it for {many(to.forget_days, "day")} from today.</p>}
          {endsSooner(old, to) && <p className="small"><State is="warn">That is sooner than before.</State> Players who chose longer ago are taken out at once. You can't undo it.</p>}
        </div>
        <div className="stack tight">
          <div className="field"><Check label="Anyone can read every group" about={canOpen(draft) || !live ? "Even people who don't play. Say so before a player chooses." : `Only where players choose, with ${GROUPS.open_least} players or more.`} checked={draft.open && canOpen(draft)} onChange={(open) => set({ open })} disabled={!live || !canOpen(draft)} /></div>
          {draft.open && canOpen(draft) && <Need of="open_groups" />}
        </div>
        {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
        {old ? (
          <>
            <SaveRow dirty={dirty} {...save.button} disabled={!live || !to || same}>Save the group</SaveRow>
            <div>{cancel}</div>
          </>
        ) : (
          <div className="row">
            <Button type="submit" kind="main" {...save.button} disabled={!live || !to}>Add the group</Button>
            {cancel}
          </div>
        )}
      </form>
      {asked && to && (
        <Ask title={`Open ${to.title} to anyone?`} yes="Open it" busy={save.busy} problem={save.problem} onYes={send} onNo={() => (setAsked(false), save.clear())}>
          <p>Everyone can then read who is in each group and their scores, even people who don't play.</p>
          <p>Tell the players who are in one already, before you do this. You can close it again, but not undo what someone has read.</p>
        </Ask>
      )}
    </>
  );
}

/* ---- Player cards ---- */

/** Off deletes nothing of a player, but what stands on a card. */
function Cards({ setup, reload, live }: Works) {
  const { app } = useApp();
  const { player_cards: now } = setup;
  const setting = useSetting(reload);
  const { save, asked, setAsked } = setting;
  const from = cardChoices(setup, app.boards);
  const turnOff = () => save.act({ player_cards: null }, "Player cards are off.");
  return (
    <Turn
      id="cards"
      needs="player_cards"
      name="Player cards"
      on={!!now}
      disabled={!live || save.busy}
      onChange={(on) => (on || now?.goals.length || now?.numbers.length ? setAsked(on) : void turnOff())}
      about={<>A player opens another one and sees the name, the look, and the level, achievements and numbers that you pick. <a href="/docs/social#cards">How to build it</a></>}
    >
      {save.problem && asked === undefined && !now && <Wrong>{save.problem.message}</Wrong>}
      {now && <CardForm now={now} from={from} save={save} live={live} />}
      {asked === false && (
        <BeforeOff title="Turn off player cards?" setting={setting} onYes={turnOff}>
          No one can open a card any more. This also deletes the settings here: the level, achievements and numbers that you picked.
        </BeforeOff>
      )}
      {asked && (
        <BeforeOn of="player_cards" title="Turn on player cards?" yes="Turn on player cards" setting={setting} onYes={() => save.act({ player_cards: { level: from.levels[0]?.key ?? null, goals: [], numbers: [] } }, "Player cards are on. Now pick what a card shows.")}>
          Your game needs the switch that hides a player from public boards. It takes the card away too.
        </BeforeOn>
      )}
    </Turn>
  );
}

const NUMBERS = ["1,840", "12", "350", "7"]; // On the made-up card.
type Card = NonNullable<SocialSetup["player_cards"]>;
function CardForm({ now, from, save, live }: { now: Card; from: ReturnType<typeof cardChoices>; save: Setting["save"]; live: boolean }) {
  const { app } = useApp();
  const [draft, setDraft] = useState(now);
  const kept = JSON.stringify(now);
  useEffect(() => setDraft(now), [kept]);
  const set = (some: Partial<Card>) => (save.clear(), setDraft((old) => ({ ...old, ...some })));
  const same = JSON.stringify(draft) === kept;
  const titleIn = (choices: Choice[], value: string) => choices.find((one) => one.value === value)?.about ?? value;
  const level = from.levels.find(({ key }) => key === draft.level);
  return (
    <form className="stack wide" onSubmit={(e) => (e.preventDefault(), live && !same && save.act({ player_cards: draft }, "The card is saved."))}>
      {from.levels.length > 0 || draft.level ? (
        <Pick
          label="Level to show"
          hint={`From a currency with levels, such as XP. The card shows the level${app.for_children ? "." : ", and the balance only if you add it under Numbers."}`}
          value={draft.level ?? ""}
          onChange={(key) => set({ level: key || null })}
          options={[{ value: "", label: "None", disabled: !live }, ...from.levels.map(({ key, title }) => ({ value: key, label: title, disabled: !live })), ...(draft.level && !level ? [{ value: draft.level, label: draft.level, disabled: !live }] : [])]}
        />
      ) : (
        <p className="quiet small">A card can show a level too, once a currency has levels. <Link to={`/app/${app.id}/rewards/currencies`}>Go to the currencies</Link></p>
      )}
      <OnCard what="achievement or quest" title="Achievements and quests" hint="A card shows those that the player has." most={PLAYER_CARDS.goals} choices={from.goals} value={draft.goals} onChange={(goals) => set({ goals })} live={live} />
      {app.for_children && !draft.numbers.length ? (
        <p className="quiet small">A game made for children shows no numbers on a card.</p>
      ) : (
        <div className="stack tight">
          <OnCard what="number" title="Numbers" hint="From a public board, a streak, a currency or a counter that isn't secret." most={PLAYER_CARDS.numbers} choices={from.numbers} value={draft.numbers} onChange={(numbers) => set({ numbers })} live={live} />
          {draft.numbers.length > 0 && <Need of="player_card_numbers" />}
        </div>
      )}
      <div className="card-eg" aria-live="polite">
        <p className="quiet small">A made-up player, with made-up numbers:</p>
        <div>
          <p><Named name="Ann" label="Ann" /></p>
          {draft.level && <p className="quiet">Level 4 in {level?.title ?? draft.level}</p>}
          {draft.goals.length > 0 && <ul className="dots">{draft.goals.map((key) => <li key={key}>{titleIn(from.goals, key)}</li>)}</ul>}
          {draft.numbers.length > 0 && <dl className="facts small-facts">{draft.numbers.map((name, i) => <div key={name}><dt>{titleIn(from.numbers, name)}</dt><dd>{NUMBERS[i]}</dd></div>)}</dl>}
        </div>
      </div>
      {save.problem && <Wrong>{save.problem.message}</Wrong>}
      <SaveRow dirty={!same} {...save.button} disabled={!live} onUndo={() => (save.clear(), setDraft(now))}>Save the card</SaveRow>
    </form>
  );
}

/** A few of many, in the order in which the card shows them. */
function OnCard({ what, title, hint, most, choices, value, onChange, live }: { what: string; title: string; hint: string; most: number; choices: Choice[]; value: string[]; onChange: (value: string[]) => void; live: boolean }) {
  const [text, setText] = useState("");
  const free = choices.filter((one) => !value.includes(one.value));
  const pick = free.find((one) => one.value === text.trim());
  const add = (button: HTMLElement | null) => {
    const box = button?.closest("fieldset");
    flushSync(() => (onChange([...value, pick!.value]), setText("")));
    // The button stops working, and goes with the field when the list is full. So the keyboard goes on beside it.
    (box?.querySelector<HTMLElement>("[data-add]") ?? [...(box?.querySelectorAll<HTMLElement>("li button") ?? [])].at(-1))?.focus();
  };
  return (
    <fieldset className="field">
      <legend>{title}</legend>
      <p className="hint">{hint} Up to {most}.</p>
      {value.length > 0 && (
        <ul className="tries">
          {value.map((one) => {
            const about = choices.find((choice) => choice.value === one)?.about;
            return (
              <li key={one}>
                <span className="long">{about ?? one} {about && <code className="quiet small">{one}</code>}{!about && <State is="warn">not on cards now</State>}</span>
                <Button kind="plain" icon="trash" disabled={!live} aria-label={`Take ${about ?? one} off the card`} onClick={(e) => takeOut(e.currentTarget, () => onChange(value.filter((other) => other !== one)))}>Remove</Button>
              </li>
            );
          })}
        </ul>
      )}
      {!choices.length && !value.length && <p className="quiet small">There is none that a card can show.</p>}
      {free.length > 0 && value.length < most && (
        <div className="own-words">
          <Suggest label={`Add ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`} data-add="" className="mono" choices={free} autoComplete="off" spellCheck={false} value={text} onChange={setText} wrong={text.trim() && !free.some((one) => one.value.startsWith(text.trim())) ? "Pick one from the list." : undefined} disabled={!live} />
          <Button icon="plus" disabled={!live || !pick} onClick={(e) => add(e.currentTarget)}>Add</Button>
        </div>
      )}
    </fieldset>
  );
}

/* ---- One player ---- */

/** Where this player is, and what they said no to. Whom they invited is in no page. Nothing shows for a player who has nothing here. */
export function SocialOf({ player }: { player: string }) {
  const { app, at } = useApp();
  const [asked, setAsked] = useState<"links" | "groups">();
  const found = usePost(() => api<PlayerSocial>(`${at}/players/social`, { method: "POST", body: { player } }));
  const end = useAct(async (what: "links" | "groups") => {
    const said = await api<{ ended?: number; left?: number }>(`${at}/players/${what}`, { method: "POST", body: { player } });
    await found.reload();
    setAsked(undefined);
    return said;
  }, (said, what) => (what === "links" ? `${many(said.ended ?? 0, "link")} ended.` : `The player left ${many(said.left ?? 0, "group")}.`));
  const has = found.data;
  if (!has) return found.problem && found.problem.code !== "no_player" ? <Part sign="invite" title={TITLE}><Trouble problem={found.problem} retry={found.reload} /></Part> : null;
  const groups = Object.entries(has.groups);
  const noes = [has.no_invites && "invites to play", has.no_groups && "groups", has.no_recent && "being in the lists of recent players"].filter((one) => typeof one === "string");
  if (!groups.length && !has.open_links && !has.referred && !noes.length) return null;
  return (
    <Part sign="invite" title={TITLE}>
      <p className="quiet">We don't show who invited whom.{app.may.clear && " This player's links are in the copy of the player's data, under “Data”."}</p>
      <dl className="facts">
        {groups.map(([kind, value]) => <div key={kind}><dt>Group <code>{kind}</code></dt><dd className="long">{value}</dd></div>)}
        {has.open_links > 0 && <div><dt>Links that work now</dt><dd>{count(has.open_links)}</dd></div>}
        {has.referred > 0 && <div><dt>New players who count for this one</dt><dd>{count(has.referred)}</dd></div>}
      </dl>
      {noes.length > 0 && <p><State is="none" icon="prohibit">Said no to {noes.join(", ")}</State></p>}
      {app.may.clear && (has.open_links > 0 || groups.length > 0) && (
        <div className="row">
          {has.open_links > 0 && <Button onClick={() => setAsked("links")}>End the links</Button>}
          {groups.length > 0 && <Button onClick={() => setAsked("groups")}>Take out of the groups</Button>}
        </div>
      )}
      {asked && (
        <Ask title={asked === "links" ? "End this player's links?" : "Take this player out of the groups?"} yes={asked === "links" ? "End the links" : "Take the player out"} busy={end.busy} problem={end.problem} onYes={() => end.act(asked)} onNo={() => (setAsked(undefined), end.clear())}>
          <p>{asked === "links" ? "Every link that this player shared stops working now. You can't undo it, but the player can make a new one." : "The player is in no group from now on. You can't undo it, but the player or your server can choose one again."}</p>
        </Ask>
      )}
    </Part>
  );
}
