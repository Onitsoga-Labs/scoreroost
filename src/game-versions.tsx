import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import type { ProfilePage, Rewards, SavedRewards } from "../worker/contract";
import { PLATFORMS, languageName } from "../worker/listing-words";
import { GAME_VERSIONS } from "../worker/numbers";
import { VERSION, compareVersions, stateOf } from "../worker/versions";
import { useApp } from "./app";
import { api, useAct, useCheck, useData } from "./api";
import { Rules } from "./boards";
import "./health.css";
import { platformName } from "./shared";
import { Need } from "./privacy";
import { Ask, Check, Field, Loaded, Part, Pick, Picks, State, Wrong } from "./ui";
import { SaveRow } from "./unsaved";

/* Which versions of the game may play, as one part of the settings of an app. The game asks when it starts, and shows what it hears: worker/game-version.ts. */

type Versions = NonNullable<Rewards["game_versions"]>;
type Platform = keyof typeof PLATFORMS;
type Texts = Versions["must"];
/** By language. The empty one stands for all of them. */
type Typed = Record<string, string>;
type Draft = { platforms: Partial<Record<Platform, { oldest: string; newest: string }>>; must: Typed; offer: Typed; refuse: boolean };
const NAMES = Object.keys(PLATFORMS) as Platform[];

const typed = (texts: Texts, first: string): Typed => (texts === undefined ? {} : typeof texts === "string" ? { [first]: texts } : { ...texts });
const written = (texts: Typed): Texts => {
  const all = Object.entries(texts).flatMap(([language, text]) => (text.trim() ? [[language, text.trim()] as const] : []));
  return !all.length ? undefined : all[0]![0] === "" ? all[0]![1] : Object.fromEntries(all);
};
const draftOf = (now: Versions | null, first: string): Draft => ({
  platforms: Object.fromEntries(NAMES.flatMap((name) => (now?.platforms[name] ? [[name, { oldest: now.platforms[name].oldest ?? "", newest: now.platforms[name].newest ?? "" }]] : []))),
  must: typed(now?.must, first),
  offer: typed(now?.offer, first),
  refuse: now?.refuse ?? false,
});
/** What a save sends. Without a platform it is off. */
function toSend({ platforms, must, offer, refuse }: Draft): Versions | null {
  const lines = NAMES.flatMap((name) => {
    const { oldest = "", newest = "" } = platforms[name] ?? {};
    return oldest.trim() || newest.trim() ? [[name, { ...(oldest.trim() && { oldest: oldest.trim() }), ...(newest.trim() && { newest: newest.trim() }) }]] : [];
  });
  const [stop, tell] = [written(must), written(offer)];
  return lines.length ? { platforms: Object.fromEntries(lines), ...(stop !== undefined && { must: stop }), ...(tell !== undefined && { offer: tell }), refuse } : null;
}
const tooLong = (text = "") => (text.trim().length > GAME_VERSIONS.text ? `Use ${GAME_VERSIONS.text} characters or fewer. These are ${text.trim().length}.` : undefined);
const wrongVersion = (text: string) => (!text.trim() || VERSION.test(text.trim()) ? undefined : "Write one to three numbers, such as 1.4.0. It can end with -beta.2 or +123.");

export function VersionsPart({ setup, reload }: { setup: Rewards; reload: () => Promise<void> }) {
  const { app } = useApp();
  const now = setup.game_versions;
  const change = app.may.manage && app.status === "live";
  return (
    <Part sign="version" title="Game versions" alone>
      <p className="quiet">Set the newest version and the oldest one that still works, for each platform. Your game checks them when it starts. <a href="/docs/health#versions">How to build it</a></p>
      <Need of="game_versions" />
      {!now && <p><State is="none">Every version may play</State></p>}
      {change ? <Form key={JSON.stringify(now)} now={now} languages={setup.languages} reload={reload} /> : now && <Lines of={now} />}
      {!app.may.manage && <p className="quiet small">An owner or an admin of {app.workspace.name} can change this.</p>}
    </Part>
  );
}

/** The same for somebody who sees no other setting. */
export function VersionsSeen() {
  const { at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  return <Loaded from={setup} height="10rem">{(data) => <VersionsPart setup={data} reload={setup.reload} />}</Loaded>;
}

const Lines = ({ of }: { of: Versions }) => (
  <table className="table">
    <thead>
      <tr>
        <th scope="col">Platform</th>
        <th scope="col">Oldest that may play</th>
        <th scope="col">Newest version</th>
      </tr>
    </thead>
    <tbody>
      {NAMES.filter((name) => of.platforms[name]).map((name) => (
        <tr key={name}>
          <td data-name="Platform">{PLATFORMS[name]}</td>
          <td data-name="Oldest" className="mono">{of.platforms[name]!.oldest ?? <span className="quiet">any</span>}</td>
          <td data-name="Newest version" className="mono">{of.platforms[name]!.newest ?? <span className="quiet">not set</span>}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

function Form({ now, languages, reload }: { now: Versions | null; languages: string[]; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const profile = useData<ProfilePage>(app.test_of ? null : `${at}/profile`).data;
  const own = [now?.must, now?.offer].flatMap((texts) => (typeof texts === "object" ? Object.keys(texts) : []));
  const known = [...new Set([...languages, ...own])];
  const tongues = known.length ? known : [""];
  const [draft, setDraft] = useState(() => draftOf(now, tongues[0]!));
  const [tongue, setTongue] = useState(tongues[0]!); // The person writes in one language at a time.
  const [asked, setAsked] = useState(false);
  const on = NAMES.filter((name) => draft.platforms[name]);
  const sent = toSend(draft);
  const crossed = (name: Platform) => {
    const { oldest, newest } = sent?.platforms[name] ?? {};
    return oldest && newest && VERSION.test(oldest) && VERSION.test(newest) && compareVersions(oldest, newest) > 0 ? "The oldest one can't be above the newest one." : undefined;
  };
  const wrong = on.some((name) => wrongVersion(draft.platforms[name]!.oldest) || wrongVersion(draft.platforms[name]!.newest) || crossed(name));
  const long = [draft.must, draft.offer].flatMap((texts) => Object.keys(texts).filter((language) => tooLong(texts[language])));
  const changed = JSON.stringify(sent) !== JSON.stringify(toSend(draftOf(now, tongues[0]!)));
  const ready = changed && !wrong && !long.length;
  const check = useCheck<SavedRewards>(`${at}/setup`, ready ? JSON.stringify({ game_versions: sent, check: true }) : "");
  // Where players who can play now could not go on after the save.
  const stops = wrong ? [] : on.filter((name) => {
    const [to, was] = [sent?.platforms[name]?.oldest, now?.platforms[name]?.oldest];
    return to !== undefined && (was === undefined || compareVersions(to, was) > 0);
  });
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { game_versions: sent, check: false } });
    setAsked(false);
    await reload();
  }, () => (sent ? "Your game goes by these versions now." : "Every version may play now."));
  const refuses = !!sent?.refuse && !now?.refuse;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready && check.wrong === undefined) stops.length || refuses ? setAsked(true) : save.act();
  };
  const put = (name: Platform, to: object) => setDraft({ ...draft, platforms: { ...draft.platforms, [name]: { ...draft.platforms[name]!, ...to } } });
  const missing = profile && on.filter((name) => name !== "web" && !profile.profile?.platforms.some(({ platform, url }) => platform === name && url));
  const textField = (name: "must" | "offer", label: string, hint: string) => (
    <Field key={`${name} ${tongue}`} label={tongues.length > 1 ? `${label}, in ${languageName(tongue)}` : label} hint={hint} rows={2} dir="auto" value={draft[name][tongue] ?? ""} onChange={(text) => setDraft({ ...draft, [name]: { ...draft[name], [tongue]: text } })} wrong={tooLong(draft[name][tongue])} />
  );
  return (
    <>
      <form className="stack wide" onSubmit={submit}>
        <Picks
          label="Platforms with a rule"
          hint={on.length ? undefined : "Choose one to start. On the others every version may play."}
          options={NAMES.map((value) => ({ value, label: PLATFORMS[value], says: PLATFORMS[value] }))}
          value={on}
          onChange={(to) => setDraft({ ...draft, platforms: Object.fromEntries(to.map((name) => [name, draft.platforms[name] ?? { oldest: "", newest: "" }])) })}
        />
        {on.map((name) => (
          <fieldset key={name} className="field versions-of">
            <legend>{PLATFORMS[name]}</legend>
            <div className="row">
              <Field label="Oldest that may play" hint="Players below it can't go on until they update." className="mono" placeholder="any" value={draft.platforms[name]!.oldest} onChange={(oldest) => put(name, { oldest })} maxLength={GAME_VERSIONS.length} autoComplete="off" spellCheck={false} wrong={wrongVersion(draft.platforms[name]!.oldest) ?? crossed(name)} />
              <Field label="Newest version" hint="Players below it are told about the update and can keep playing. Change it after each release." className="mono" placeholder="not set" value={draft.platforms[name]!.newest} onChange={(newest) => put(name, { newest })} maxLength={GAME_VERSIONS.length} autoComplete="off" spellCheck={false} wrong={wrongVersion(draft.platforms[name]!.newest)} />
            </div>
          </fieldset>
        ))}
        {!!missing?.length && <p className="quiet small">The profile has no store link for {new Intl.ListFormat("en-GB").format(missing.map((name) => PLATFORMS[name]))}, so your game gets none to open. <Link to={`/app/${app.id}/settings/profile`}>Add it to the profile</Link></p>}
        {on.length > 0 && (
          <>
            {tongues.length > 1 && <Pick label="Language of the two texts" hint={`A player whose language has no text gets ${languageName(tongues[0]!)}, or the first text there is when that has none.`} value={tongue} onChange={setTongue} options={tongues.map((value) => ({ value, label: `${languageName(value)}${draft.must[value]?.trim() || draft.offer[value]?.trim() ? "" : " (no text yet)"}` }))} />}
            {textField("must", "Text for a version that is too old", "Your game shows it, with a button to the store. Without one your game needs a text of its own.")}
            {textField("offer", "Text when there is a newer one", "The player can go on without the update.")}
            <Check label="Refuse old versions on our side too" about="Calls that save something are refused from a version that is too old. Your game has to send its version with each call. A changed game can send another one." checked={draft.refuse} onChange={(refuse) => setDraft({ ...draft, refuse })} />
          </>
        )}
        {long.some((language) => language !== tongue) && <Wrong>The text in {languageName(long.find((language) => language !== tongue)!)} is too long.</Wrong>}
        <div aria-live="polite">{ready && (check.wrong !== undefined ? <Wrong>{check.wrong}</Wrong> : check.said?.game_versions && <Rules reads={check.said.game_versions.reads} />)}</div>
        {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
        {(changed || now) && <SaveRow dirty={changed} busy={!asked && save.busy} failed={!asked && !!save.problem} disabled={!ready || check.wrong !== undefined} onUndo={() => (setDraft(draftOf(now, tongues[0]!)), save.clear())}>Save the versions</SaveRow>}
      </form>
      {now && <Try rules={now} />}
      {asked && (
        <Ask calm={!stops.length} title={stops.length ? "Stop players with an older version?" : "Refuse calls from old versions?"} yes="Save the versions" busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          {stops.length > 0 && (
            <>
              <ul className="rules">{stops.map((name) => <li key={name}>On {PLATFORMS[name]}, players below <b className="mono">{sent!.platforms[name]!.oldest}</b> can't go on until they update.</li>)}</ul>
              <p>Check that the new version is in the store already. You can lower the number again at any time.</p>
            </>
          )}
          {refuses && <p>Scores and saves that an old version sends are lost.</p>}
        </Ask>
      )}
    </>
  );
}

const HEARS = {
  fine: { is: "good", text: "It can go on" },
  offer: { is: "warn", text: "It can go on, and learns that there is a newer one" },
  must: { is: "bad", text: "It has to update first" },
} as const;

/** What one version hears by the saved rules. The same code answers the game. */
function Try({ rules }: { rules: Versions }) {
  const on = NAMES.filter((name) => rules.platforms[name]);
  const [platform, setPlatform] = useState<Platform>(on[0]!);
  const [version, setVersion] = useState("");
  const { is, text } = HEARS[stateOf(rules, platform, VERSION.test(version.trim()) ? version.trim() : "0")];
  return (
    <div className="stack">
      <h3>Try a version</h3>
      {on.length > 1 && <Pick label="Platform" value={platform} onChange={setPlatform} options={on.map((value) => ({ value, label: platformName(value) }))} />}
      <Field label="Version of the game" hint="What the saved rules say about it." className="mono" value={version} onChange={setVersion} maxLength={GAME_VERSIONS.length} autoComplete="off" spellCheck={false} wrong={wrongVersion(version)} />
      <p role="status">{version.trim() && !wrongVersion(version) && <State is={is}>{text}</State>}</p>
    </div>
  );
}
