import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import type { PushPage, PushTested, Rewards } from "../worker/contract";
import { USUAL_PUSH } from "../worker/messages";
import { idForm } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { type Bar, Bars } from "./chart";
import { MOMENTS, isMoment } from "./message-draft";
import { Turn } from "./player-settings";
import { CheckFirst, Need } from "./privacy";
import { keyWrong } from "./push-keys";
import "./push.css";
import "./settings.css";
import { Ask, Button, Check, Empty, Field, Fold, Go, Icon, Loaded, Num, Page, Part, State, Views, Wrong, count, wrongNumber } from "./ui";
import { SaveRow } from "./unsaved";
import { APP_VIEWS } from "./views";

/*
 * Push: messages that ring while the game is closed. The texts and the news are on the page Messages.
 * Nothing here says who has a device or who said yes, and a test names a player only while the page is open.
 */

type Setting = NonNullable<NonNullable<Rewards["messages"]>["push"]>;
type Channel = PushPage["keys"][number]["channel"];
type Day = PushPage["days"][number];

const HERE: Record<Channel, string> = { apns: "iPhone, iPad and Mac", fcm: "Android, and apps with Firebase", web: "Browsers" };
const OWN: Record<string, string> = { direct: "Messages to one or a few players", news: "News", test: "Tests" };
const kindName = (kind: string) => (isMoment(kind) ? MOMENTS[kind].label : (OWN[kind] ?? kind));
const toKeys = (studio: string) => `/app/s/${encodeURIComponent(studio)}/settings/push`;
const why = ({ may, workspace }: ReturnType<typeof useApp>["app"], what: string) => (may.manage ? "This app takes no change now." : `An owner or an admin of ${workspace.name} can ${what}.`);

export function Push() {
  const { app, at } = useApp();
  // The settings are not read again by a clock: that would take away what somebody types in them.
  const setup = useData<Rewards>(`${at}/setup`);
  const page = useData<PushPage>(`${at}/push`, 30_000);
  const change = app.may.manage && app.status === "live";
  const base = `/app/${app.id}/push`;
  const reload = async () => void (await Promise.all([setup.reload(), page.reload()]));
  const from = { data: setup.data && page.data && { setup: setup.data, page: page.data }, problem: setup.problem ?? page.problem, reload };
  return (
    <Page title="Push" about="Your messages and news ring on a phone or in a browser, also while your game is closed.">
      <Loaded from={from} height="24rem">
        {({ setup, page }) => {
          const settings = () => <Settings setup={setup} change={change} reload={reload} />;
          return setup.messages?.push ? (
            <div className="stack wide">
              <div className="note">
                <Icon name="flask" />
                <p>Nobody has tried this with Apple, Google or a real browser yet. Ring your own devices before you offer it to players. <a href="/docs/push#test">How to test</a></p>
              </div>
              <Views
                label="Push"
                base={base}
                views={APP_VIEWS.push}
                show={{
                  "": () => (
                    <div className="stack wide">
                      <Left setup={setup} page={page} />
                      <Where page={page} />
                      <Rang days={page.days} />
                    </div>
                  ),
                  test: change && (() => <Try groups={groupsOf(setup)} />),
                  settings,
                }}
              />
            </div>
          ) : (
            <div className="stack wide">
              <Empty sign="push" title="Push is off">
                <p className="quiet">With push, a message reaches a player who isn't in your game, for example when it's their turn. <a href="/docs/push">How to build it</a></p>
                <p className="quiet">Steam has no push. A game there shows the inbox when it starts.</p>
                {!setup.messages && <p>Push is a part of messages, so turn those on first. <Link to={`/app/${app.id}/messages`}>Go to Messages</Link></p>}
                {!change && <p className="quiet">{why(app, "turn it on")}</p>}
              </Empty>
              {settings()}
              {page.days.length > 0 && <Rang days={page.days} />}
            </div>
          );
        }}
      </Loaded>
    </Page>
  );
}

/** What still stands between this app and its first push, each with the way there. */
export function leftToDo({ messages, templates }: Pick<Rewards, "messages" | "templates">, { keys }: PushPage, app: { id: string; workspace: { id: string } }): { says: string; to: string; go: string }[] {
  if (!messages?.push) return [];
  const studio = toKeys(app.workspace.id);
  return [
    ...(!keys.length ? [{ says: "Nothing can ring yet. Add a key from Apple or Firebase in the settings of the studio, or turn on browsers in the settings of this page.", to: studio, go: "Add a key" }] : []),
    ...keys.flatMap(({ channel, wrong }) => (wrong ? [{ says: keyWrong(channel, wrong), to: channel === "web" ? `/app/${app.id}/push/test` : studio, go: channel === "web" ? "Try it again" : "See the key" }] : [])),
    ...(messages.push.web && !messages.push.web_open ? [{ says: "A press on a push in a browser opens the first page of your website. Name another page if your game is not there.", to: `/app/${app.id}/push/settings`, go: "Name the page" }] : []),
    ...(!templates.some(({ off, to }) => !off && to?.includes("push")) ? [{ says: "No text rings by itself yet. Open one under Messages, and choose where it goes.", to: `/app/${app.id}/messages/+texts`, go: "See the texts" }] : []),
  ];
}

function Left({ setup, page }: { setup: Rewards; page: PushPage }) {
  const { app } = useApp();
  const left = leftToDo(setup, page, app);
  if (!left.length) return null;
  return (
    <Part sign="warning" title="What's left to do">
      <ul className="holds">
        {left.map(({ says, to, go }) => (
          <li key={says}>
            <div className="stack tight"><p className="long">{says}</p></div>
            {app.may.manage && <Go to={to}>{go}</Go>}
          </li>
        ))}
      </ul>
    </Part>
  );
}

/* ---- Where it rings. ---- */

function Where({ page: { keys } }: { page: PushPage }) {
  const { app } = useApp();
  return (
    <Part sign="key" title="Where it can ring" side={app.may.clear && <Link to={toKeys(app.workspace.id)}>Keys of the studio</Link>}>
      <ul className="holds">
        {(["apns", "fcm", "web"] as const).map((channel) => {
          const mine = keys.filter((key) => key.channel === channel);
          const names = mine.flatMap(({ names }) => names);
          return (
            <li key={channel}>
              <div className="stack tight">
                <span>{HERE[channel]}</span>
                {names.length > 0 && <span className="quiet small mono long">{names.join(", ")}</span>}
              </div>
              {!mine.length ? <State is="none">{channel === "web" ? "off" : "no key"}</State> : mine.some(({ wrong }) => wrong) ? <State is="warn">key refused</State> : <State is="good">ready</State>}
            </li>
          );
        })}
      </ul>
    </Part>
  );
}

/* ---- A test. ---- */

/** What Apple, Google or the browser's maker said, and what to do about it. */
export const SAID: Record<string, string> = {
  sent: "It was accepted. Look at the device: only that shows if it rang.",
  no_key: "The studio has no key for the app on this device any more.",
  silent: "No answer came. Try again in a minute.",
  unsent: "We didn't get to this device. Try again.",
  internal: "Something went wrong in your copy, so nothing was sent. Try again.",
  refused: "Google refuses your key.",
  BadDeviceToken: "Apple doesn't know this device. Your game has to send `sandbox: true` for a build from Xcode, and leave it out for one from TestFlight or the App Store. The device is removed.",
  DeviceTokenNotForTopic: "The device belongs to an app with another bundle ID than your game sent. The device is removed.",
  InvalidProviderToken: "Apple refuses your key.",
  ExpiredProviderToken: "Apple refuses your key.",
  TooManyProviderTokenUpdates: "Apple saw too many sign-ins with your key. Try again in 20 minutes.",
  UNREGISTERED: "The app is gone from this device, or its address is old. The device is removed. Open the game there again.",
  SENDER_ID_MISMATCH: "The device belongs to another Firebase project than your key. The device is removed.",
  THIRD_PARTY_AUTH_ERROR: "Firebase has no key from Apple that works. Add one in the Firebase console, under Cloud Messaging.",
};
const GONE = new Set([404, 410]);
export const saidIn = ({ channel, status, reason }: PushTested["results"][number]) =>
  (channel === "web" && reason === "no_key" ? "Push in browsers is off." : SAID[reason]) ?? (GONE.has(status) && channel !== "fcm" || (channel === "web" && status === 403) ? "This address is over. The device is removed. Open the game there again." : `It was refused with ${reason}.`);

const PLAYER = idForm(128);

const GROUP = /^[A-Za-z0-9_-]{1,32}$/;
/** The groups of the texts that ring, the first text first. */
export const groupsOf = ({ templates }: Pick<Rewards, "templates">) => [...new Set(templates.flatMap(({ group, to, off }) => (group && !off && to?.includes("push") ? [group] : [])))];

function Try({ groups }: { groups: string[] }) {
  const { at } = useApp();
  const [player, setPlayer] = useState("");
  const [group, setGroup] = useState(groups[0] ?? "");
  const [asked, setAsked] = useState(false);
  const [said, setSaid] = useState<PushTested["results"]>();
  const id = player.trim();
  const wrong = id && !PLAYER.test(id) ? "This is not a player id." : undefined;
  const channel = group.trim();
  const wrongGroup = channel && !GROUP.test(channel) ? "Use 1 to 32 letters, numbers, _ or -." : undefined;
  const ring = useAct(async () => {
    const { results } = await api<PushTested>(`${at}/push/test`, { method: "POST", body: { player: id, ...(channel && { group: channel }) } });
    setAsked(false);
    setSaid(results);
    return results;
  }, (results) => (results.some(({ reason }) => reason === "sent") ? "The test is sent. Look at your device." : "The test didn't ring. See why below."));
  return (
    <Part sign="testApp" title="Ring your own device" alone>
      <p className="quiet">Say yes to push in your game first. Then this rings on every device that you have there, with a text of ours. An app can send 20 tests an hour.</p>
      <form className="stack" onSubmit={(e: FormEvent) => (e.preventDefault(), id && !wrong && !wrongGroup && setAsked(true))}>
        <Field label="Your player id" hint="Your own id for the player. Never an email address." className="mono" autoComplete="off" autoCapitalize="none" spellCheck={false} value={player} onChange={(to) => (setPlayer(to), setSaid(undefined))} wrong={wrong} />
        <Field label="Group (optional)" hint={<>On Android, this is the ID of the notification channel in your game. Without it the test uses the default channel, so it can arrive silently. {groups.length > 1 && `Your texts use ${groups.join(", ")}. `}<a href="/docs/push#android">How Android decides</a></>} className="mono" autoComplete="off" autoCapitalize="none" spellCheck={false} value={group} onChange={(to) => (setGroup(to), setSaid(undefined))} wrong={wrongGroup} />
        <div><Button type="submit" disabled={!id || !!wrong || !!wrongGroup}>Send a test</Button></div>
      </form>
      <div aria-live="polite">
        {said && !said.length && <p>Nothing rang. This player said no to push, or was never asked, or has no device here.</p>}
        {said && said.length > 0 && (
          <ul className="holds">
            {said.map((one) => (
              <li key={one.id}>
                <div className="stack tight">
                  <span>{HERE[one.channel]}</span>
                  <p className="quiet small long">{saidIn(one).replaceAll("`", "")}</p>
                </div>
                {one.reason === "sent" ? <State is="good">accepted</State> : <State is="warn">not sent</State>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {asked && (
        <Ask sign="push" title="Ring this player's devices now?" yes="Send the test" calm busy={ring.busy} problem={ring.problem} onYes={ring.act} onNo={() => (setAsked(false), ring.clear())}>
          <p>It rings at once on every device of <span className="mono long">{id}</span>, also in quiet hours. Test with your own player only.</p>
        </Ask>
      )}
    </Part>
  );
}

/* ---- What rang. ---- */

const DAYS = 30;
type Sum = Pick<Day, "sent" | "opened" | "failed" | "dropped">;
const NONE: Sum = { sent: 0, opened: 0, failed: 0, dropped: 0 };
const plus = (a: Sum, b: Sum): Sum => ({ sent: a.sent + b.sent, opened: a.opened + b.opened, failed: a.failed + b.failed, dropped: a.dropped + b.dropped });

/** One line for each kind, the one with the most devices first. */
export function byKind(days: Day[]) {
  const all = new Map<string, Sum>();
  for (const { kind, ...one } of days) all.set(kind, plus(all.get(kind) ?? NONE, one));
  return [...all].map(([kind, sum]) => ({ kind, ...sum })).sort((a, b) => b.sent - a.sent || a.kind.localeCompare(b.kind));
}
/** A bar for each of the last days, also for one on which nothing rang. */
export function byDay(days: Day[], now: number): Bar[] {
  return Array.from({ length: DAYS }, (_, i) => {
    const day = new Date(now - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    const { sent, failed } = days.filter((one) => one.day === day).reduce(plus, NONE);
    return { name: day, value: sent + failed, part: sent, cells: [count(sent), count(failed)], about: <><span>{count(sent)} sent</span><span>{count(failed)} failed</span></> };
  });
}

function Rang({ days }: { days: Day[] }) {
  const kinds = byKind(days);
  return (
    <Part sign="stats" title="What rang in the last 30 days">
      {kinds.length ? (
        <>
          <Bars what="Devices that a push was sent to, by day, in UTC" names={["Day", "Sent", "Failed"]} parts={["Sent", "Failed"]} bars={byDay(days, Date.now())} />
          <table className="table rang">
            <caption className="sr">What rang, by what sent it</caption>
            <thead>
              <tr>
                <th scope="col">What</th>
                <th scope="col" className="n">Sent</th>
                <th scope="col" className="n">Opened</th>
                <th scope="col" className="n">Failed</th>
                <th scope="col" className="n">Held back</th>
              </tr>
            </thead>
            <tbody>
              {kinds.map(({ kind, sent, opened, failed, dropped }) => (
                <tr key={kind}>
                  <td data-name="What">{kindName(kind)}</td>
                  <td data-name="Sent" className="n">{count(sent)}</td>
                  <td data-name="Opened" className="n">{count(opened)}</td>
                  <td data-name="Failed" className="n">{count(failed)}</td>
                  <td data-name="Held back" className="n">{count(dropped)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Fold title="What these numbers mean">
            <p className="small"><b>Sent:</b> devices for which Apple, Google or the browser's maker took it. A phone with push turned off in its settings counts too, and so does a player who saw the message in the open game. There it doesn't ring.</p>
            <p className="small"><b>Opened:</b> what your game reported. It may do that only for players who said yes to being counted.</p>
            <p className="small"><b>Failed:</b> devices that were refused or gave no answer, or whose key is missing or refused. Often the game sent the wrong <span className="mono">sandbox</span>, or the device belongs to another bundle ID or Firebase project. A test says why for one device. A device that no longer has the game is removed and not counted.</p>
            <p className="small"><b>Held back:</b> messages that didn't go out, because the player had enough that day, said no, or it was too late.</p>
          </Fold>
        </>
      ) : (
        <Empty title="Nothing rang yet">
          <p className="quiet">Counts show here once a push goes out. They never say who got one.</p>
        </Empty>
      )}
    </Part>
  );
}

/* ---- On, off and how often. ---- */

function Settings({ setup, change, reload }: { setup: Rewards; change: boolean; reload: () => Promise<void> }) {
  const { app, at } = useApp();
  const { messages } = setup;
  const now = messages?.push ?? null;
  const [asked, setAsked] = useState(false);
  const save = useAct(async (push: Partial<Setting> | null) => {
    // The days of the inbox go along, or they would be the usual ones again. The page's copy can be old, so what the person didn't change is read again.
    const { messages } = await api<Rewards>(`${at}/setup`);
    await api(`${at}/setup`, { method: "POST", body: { messages: { inbox_days: messages!.inbox_days, push: push && { ...messages!.push, ...push } }, check: false } });
    await reload();
    setAsked(false);
  }, (_, push) => (push ? (now ? "The settings for push are saved." : "Push is on. Nothing rings before a player says yes.") : "Push is off, and every device is forgotten."));
  return (
    <Part sign="appSettings" title="Settings" alone>
      {app.for_children && <p className="quiet">This app is made for children, so push stays off. <Link to={`/app/${app.id}/settings/privacy#children`}>Change the answer</Link></p>}
      <div className="turns">
        <Turn id="on" name="Push" needs="push" on={!!now} disabled={!change || !messages || save.busy} onChange={(on) => (on ? void save.act({}) : setAsked(true))} about="Messages can ring on the devices of players who said yes. Nobody else hears anything.">
          {!app.for_children && <Need of="news_push" />}
          {!app.for_children && <CheckFirst of="push" />}
          {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
          {now && (change ? <How key={JSON.stringify(now)} now={now} save={save} /> : <Facts now={now} />)}
        </Turn>
      </div>
      {asked && (
        <Ask sign="stop" title="Turn off push?" yes="Turn it off" busy={save.busy} problem={save.problem} onYes={() => save.act(null)} onNo={() => (setAsked(false), save.clear())}>
          <p>Nothing rings any more, and every player's devices are deleted. If you turn it on again, each game has to send them again. You can't undo this.</p>
          <p>Messages and news still reach the inbox. The keys stay in the studio.</p>
        </Ask>
      )}
    </Part>
  );
}

/** For who may only read. */
const Facts = ({ now }: { now: Setting }) => (
  <dl className="facts small-facts">
    <div><dt>Quiet hours</dt><dd>{now.quiet ? `${now.quiet.from} to ${now.quiet.to}` : "none"}</dd></div>
    <div><dt>For one player a day</dt><dd>{now.a_day}</dd></div>
    <div><dt>When somebody waits</dt><dd>{now.awaited_a_day}</dd></div>
    <div><dt>News of the app a day</dt><dd>{now.news_a_day}</dd></div>
    <div><dt>Browsers</dt><dd>{now.web ? "ring" : "don't ring"}</dd></div>
  </dl>
);

const wrongPage = (typed: string) => (!typed || (URL.canParse(typed) && new URL(typed).protocol === "https:") ? undefined : "Write the whole address, such as https://game.example/.");

function How({ now, save }: { now: Setting; save: { act: (push: Partial<Setting>) => unknown; button: { busy: boolean; failed: boolean }; clear: () => void } }) {
  const [quiet, setQuiet] = useState(!!now.quiet);
  const [hours, setHours] = useState(now.quiet ?? USUAL_PUSH.quiet);
  const [often, setOften] = useState({ a_day: String(now.a_day), awaited_a_day: String(now.awaited_a_day), news_a_day: String(now.news_a_day) });
  const [web, setWeb] = useState(now.web);
  const [open, setOpen] = useState(now.web_open ?? "");
  const wrong = {
    hours: quiet && (!hours.from || !hours.to ? "Choose both times." : hours.from === hours.to ? "Choose two different times." : undefined),
    page: wrongPage(open.trim()),
  };
  const fits = !wrong.hours && !wrong.page && ([["a_day", 10], ["awaited_a_day", 50], ["news_a_day", 3]] as const).every(([name, most]) => often[name].trim() && !wrongNumber(often[name], 1, most));
  const next: Setting = { quiet: quiet ? hours : null, a_day: Number(often.a_day), awaited_a_day: Number(often.awaited_a_day), news_a_day: Number(often.news_a_day), web, web_open: open.trim() || null };
  const changed = (Object.keys(next) as (keyof Setting)[]).filter((name) => JSON.stringify(next[name]) !== JSON.stringify(now[name]));
  const same = !changed.length;
  const undo = () => (setQuiet(!!now.quiet), setHours(now.quiet ?? USUAL_PUSH.quiet), setOften({ a_day: String(now.a_day), awaited_a_day: String(now.awaited_a_day), news_a_day: String(now.news_a_day) }), setWeb(now.web), setOpen(now.web_open ?? ""), save.clear());
  const number = (name: keyof typeof often) => ({ value: often[name], onChange: (to: string) => (setOften((old) => ({ ...old, [name]: to })), save.clear()) });
  return (
    <form className="stack wide" onSubmit={(e) => (e.preventDefault(), fits && !same && void save.act(Object.fromEntries(changed.map((name) => [name, next[name]]))))}>
      <fieldset className="field">
        <legend>Quiet hours</legend>
        <Check label="Nothing rings at night" about="By the clock of each player. What came meanwhile rings when they end, if it still matters then." checked={quiet} onChange={(to) => (setQuiet(to), save.clear())} />
      </fieldset>
      {quiet && (
        <div className="quiet-hours">
          <Field label="From" type="time" value={hours.from} onChange={(from) => (setHours((old) => ({ ...old, from })), save.clear())} />
          <Field label="To" type="time" value={hours.to} onChange={(to) => (setHours((old) => ({ ...old, to })), save.clear())} wrong={wrong.hours || undefined} />
        </div>
      )}
      <Num label="Push messages for one player in a day" hint="From 1 to 10. A player who hears too much turns it all off." least={1} most={10} {...number("a_day")} />
      <Num label="The same, when somebody waits for them" hint="From 1 to 50, for example for a turn or an invite. These ring at once and count apart." least={1} most={50} {...number("awaited_a_day")} />
      <Num label="News with push in a day" hint="From 1 to 3, for the whole app." least={1} most={3} {...number("news_a_day")} />
      <fieldset className="field">
        <legend>Browsers</legend>
        <Check label="Ring in browsers too" about="For web games. Your copy makes the key by itself. On an iPhone or iPad, players have to put the game on their home screen first. If you turn it off, browsers stop ringing, and their addresses are deleted 90 days after they were last seen." checked={web} onChange={(to) => (setWeb(to), save.clear())} />
      </fieldset>
      {web && <Field label="Page that a press opens" hint="Optional. Without one, it's the first page of the website that asked." className="mono" inputMode="url" autoComplete="off" spellCheck={false} value={open} onChange={(to) => (setOpen(to), save.clear())} wrong={wrong.page} />}
      <SaveRow dirty={!same} {...save.button} disabled={!fits} onUndo={undo}>Save the settings</SaveRow>
    </form>
  );
}
