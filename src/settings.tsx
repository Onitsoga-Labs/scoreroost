import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { Rewards, SteamSync } from "../worker/contract";
import { GUEST_DAYS } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { AiChecks, ChecksSeen } from "./checks";
import { ExportButton } from "./copies";
import { ProfilePart } from "./profile";
import { VersionsPart, VersionsSeen } from "./game-versions";
import { SpendingLimits } from "./limits";
import { LogoField } from "./logo-field";
import { BannerField } from "./looks";
import { PlayerAccounts } from "./player-accounts";
import { NamesSeen } from "./blocked-names";
import { PlayerSettings } from "./player-settings";
import { PrivacyPart } from "./privacy";
import "./settings.css";
import { useApps } from "./shell";
import { SocialPart, SocialSeen, TITLE as SOCIAL } from "./social";
import { SteamPart, useTakeOff } from "./steam";
import { StudioPart } from "./studio";
import { atStudio } from "./studios";
import type { Thing } from "./signs";
import { TestPart } from "./test-app";
import { Ask, Button, Field, Icon, Id, Loaded, Num, Page, Part, Sign, Wrong, useTell, useWayTo, wrongNumber } from "./ui";

/** The long parts of this page, by their ids. */
const PARTS: [id: string, title: string, sign: Thing][] = [
  ["limits", "Spending limits", "limit"],
  ["players", "Players", "players"],
  ["social", SOCIAL, "invite"],
  ["accounts", "Player accounts", "signIn"],
  ["steam", "Steam", "steam"],
  ["checks", "AI checks", "check"],
  ["versions", "Game versions", "version"],
  ["privacy", "Privacy", "locked"],
];

/** The way to each part. It stays in view, and says which part the person is at. */
function Jump() {
  const [at, setAt] = useState<string>();
  useEffect(() => {
    const look = () => setAt(PARTS.findLast(([id]) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < innerHeight * 0.4)?.[0]);
    look();
    addEventListener("scroll", look, { passive: true });
    return () => removeEventListener("scroll", look);
  }, []);
  return (
    <nav className="row jump stays" aria-label="On this page">
      {PARTS.map(([id, title, sign]) => <a key={id} className="button plain" href={`#${id}`} aria-current={id === at ? "true" : undefined}><Sign of={sign} />{title}</a>)}
    </nav>
  );
}

export function Settings() {
  const { app, at, reload } = useApp();
  const apps = useApps();
  const { may, workspace } = app;
  const go = useNavigate();
  const tell = useTell();
  const [name, setName] = useState(app.name);
  const [asked, setAsked] = useState(false);
  const rename = useAct(async () => {
    await api(at, { method: "PATCH", body: { name: name.trim() } });
    reload();
    apps.reload();
    tell("The name is saved.");
  });
  const asksSteam = asked && !app.test_of;
  const steam = useTakeOff(useData<SteamSync>(asksSteam ? `${at}/steam` : null), asksSteam, ({ state }) => state !== "off", app.status === "restoring", "app");
  const remove = useAct(async () => {
    await api(at, { method: "DELETE", body: { name: app.name, ...steam.sent } });
    apps.reload();
    tell(steam.off ? "The app is closed. We're asking Steam to remove its scores, and then we delete the rest." : "The app is deleted.");
    go(atStudio(workspace.id), { replace: true });
  });
  const live = app.status === "live";
  useWayTo("limits"); // From the page of the app, when one is full.
  const limits = <SpendingLimits key={app.id} level="app" path={at} live={live} onSaved={reload} />;
  if (!may.clear)
    return (
      <Page title="Settings">
        <p className="quiet">An owner or an admin of {workspace.name} can change this app. You can see its limits, its blocked names, its AI checks, its game versions, and what players can do together.</p>
        <div className="settings">{limits}<NamesSeen /><ChecksSeen /><SocialSeen /><VersionsSeen /></div>
      </Page>
    );
  return (
    <Page title="Settings">
      {!live && (
        <div className="note warn">
          <Icon name="warning-circle" />
          <p>
            {app.status === "restoring" ? "We are loading a backup of this app, so its settings cannot change for now." : "We suspended this app, so its settings cannot change."} You can still export its data or delete it.
          </p>
        </div>
      )}
      {may.manage && (
        <Jump />
      )}
      <div className="settings">
        {may.manage && (
          <>
            <Part sign="app" title="This app">
              {!app.test_of && <LogoField key={app.id} of={app} what="app" at={`${at}/logo`} open={live} onSaved={() => Promise.all([reload(), apps.reload()])} />}
              {!app.test_of && <AppBanner key={app.banner} />}
              <form className="ask" onSubmit={(e) => (e.preventDefault(), name.trim() && rename.act())}>
                <Field label="Name" value={name} onChange={setName} maxLength={60} autoComplete="off" disabled={!live} wrong={rename.problem?.message} />
                <Button type="submit" {...rename.button} disabled={!live || !name.trim() || name.trim() === app.name}>Save the name</Button>
              </form>
              <p className="quiet small row">
                Id of the app <Id what="app id">{app.id}</Id>
              </p>
            </Part>
            {limits}
            <FromSetup />
            <TestPart />
            {!app.test_of && <ProfilePart />}
          </>
        )}
        {!may.manage && limits}
        {!may.manage && <NamesSeen />}
        {!may.manage && <ChecksSeen />}
        {!may.manage && <SocialSeen />}
        {!may.manage && <VersionsSeen />}
        {!may.manage && !app.test_of && app.logo && (
          <Part sign="logo" title="Logo">
            <LogoField key={app.id} of={app} what="app" at={`${at}/logo`} open={false} onSaved={() => Promise.all([reload(), apps.reload()])} />
          </Part>
        )}
        {!may.manage && !app.test_of && <SteamToEnd />}
        <Part sign="export" title="Take your data with you">
          <p className="quiet">One file with the boards, the players and their entries. Each line is JSON. It holds your player ids, so keep it safe.</p>
          <div>
            <ExportButton href={`${at}/export`}>Export the app</ExportButton>
          </div>
        </Part>
      </div>
      {may.own && (
        <div className="settings settings-end">
          <Part sign="delete" title="Delete the app">
            <p className="quiet">Every board, player, event and key goes. Servers that still use a key are refused.</p>
            <div>
              <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Delete the app</Button>
            </div>
          </Part>
        </div>
      )}
      {asked && (
        <Ask sign="delete" title={`Delete ${app.name}?`} typed={app.name} yes="Delete the app" disabled={!steam.ready} busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={() => (setAsked(false), steam.clear(), remove.clear())}>
          <p>You cannot undo it. If you may want the scores later, export the app first.</p>
          <p className="quiet small">Backups of the database and Cloudflare's history can hold older data for up to 30 days more. It can be longer if a new backup can't be made. A note with only the id stays for 60 days.</p>
          {steam.question}
          {remove.busy && <p className="quiet small">This can take a moment. Keep the page open.</p>}
        </Ask>
      )}
      {apps.problem && <Wrong>{apps.problem.message}</Wrong>}
    </Page>
  );
}

/** While the studio closes nothing can be turned on, but what goes to Steam can still be ended. */
function SteamToEnd() {
  const { at } = useApp();
  const steam = useData<SteamSync>(`${at}/steam`);
  return steam.data && steam.data.state !== "off" ? <SteamPart from={steam} /> : null;
}

/** What players can do, how long a quiet guest stays, and which other apps may send actions. All are part of the setup, so they are read from there. */
function FromSetup() {
  const { app, at } = useApp();
  const setup = useData<Rewards>(`${at}/setup`);
  const steam = useData<SteamSync>(`${at}/steam`);
  return (
    <Loaded from={setup} height="28rem">
      {(data) => (
        <>
          <PlayerSettings setup={data} reload={setup.reload} />
          <SocialPart setup={data} reload={setup.reload} />
          <PlayerAccounts setup={data} reload={setup.reload} />
          <SteamPart from={steam} goals={data.goals} />
          <AiChecks setup={data} reload={setup.reload} />
          <VersionsPart setup={data} reload={setup.reload} />
          <PrivacyPart setup={data} steam={steam} reload={setup.reload} />
          <Part sign="guest" title="Guests">
            <GuestDays now={data.guest_days} reload={setup.reload} live={app.status === "live"} />
          </Part>
          <StudioPart from={data.studio_from} reload={setup.reload} />
        </>
      )}
    </Loaded>
  );
}

function GuestDays({ now, reload, live }: { now: number; reload: () => Promise<void>; live: boolean }) {
  const { at } = useApp();
  const tell = useTell();
  const [days, setDays] = useState(String(now));
  const [asked, setAsked] = useState(false);
  useEffect(() => setDays(String(now)), [now]);
  const number = Number(days);
  const fits = !wrongNumber(days, GUEST_DAYS.least, GUEST_DAYS.most);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { guest_days: number, check: false } });
    setAsked(false);
    tell("The days for guests are saved.");
    await reload();
  });
  // Fewer days remove guests that are quiet already, so that asks first.
  const submit = () => fits && number !== now && (number < now ? setAsked(true) : save.act());
  return (
    <>
      <form className="ask" onSubmit={(e) => (e.preventDefault(), submit())}>
        <Num label="Days that a quiet guest stays" hint="A guest goes after this many days without an event or a new look. Fewer days remove quiet guests sooner." least={GUEST_DAYS.least} most={GUEST_DAYS.most} value={days} onChange={setDays} disabled={!live} />
        <Button type="submit" {...save.button} disabled={!live || !fits || number === now}>
          Save the days
        </Button>
        {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      </form>
      {asked && (
        <Ask sign="guest" title="Remove quiet guests sooner?" yes={`Save ${days} days`} busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          <p>Every guest who was quiet for more than {days} days goes at the next daily clean-up, with their results. You cannot undo that.</p>
        </Ask>
      )}
    </>
  );
}

/** The wide picture of the app itself, for a menu of several games. Closed until somebody asks for it. */
function AppBanner() {
  const { app, at, reload } = useApp();
  const tell = useTell();
  const [file, setFile] = useState<Blob>();
  const save = useAct(async (file: Blob) => {
    const made = await api<{ banner: string }>(`${at}/pictures/banner`, { method: "POST", body: file });
    await api(`${at}/banner`, { method: "PUT", body: made });
    await reload();
    tell("The banner is saved.");
  });
  const take = useAct(async () => {
    const was = app.banner;
    await api(`${at}/banner`, { method: "DELETE" });
    await reload();
    // We keep the file of an unused picture for some weeks, so the same one can come back. A closed app takes none.
    const back = () => api(`${at}/banner`, { method: "PUT", body: { banner: was!.replace("/picture/", "picture:") } }).then(reload).then(() => tell("The banner is as it was."), (problem) => tell(problem.message));
    tell("The banner is taken away.", was && app.status === "live" ? { label: "Undo", run: () => void back() } : undefined);
  });
  const problem = save.problem ?? take.problem;
  return (
    <details open={!!app.banner}>
      <summary>Banner</summary>
      <BannerField shown={app.banner} file={file} hint="A wide picture of your app, for a menu that shows several games." onChange={(chosen) => (setFile(chosen), save.clear(), !chosen && app.banner && !file && take.act())} />
      {file && <div><Button kind="main" {...save.button} onClick={() => save.act(file)}>Save the banner</Button></div>}
      {problem && <Wrong>{problem.message}</Wrong>}
    </details>
  );
}
