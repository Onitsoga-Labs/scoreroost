import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { Rewards, SavedRewards } from "../worker/contract";
import { useApp } from "./app";
import { type Problem, api, useAct, useCheck } from "./api";
import { Rules, keyFrom } from "./boards";
import { Replay } from "./replay";
import { FAKED, type Faked, NAME } from "./setup-form";
import { SaveRow } from "./shared";
import { useOtherApps } from "./studio";
import { Ask, Check, Field, Fold, Go, Page, Sign, Wrong } from "./ui";
import { SaveRow as Unsaved, useUnsaved } from "./unsaved";

/* What every form of a reward uses. */

/**
 * The kinds of reward, in the order in which they stand on the page. `most` is the server's own. `thing`: its name in worker/looks.ts, or null when players never see it.
 * `held`: what stays as it is once players have something from it.
 */
export const KINDS = {
  streaks: { one: "streak", thing: "streak", sign: "streak", title: "Streaks", most: 5, about: "A streak counts the days or weeks in a row in which a player does something.", example: "One `puzzle` a day keeps the run. A missed day takes a freeze.", held: "only its title, its looks, who sends the action and whether it is on can change" },
  currencies: { one: "currency", thing: "currency", sign: "currency", title: "Currencies", most: 5, about: "A currency is points that a player gets: coins to spend, or experience with levels.", example: "Each `puzzle` gives 10 coins, 50 a day at most. Each `hint` takes 5.", held: "only its title, its looks, how it is earned and whether it is on can change" },
  goals: { one: "achievement", thing: "goal", sign: "achievement", title: "Achievements & quests", most: 50, about: "An achievement counts what a player does, and gives them a badge. One that starts again or has dates is a quest.", example: "`puzzle` 10 times, and the player gets a badge and 50 coins.", held: "only its title, its looks, who sends the action, the daily draw and whether it is on can change" },
  leagues: { one: "league", thing: "league", sign: "league", title: "Leagues", most: 3, about: "A league puts the players of one tier in groups for a week. The best go up, and the last go down.", example: "30 players in Bronze compare their `puzzle` count. The first 5 go up to Silver.", held: "the action that it counts cannot change" },
  counters: { one: "counter", thing: "counter", sign: "counter", title: "Counters", most: 20, about: "A counter is a number that you name, such as energy or lives. A rule or your server changes it.", example: "Energy from 0 to 5. It gains 1 every 30 minutes.", held: "who it is for and when it starts again cannot change" },
  rules: { one: "rule", thing: null, sign: "rule", title: "Rules", most: 50, about: "A rule runs when a player does an action and your condition holds. It can change a counter, give or take points, give an item, send a message, count another action or tell your server.", example: "When a player does `play` and has energy, it takes 1 energy.", held: "" },
} as const;
export type Kind = keyof typeof KINDS;
export type Line = Rewards[Kind][number];

/** A line as a save takes it: without what we added for this page. */
export function toRule(line: Line) {
  const { reads: _, held: __, players: ___, tried: ____, value: _____, drawn: ______, next_draw_at: _______, ...rule } = line as Line & { players?: unknown; tried?: unknown; value?: unknown; drawn?: unknown; next_draw_at?: unknown };
  return rule;
}

/** What most people leave as it is, behind one line. `has`: a few words on what is there. `open`: something in it needs a look. */
export const More = ({ has, open, children }: { has: string; open?: boolean; children: ReactNode }) => (
  <Fold title="More settings" side={<span className="quiet small">{has}</span>} open={open}>
    <div className="stack wide">{children}</div>
  </Fold>
);

/**
 * Whether a form holds something that no save took yet. A change counts what a save would send now (`sends`) against what it would have sent at first.
 * A new thing also counts any typing, because a half-written one sends nothing. `picked`: a picture that waits for the save. Give `typed` to the form.
 */
export function useDirty(old: boolean, sends: unknown, picked?: boolean) {
  const now = JSON.stringify(sends);
  const first = useRef(now);
  const [typing, setTyping] = useState(false);
  const dirty = !!picked || now !== first.current || (!old && typing);
  useUnsaved(!old && dirty); // The row of a change says it itself.
  return { dirty, typed: () => setTyping(true) };
}

/** The frame of the forms. `item` is what a save would send, or null while the form cannot be right. `needs` names what is still missing. With `under`, the words stand under the form. `word`: a closer word than that of the kind. `before` makes what only a save makes, and gives what is sent. `sure`: a question before the save. `faked` finds the place in the form for a refusal of what players can fake, and the fields get it. */
export function Sheet({ kind, old, item, taken, needs, under, replay, word, before, sure, faked, picked, children }: { kind: Kind; old?: Line; item: { key: string } | null; taken: boolean; needs?: string | false; under?: boolean; replay?: Rewards; word?: string; before?: (item: { key: string }) => Promise<object>; picked?: boolean; sure?: { title: string; text: ReactNode } | false; faked?: (refused: Problem) => Faked | undefined; children: ReactNode | ((faked?: Faked) => ReactNode) }) {
  const { app, at } = useApp();
  const go = useNavigate();
  const { held, sign } = KINDS[kind];
  const one = word ?? KINDS[kind].one;
  const back = `/app/${app.id}/rewards/${kind}`;
  // The server explains it, so that this page and the engine cannot disagree.
  const { said, wrong, refused } = useCheck<SavedRewards>(`${at}/setup`, item && !taken ? JSON.stringify({ [kind]: [item], check: true }) : "");
  const { names } = useOtherApps();
  const ids = [item, old].flatMap((one) => (one as { do?: { app?: string }[] } | null)?.do?.flatMap(({ app }) => app ?? []) ?? []);
  const reads = said?.[kind]?.[0]?.reads ?? old?.reads;
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { [kind]: [before ? await before(item!) : item], check: false } });
    go(`${back}#${kind}-${item!.key}`);
  }, () => `The ${one} is ${old ? "saved" : "made"}.`);
  const { dirty, typed } = useDirty(!!old, item, picked);
  const [asked, setAsked] = useState(false);
  const place = refused && faked?.(refused);
  // It names one thing, the first from the top. A field that is wrong says so itself.
  const lacks = taken ? "Write another key." : item ? "" : needs || "One field is not right yet.";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!item || taken || wrong) return;
    if (sure) setAsked(true);
    else save.act();
  };
  return (
    <Page logo={<Sign of={sign} />} title={old ? `Change ${old.title}` : `New ${one}`} action={<Go to={back} icon="arrow-left">{KINDS[kind].title}</Go>}>
      <form className={`sheet ${under ? "under-form" : ""}`} onSubmit={submit} onChange={typed}>
        <div className="stack wide">
          {old?.held && held && <p className="quiet">Players have something from this, so {held}. For anything else, make a new one with another key.</p>}
          {typeof children === "function" ? children(place) : children}
        </div>
        <aside className="reads">
          <h2>What this {one} does</h2>
          <div aria-live="polite">{place ? <p>Change “{FAKED[place.at]}” first. The reason is beside it.</p> : wrong ? <Wrong>{wrong}</Wrong> : reads ? <Rules reads={names(reads, ids)} /> : lacks && <p className="quiet">{lacks}{(needs || taken) && " Then you read here what it does."}</p>}</div>
          {reads && !wrong && <p role="status">{lacks}</p>}
          {old ? (
            <>
              {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
              <Unsaved dirty={dirty} {...save.button} disabled={!item || taken || !!wrong}>{`Save the ${one}`}</Unsaved>
            </>
          ) : (
            <SaveRow save={asked ? { ...save, problem: undefined } : save} disabled={!item || taken || !!wrong} back={back}>{`Make the ${one}`}</SaveRow>
          )}
        </aside>
      </form>
      {asked && sure && (
        <Ask title={sure.title} yes={old ? `Save the ${one}` : `Make the ${one}`} calm busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          {sure.text}
        </Ask>
      )}
      {/* Only an edit: what the last events would count with it. A new draft is a new key, so no old answer stays beside it. */}
      {old && replay && <Replay key={JSON.stringify(item)} kind={kind} item={wrong || taken ? null : item} data={replay} />}
    </Page>
  );
}

export const wrongName = (text: string) => (!text || NAME.test(text) ? undefined : "Use 1 to 32 letters, numbers, _ or -, without spaces.");

/** The title and the key, which every kind has. The key comes from the title until the person writes their own. */
export function useNames(lines: { key: string }[], old?: { key: string; title: string; off?: boolean }, seen = "Players can see it.", whenOff = "It counts nothing more, and a player's progress leaves it out. What players have stays.") {
  const [title, setTitle] = useState(old?.title ?? "");
  const [own, setOwn] = useState<string>();
  const [off, setOff] = useState(old?.off ?? false);
  const key = old?.key ?? own ?? (title.trim() ? keyFrom(title, lines) : "");
  const taken = !old && lines.some((line) => line.key === key);
  const fields = (
    <>
      <Field label="Title" hint={seen} value={title} onChange={setTitle} maxLength={80} required autoComplete="off" />
      {!old && <Field label="Key" hint="Its short name in your code and in the API. You can't change it later." className="mono" value={key} onChange={setOwn} maxLength={32} required autoComplete="off" spellCheck={false} wrong={taken ? "This app has one with that key." : wrongName(key)} />}
    </>
  );
  const needs = !title.trim() ? "Add a title." : !key && "Add a key.";
  const onOff = old && (
    <fieldset className="field">
      <legend>On or off</legend>
      <Check label="On" about={`While it's off, ${whenOff[0]!.toLowerCase()}${whenOff.slice(1)}`} checked={!off} onChange={(on) => setOff(!on)} />
    </fieldset>
  );
  return { key, title: title.trim(), off, taken, needs, ok: !!title.trim() && !!key && !wrongName(key), fields, onOff };
}
