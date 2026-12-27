import { useState } from "react";
import { Link } from "react-router";
import type { OpsDirectory, OpsListing, WholeProfile } from "../../worker/contract";
import { CATEGORY_WORDS, PLATFORMS, PLAY_MODES, PRICES, REFUSALS, REPORTS, SHOTS, STATUSES, TYPES, languageName } from "../../worker/listing-words";
import { api, useAct, useData } from "../api";
import { Ask, Button, Loaded, Logo, Page, Part, Pick, State, When, Wrong, count, useTell } from "../ui";
import { Risk } from "./kit";

/* The directory: which profiles wait for a yes, which are public, and the switch for all of it. */

type Why = keyof typeof REFUSALS;
const WHY: Record<Why, string> = { site: "The site", words: "The words", pictures: "A picture", unsafe: "Unsafe", name: "Somebody else's name", early: "Too early" };

export function Directory() {
  const found = useData<OpsDirectory>("/api/ops/directory", 60_000);
  return (
    <Page title="Directory">
      <Loaded from={found} height="30rem">
        {({ on, queue, shown }) => {
          const whole = <Whole on={on} reload={found.reload} />;
          return (
            <>
              {!queue.length && whole}
              <Part sign="clock" title="Waiting for your answer">
                {queue.length ? (
                  <ul className="holds">
                    {queue.map((one) => (
                      <Entry key={one.app} one={one}>
                        <Decide one={one} reload={found.reload} />
                      </Entry>
                    ))}
                  </ul>
                ) : (
                  <p className="quiet">Nothing waits for you.</p>
                )}
              </Part>
              <Part sign="done" title="Said yes to">
                {shown.length ? (
                  <ul className="holds">
                    {shown.map((one) => (
                      <Entry key={one.app} one={one} old>
                        <Down one={one} reload={found.reload} />
                      </Entry>
                    ))}
                  </ul>
                ) : (
                  <p className="quiet">No app has your yes.</p>
                )}
              </Part>
              {!!queue.length && whole}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** Opening it makes pages public, so both directions ask first. */
function Whole({ on, reload }: { on: boolean; reload: () => Promise<void> }) {
  const tell = useTell();
  const [asked, setAsked] = useState(false);
  const change = async (directory: "on" | "off") => {
    await api("/api/ops/settings", { method: "PATCH", body: { directory } });
    tell(directory === "on" ? "The directory is public." : "The directory is closed.");
    await reload();
  };
  const open = useAct(async () => {
    await change("on");
    setAsked(false);
  });
  return (
    <Part sign="directory" title="The whole directory" side={on ? <State is="good">public</State> : <State is="none">closed</State>}>
      <p className="quiet">
        {on ? (
          <>
            Anybody can see <a href="/apps" target="_blank" rel="noopener">/apps</a> and every app that you said yes to.
          </>
        ) : (
          "While it is closed, /apps is not found, and no developer can ask for a public page."
        )}
      </p>
      <div>
        {on ? (
          <Risk label="Close the directory" sign="stop" title="Close the directory?" yes="Close it" run={() => change("off")}>
            <p>Within 5 minutes, every page under /apps answers “not found”. The listings stay, and show again when you open it.</p>
          </Risk>
        ) : (
          <Button kind="main" onClick={() => setAsked(true)}>Open the directory</Button>
        )}
      </div>
      {asked && (
        <Ask sign="directory" title="Open the directory?" calm yes="Make it public" busy={open.busy} problem={open.problem} onYes={open.act} onNo={() => (setAsked(false), open.clear())}>
          <p>It becomes public. Anybody can see /apps and every app that you said yes to, and developers can ask for a page.</p>
        </Ask>
      )}
    </Part>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** One version of a profile, with everything that a yes makes public. `was`: the public one beside it, so that each change says so. */
function Version({ app, title, of, was }: { app: string; title?: string; of: WholeProfile; was?: WholeProfile | null }) {
  const list = (words: Record<string, string>, keys: readonly string[]) => keys.map((key) => words[key] ?? key).join(", ");
  const link = (url: string) => <a className="mono long" href={url} target="_blank" rel="noopener noreferrer nofollow">{url}</a>; // A stranger's address: the site does not learn where we came from.
  const lines: [what: string, field: keyof WholeProfile, says: React.ReactNode][] = [
    ["Name", "name", of.name],
    ["Type", "type", TYPES[of.type]],
    ["One line", "headline", of.headline],
    ["Text", "description", of.description && <span className="kept">{of.description}</span>],
    ["Site", "url", of.url && link(of.url)],
    ["Categories", "categories", list(CATEGORY_WORDS, of.categories)],
    ["Runs on", "platforms", of.platforms.length > 0 && <ul>{of.platforms.map(({ platform, url }) => <li key={platform}>{PLATFORMS[platform]} {url && link(url)}</li>)}</ul>],
    ["State", "status", of.status && STATUSES[of.status]],
    ["Players", "play_modes", list(PLAY_MODES, of.play_modes)],
    ["Price", "price", of.price && PRICES[of.price]],
    ["Languages", "languages", of.languages.map(languageName).join(", ")],
    ["For children", "for_children", of.for_children && "Yes"],
    ["Board", "board", of.board],
    ["Logo", "logo", of.logo && <Logo of={{ id: app, name: of.name, logo: of.logo.startsWith("own:") ? of.logo : `/picture/${of.logo}` }} size={40} />],
    ["Banner", "banner", of.banner && <img className="desk-banner" src={`/picture/${of.banner}`} alt="The banner" width="1200" height="400" loading="lazy" />],
    [
      "Screenshots",
      "screenshots",
      of.screenshots.length > 0 && (
        <ol className="desk-shots">
          {of.screenshots.map(({ id, shape, alt }) => (
            <li key={id}>
              {/* From the desk's own route, because one that waits has no public address. */}
              <a href={`/api/ops/pictures/${id}`} target="_blank" rel="noopener"><img src={`/api/ops/pictures/${id}`} alt={alt} {...SHOTS[shape]} loading="lazy" /></a>
              <span className="small long">{alt}</span>
              {was && !was.screenshots.some((one) => one.id === id) && <State is="warn">new</State>}
            </li>
          ))}
        </ol>
      ),
    ],
  ];
  return (
    <section className="stack tight">
      {title && <h4>{title}</h4>}
      <dl className="version">
        {lines
          .filter(([, field, says]) => says || (was && !same(of[field], was[field])))
          .map(([what, field, says]) => (
            <div key={field}>
              <dt>
                {what}
                {was && !same(of[field], was[field]) && <State is="warn">changed</State>}
              </dt>
              <dd className="long">{says || <span className="quiet">nothing</span>}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

/** `old`: an app that is public already, with what visitors see. In the queue, what waits stands beside that. */
function Entry({ one, old, children }: { one: OpsListing; old?: boolean; children: React.ReactNode }) {
  const reports = Object.entries(one.reports).filter(([, times]) => times > 0);
  return (
    <li>
      <div className="stack">
        <h3 className="long">{((old && one.shown) || one.now).name}</h3>
        <p className="quiet small">
          App <Link to={`/ops/apps/${encodeURIComponent(one.app)}`}>{one.name}</Link>.{" "}
          {one.proved === null ? (
            "The site is not shown to be theirs."
          ) : (
            <>
              The site was shown to be theirs by {one.how === "dns" ? "a DNS record" : "a file"}, <When time={one.proved} />.
            </>
          )}
          {one.misses > 0 && ` The weekly check missed it ${one.misses} times in a row.`}
        </p>
        {old && one.state !== "shown" && <State is="wait">{one.state === "waiting" ? "a change waits above" : "a change is not asked yet"}</State>}
        {reports.length > 0 && <State is="warn">Reported: {reports.map(([reason, times]) => `${REPORTS[reason as keyof typeof REPORTS] ?? reason} (${count(times)})`).join(", ")}</State>}
        {old ? (
          <details>
            <summary>What visitors see</summary>
            <Version app={one.app} of={one.shown!} />
          </details>
        ) : (
          <div className="versions">
            {one.shown && <Version app={one.app} title="Public now" of={one.shown} />}
            <Version app={one.app} title={one.shown ? "Waits for your yes" : undefined} of={one.now} was={one.shown} />
          </div>
        )}
      </div>
      <div className="row">{children}</div>
    </li>
  );
}

function Decide({ one, reload }: { one: OpsListing; reload: () => Promise<void> }) {
  const tell = useTell();
  const [asked, setAsked] = useState(false);
  const [reason, setReason] = useState<Why>("site");
  const send = async (say: "yes" | "no", body: object) => {
    // A refusal here means that the listing moved on, so it is read again either way.
    try {
      await api(`/api/ops/directory/${encodeURIComponent(one.app)}/${say}`, { method: "POST", body });
      tell(say === "yes" ? `${one.now.name} is in the directory.` : `You said no to ${one.now.name}.`);
      setAsked(false);
    } finally {
      await reload();
    }
  };
  const yes = useAct(() => send("yes", { changed: one.changed }));
  const no = useAct(() => send("no", { changed: one.changed, reason }));
  return (
    <>
      <Button icon="check" {...yes.button} aria-label={`Yes to ${one.now.name}`} onClick={yes.act}>
        Yes
      </Button>
      <Button icon="x" aria-label={`No to ${one.now.name}`} onClick={() => setAsked(true)}>
        No
      </Button>
      {yes.problem && <Wrong>{yes.problem.message}</Wrong>}
      {asked && (
        <Ask title={`Say no to ${one.now.name}?`} calm yes="Say no" busy={no.busy} problem={no.problem} onYes={no.act} onNo={() => (setAsked(false), no.clear())}>
          <Pick label="The developer reads this" value={reason} onChange={setReason} options={(Object.keys(REFUSALS) as Why[]).map((value) => ({ value, label: WHY[value], about: REFUSALS[value] }))} />
        </Ask>
      )}
    </>
  );
}

function Down({ one, reload }: { one: OpsListing; reload: () => Promise<void> }) {
  const tell = useTell();
  return (
    <Risk
      label="Take down"
      sign="stop"
      title={`Take down ${one.shown?.name ?? one.now.name}?`}
      yes="Take it down"
      run={async () => {
        await api(`/api/ops/directory/${encodeURIComponent(one.app)}/down`, { method: "POST", body: {} });
        tell("It is out of the directory.");
        await reload();
      }}
    >
      <p>It is gone from the directory within 5 minutes. The developer can ask again, and it shows only after your yes.</p>
    </Risk>
  );
}
