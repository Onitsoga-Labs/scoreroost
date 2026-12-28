import { useState } from "react";
import { Link } from "react-router";
import { formatScore } from "../worker/app-object/format";
import { birdName } from "../worker/bird-name";
import { childrenInWords, featureWords } from "../worker/children";
import type { BoardLine, ListingPage, ListingState, ProfilePage, ProfileWords, PublicKeyLine, Top } from "../worker/contract";
import { CATEGORIES, CATEGORY_WORDS, LANGUAGES, NEEDED, PLATFORMS, PLAY_MODES, PRICES, STATUSES, TYPES, languageName } from "../worker/listing-words";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { spread } from "./places";
import { Screenshots } from "./screenshots";
import "./settings.css";
import { Ask, Button, Check, Code, Drawn, Field, Go, Loaded, Page, Part, Pick, Picks, Sign, Stage, State, Wrong, count, useTell } from "./ui";

/*
 * The profile of the app: one form with fixed lists, its screenshots, and the way to a public page.
 * worker/profile.ts and worker/directory.ts have the rules. The logo and the banner are in the settings.
 */

type Listing = NonNullable<ListingPage["listing"]>;
const STATES: Record<ListingState, [is: "good" | "wait" | "bad" | "none", words: string]> = {
  draft: ["none", "not asked yet"],
  waiting: ["wait", "waiting for our answer"],
  shown: ["good", "public"],
  refused: ["bad", "we said no"],
  down: ["bad", "taken down by us"],
};
const NOT_OPEN = "The public game list is off in this copy.";

const Stands = ({ listing }: { listing: ListingPage["listing"] }) => {
  const [is, words] = listing ? STATES[listing.state] : (["none", "private"] as const);
  return <State is={is}>{words}</State>;
};

/** In the settings of a live app: how far its profile is, and the way to it. */
export function ProfilePart() {
  const { app, at } = useApp();
  const found = useData<ListingPage>(`${at}/listing`);
  return (
    <Part sign="profile" title="Profile">
      <p className="quiet">What the app is, in one standard form with screenshots. It is private until you ask for a public page.</p>
      <Loaded from={found} height="3rem">
        {({ listing }) => (
          <div className="row">
            <Stands listing={listing} />
            <Go to={`/app/${app.id}/settings/profile`}>Open the profile</Go>
          </div>
        )}
      </Loaded>
    </Part>
  );
}

export function ProfileOfApp() {
  const { app, at } = useApp();
  const found = useData<ProfilePage>(`${at}/profile`);
  const page = useData<ListingPage>(`${at}/listing`, 30_000);
  const none = !app.may.manage ? `An owner or an admin of ${app.workspace.name} can change the profile. Your role there does not allow it.` : app.test_of ? "A test app has no profile. Open the live app to write one." : undefined;
  const reload = () => Promise.all([found.reload(), page.reload()]).then(() => {});
  return (
    <Page title="Profile" logo={<Sign of="profile" />} action={app.may.manage && <Go to={`/app/${app.id}/settings`} icon="arrow-left">Back to the settings</Go>}>
      {none ? (
        <p className="quiet">{none}</p>
      ) : (
        <Loaded from={found} height="40rem">
          {({ profile }) => (
            <Loaded from={page} height="40rem">
              {(data) => {
                const { screenshots: _, ...words } = profile ?? { screenshots: [] };
                return (
                  <Editor saved={profile ? (words as ProfileWords) : null} data={data} reload={reload}>
                    {profile ? <Screenshots profile={profile} live={app.status === "live"} onSaved={reload} /> : <Part sign="logo" title="Screenshots"><p className="quiet">Save the profile first. Then you can add up to 8.</p></Part>}
                  </Editor>
                );
              }}
            </Loaded>
          )}
        </Loaded>
      )}
    </Page>
  );
}

/** Whether the app is made for children, as three answers. The part "Privacy" of the settings asks the same. */
export type Said = "yes" | "no" | "";
export const FOR_CHILDREN: { value: Said; label: string }[] = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }, { value: "", label: "Not answered" }];
export const asSaid = (is: boolean | null): Said => (is === null ? "" : is ? "yes" : "no");
export const isSaid = (said: Said) => (said === "" ? null : said === "yes");
export const NOTHING: Omit<ProfileWords, "type" | "name"> = { headline: null, description: null, categories: [], platforms: [], status: null, play_modes: [], price: null, languages: [], for_children: null, url: null, board: null };
const choices = <T extends string>(words: Record<T, string>) => (Object.entries(words) as [T, string][]).map(([value, label]) => ({ value, label, says: label }));
/** One of a few, or none of them. */
const orNot = <T extends string>(words: Record<T, string>) => [{ value: "" as T | "", label: "Not said" }, ...choices(words).map(({ value, label }) => ({ value: value as T | "", label }))];
const BY_NAME = LANGUAGES.map((value) => ({ value, label: languageName(value), says: languageName(value) })).sort((a, b) => a.label.localeCompare(b.label, "en"));
const textOf = (text: string | null) => text?.trim() || null;
/** The answer of a save takes the place of what was sent. What the person typed while it was on its way stays. */
export const unlessTyped = <T,>(sent: T, saved: T) => (now: T) => (now === sent ? saved : now);

function Editor({ saved, data, reload, children }: { saved: ProfileWords | null; data: ListingPage; reload: () => Promise<void>; children: React.ReactNode }) {
  const { app, at } = useApp();
  const tell = useTell();
  const { listing } = data;
  const live = app.status === "live";
  const [words, setWords] = useState<ProfileWords>(() => saved ?? { type: "game", name: app.name, ...NOTHING });
  const set = (more: Partial<ProfileWords>) => setWords((old) => ({ ...old, ...more }));
  const keys = useData<{ keys: PublicKeyLine[] }>(`${at}/public-keys`);
  const key = keys.data?.keys.find(({ revoked }) => revoked === null)?.key;
  const boards = app.boards.filter((board) => board.public && !board.archived && !board.unchecked && !board.creations); // A public page shows no scores that can be faked.
  const chosen = boards.find((one) => one.key === words.board);

  const sent: ProfileWords = {
    ...words,
    name: words.name.trim(),
    headline: textOf(words.headline),
    description: textOf(words.description),
    url: textOf(words.url),
    platforms: words.platforms.map(({ platform, url }) => ({ platform, url: textOf(url) })),
    board: chosen?.key ?? null,
  };
  const changed = !saved || JSON.stringify(sent) !== JSON.stringify(saved);
  const long = (sent.description?.length ?? 0) > 1000;
  const full = !!sent.name && !long;
  const save = useAct(async () => {
    const { profile } = await api<ProfilePage>(`${at}/profile`, { method: "PUT", body: sent });
    // As the server wrote it down, such as an address with its last slash.
    const { screenshots: _, ...now } = profile!;
    setWords(unlessTyped(words, now));
    await reload();
    tell("The profile is saved.");
  });

  return (
    <>
      <Where data={data} />
      <div className="listing">
        <form className="stack" onSubmit={(e) => (e.preventDefault(), live && full && changed && save.act())}>
          <Part sign="profile" title="What it is">
            <Pick
              label="Type"
              value={words.type}
              onChange={(type) => set({ type, categories: words.categories.filter((one) => Object.hasOwn(CATEGORIES[type], one)), play_modes: type === "game" ? words.play_modes : [] })}
              options={choices(TYPES).map(({ value, label }) => ({ value, label }))}
            />
            <Field label="Name" hint="60 characters at most." value={words.name} onChange={(name) => set({ name })} maxLength={60} autoComplete="off" required disabled={!live} />
            <Field label="One line about it" hint="140 characters at most, without a web address or an email address." value={words.headline ?? ""} onChange={(headline) => set({ headline })} maxLength={140} disabled={!live} />
            <Field label="More about it" hint="1,000 characters at most, without a link." rows={6} value={words.description ?? ""} onChange={(description) => set({ description })} disabled={!live} wrong={long ? `This has ${count(sent.description!.length)} characters. Make it 1,000 or fewer.` : undefined} />
            <Picks label="Categories" hint="Up to 3." options={choices<string>(CATEGORIES[words.type]) as { value: ProfileWords["categories"][number]; label: string; says: string }[]} value={words.categories} onChange={(categories) => set({ categories })} most={3} />
          </Part>
          <Part sign="browser" title="Where to find it">
            <Picks
              label="Runs on"
              options={choices(PLATFORMS)}
              value={words.platforms.map(({ platform }) => platform)}
              onChange={(on) => set({ platforms: on.map((platform) => words.platforms.find((one) => one.platform === platform) ?? { platform, url: null }) })}
            />
            {words.platforms
              .filter(({ platform }) => platform !== "web")
              .map((one) => (
                <Field key={one.platform} label={`Store link for ${PLATFORMS[one.platform]}`} hint="Optional. An https address." className="mono" inputMode="url" value={one.url ?? ""} onChange={(url) => set({ platforms: words.platforms.map((other) => (other === one ? { ...one, url } : other)) })} maxLength={300} autoComplete="off" spellCheck={false} disabled={!live} />
              ))}
            <Field label="Address of your site" hint="An https address with a domain name." className="mono" inputMode="url" placeholder="https://game.example" value={words.url ?? ""} onChange={(url) => set({ url })} maxLength={300} autoComplete="off" spellCheck={false} disabled={!live} />
          </Part>
          <Part sign="appSettings" title="Good to know">
            <Pick label="State" value={words.status ?? ""} onChange={(status) => set({ status: status || null })} options={orNot(STATUSES)} />
            {words.type === "game" && <Picks label="Players" options={choices(PLAY_MODES)} value={words.play_modes} onChange={(play_modes) => set({ play_modes })} />}
            <Pick label="Price" value={words.price ?? ""} onChange={(price) => set({ price: price || null })} options={orNot(PRICES)} />
            <details>
              <summary>Languages: {words.languages.length ? words.languages.map(languageName).join(", ") : "none chosen"}</summary>
              <Picks label="Languages" hideLabel options={BY_NAME} value={words.languages} onChange={(languages) => set({ languages })} />
            </details>
            <Pick label="Made for children" hint={childrenInWords()} value={asSaid(words.for_children)} onChange={(said) => set({ for_children: isSaid(said) })} options={FOR_CHILDREN.map((one) => ({ ...one, disabled: !live }))} />
            {boards.length > 0 ? (
              <Pick label="A board for the public page" value={chosen?.key ?? ""} onChange={(board) => set({ board: board || null })} options={[{ value: "", label: "No board" }, ...boards.map((one) => ({ value: one.key, label: one.title }))]} />
            ) : (
              <p className="hint">The profile can name one of your public boards. Turn on “Public” in the settings of a board first. A board that is not checked cannot stand there.</p>
            )}
            {chosen && !!keys.data && !key && (
              <p className="small">
                A public page shows the board only while the app has a public key. <Link to={`/app/${app.id}/keys`}>Make one</Link>.
              </p>
            )}
          </Part>
          {listing?.shown && changed && <p className="hint">What you change waits for our yes. Until then visitors see the profile as it was.</p>}
          {save.problem && <Wrong>{save.problem.message}{Array.isArray(save.problem.features) && ` On now: ${featureWords(save.problem.features)}.`}</Wrong>}
          <div>
            <Button type="submit" kind={saved && !changed ? undefined : "main"} {...save.button} disabled={!live || !full || !changed}>
              Save the profile
            </Button>
          </div>
        </form>
        <aside className="listing-side">
          <Stage sign="profile" title="In a list of apps" side={<span className="small quiet">Follows what you type</span>}>
            <div className="entry">
              <div>
                <h3 className="long">{sent.name || "Its name"}</h3>
                <p className="long">{sent.headline || "Your line about it."}</p>
                <p className="quiet small">{[TYPES[words.type], ...words.categories.map((one) => CATEGORY_WORDS[one])].join(", ")}</p>
              </div>
              {chosen && key && <EntryWire key={chosen.key} board={chosen} />}
            </div>
          </Stage>
          {data.open ? <Ready data={data} saved={!!saved && !changed} reload={reload} live={live} /> : <p className="quiet">{NOT_OPEN} The profile is private, and only your studio reads it.</p>}
        </aside>
        <div className="listing-rest">
          {children}
          {data.open && data.proof && <Proof listing={listing} proof={data.proof} reload={reload} live={live} />}
          {listing && <Remove reload={reload} />}
        </div>
      </div>
    </>
  );
}

/**
 * The first players of the chosen board, as the list of apps draws them: further right is better, and equal scores stand behind each other.
 * As `wireOf` in worker/directory.ts. Each egg is a player, with the name that a visitor reads. A hidden player is in neither.
 */
function EntryWire({ board }: { board: BoardLine }) {
  const { at } = useApp();
  const top = useData<Top>(`${at}/boards/${board.key}/top`);
  return (
    <Loaded from={top} height="4.5rem">
      {({ list }) => {
        const seen = list.filter((line) => !line.hidden).slice(0, 10);
        const scores = seen.map(({ score }) => score);
        return (
          <div className="entry-board">
            <p className="quiet long">{board.title}</p>
            <div className="entry-wire" aria-hidden="true">
              {spread(seen, board.order)
                .map(({ handle, score, at: x }, i) => {
                  const behind = scores.slice(0, i).filter((other) => other === score).length;
                  return <i key={handle} title={`${birdName(handle)}, ${formatScore(score, board.shown)}`} style={{ "--x": 3 + 94 * x + (x < 0.5 ? 2 : -2) * behind } as React.CSSProperties} />;
                })
                .reverse()}
            </div>
            <p className="entry-lead">
              {seen.length ? (
                <>
                  <span className="quiet">1st</span> <b className="long">{birdName(seen[0]!.handle)}</b> <span className="mono">{formatScore(scores[0]!, board.shown)}</span>
                </>
              ) : (
                <span className="quiet">No scores yet.</span>
              )}
            </p>
          </div>
        );
      }}
    </Loaded>
  );
}

/** The state in words, and what everybody sees now. */
function Where({ data: { open, listing } }: { data: ListingPage }) {
  const quiet = open && listing?.shown && !listing.address;
  return (
    <div className="stack tight">
      <div className="row listing-state">
        <Stands listing={listing} />
        {quiet && <State is="warn">not shown now</State>}
        {listing?.address && (
          <a href={listing.address} target="_blank" rel="noopener">
            See the public page
          </a>
        )}
      </div>
      {listing?.reason && <p>{listing.reason.says} Change the profile or your site, then ask again.</p>}
      {quiet && <p className="small">An app needs an event in the last 14 days to show on the public game list.</p>}
      {listing?.shown && listing.state !== "shown" && <p className="small">Visitors see the profile that we said yes to before, “<span className="long">{listing.shown.name}</span>”.</p>}
      {!!listing?.misses && (
        <p className="small">
          <State is="warn">The weekly check did not find your code {listing.misses} {listing.misses === 1 ? "time" : "times"} in a row.</State> After 3 the public page is taken down.
        </p>
      )}
    </div>
  );
}

function Proof({ listing, proof, reload, live }: { listing: Listing | null; proof: NonNullable<ListingPage["proof"]>; reload: () => Promise<void>; live: boolean }) {
  const { at } = useApp();
  const tell = useTell();
  const check = useAct(async () => {
    await api(`${at}/listing/prove`, { method: "POST", body: {} });
    await reload();
    tell("We found the code. The site is yours.");
  });
  return (
    <Part id="proof" sign="browser" title="Show that the site is yours" side={listing?.proved_at ? <State is="good">found {listing.how === "dns" ? "in the DNS record" : "in the file"}</State> : <State is="none">not shown yet</State>}>
      <p className="quiet">
        Do one of the two for <span className="mono long">{proof.host}</span>, and leave it there. We look again each week.
      </p>
      <div className="stack tight">
        <h3>A TXT record in your DNS</h3>
        <p className="small quiet">Name</p>
        <Code what="the name of the record" wrap>{proof.record}</Code>
        <p className="small quiet">Value</p>
        <Code what="the value of the record" wrap>{proof.value}</Code>
      </div>
      <div className="stack tight">
        <h3>Or a file on your site</h3>
        <p className="small quiet">Address of the file</p>
        <Code what="the address of the file" wrap>{proof.file}</Code>
        <p className="small quiet">What it holds</p>
        <Code what="what the file holds" wrap>{proof.value}</Code>
      </div>
      {check.problem && <Wrong>{check.problem.message}</Wrong>}
      <div>
        <Button icon="arrows-clockwise" {...check.button} disabled={!live} onClick={check.act}>
          Check the site
        </Button>
      </div>
    </Part>
  );
}

/** What is still missing before they can ask, each line with a tick, and then the question. */
function Ready({ data: { use, listing, missing }, saved, reload, live }: { data: ListingPage; saved: boolean; reload: () => Promise<void>; live: boolean }) {
  const { app, at } = useApp();
  const tell = useTell();
  const [mine, setMine] = useState(false);
  const confirmed = !!listing?.confirmed || mine;
  const ask = useAct(async () => {
    await api(`${at}/listing/ask`, { method: "POST", body: { may_use_pictures: confirmed } });
    await reload();
    tell("We have your question.");
  });
  if (listing?.state === "waiting" || listing?.state === "shown")
    return (
      <Part sign="directory" title="Our answer">
        <p className="quiet">{listing.state === "waiting" ? "The profile waits for our answer. You need to do nothing." : "We said yes. A change of the words or the pictures comes to us again."}</p>
      </Part>
    );
  const enough = use.events >= use.need_events && use.players >= use.need_players;
  const ready = !!listing?.proved_at && enough && !missing.length;
  const needs = [
    { met: saved, words: "The profile is saved" },
    ...(Object.keys(NEEDED) as (keyof typeof NEEDED)[]).map((field) => ({ met: !missing.includes(field), words: NEEDED[field] })),
    {
      met: !!listing?.proved_at,
      words: missing.includes("url") ? "Your site is shown to be yours, after you save its address" : <a href="#proof">Your site is shown to be yours</a>,
    },
    { met: use.events >= use.need_events, words: <Link to={`/app/${app.id}/events`}>{count(use.events)} of {count(use.need_events)} events in the last 30 days</Link> },
    { met: use.players >= use.need_players, words: <Link to={`/app/${app.id}/players`}>{count(use.players)} of {count(use.need_players)} players in the last 30 days</Link> },
  ];
  return (
    <Part sign="directory" title="Before you ask for a public page">
      <ul className="ticks">
        {needs.map(({ met, words }, i) => (
          <li key={i} data-is={met ? "done" : undefined}>
            <span className="tick" aria-hidden="true"><Drawn /></span>
            <span>
              {words}
              <span className="sr">{met ? ", done" : ", missing"}</span>
            </span>
          </li>
        ))}
      </ul>
      {ask.problem && <Wrong>{ask.problem.message}</Wrong>}
      {ready ? (
        <div className="stack tight">
          {!listing.confirmed && <Check label="I may use the pictures" about="The logo, the banner and the screenshots of this app are mine, or I have the right to show them. This holds for later ones too." checked={mine} onChange={setMine} disabled={!live} />}
          <div>
            <Button kind="main" {...ask.button} disabled={!live || !confirmed} onClick={ask.act}>
              Ask for a public page
            </Button>
          </div>
          {!saved && <p className="quiet small">We read the saved profile. Save your changes first.</p>}
        </div>
      ) : (
        <p className="quiet small">You can ask when all of this has a tick. We read each profile before it is public.</p>
      )}
    </Part>
  );
}

/** Also while the directory is closed, and for a suspended app: it only takes away. */
function Remove({ reload }: { reload: () => Promise<void> }) {
  const { at } = useApp();
  const tell = useTell();
  const [asked, setAsked] = useState(false);
  const remove = useAct(async () => {
    await api(`${at}/listing`, { method: "DELETE" });
    setAsked(false);
    tell("The public page is removed.");
    await reload();
  });
  return (
    <div>
      <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>
        Remove the public page
      </Button>
      {asked && (
        <Ask sign="delete" title="Remove the public page?" yes="Remove it" busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={() => (setAsked(false), remove.clear())}>
          <p>The app is gone from the public game list within 5 minutes. The profile stays and is private again. A new page needs our yes again.</p>
        </Ask>
      )}
    </div>
  );
}
