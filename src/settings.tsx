import { type ReactNode, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { Rewards, SteamSync } from "../worker/contract";
import { GUEST_DAYS } from "../worker/numbers";
import { useApp } from "./app";
import { api, useAct, useData } from "./api";
import { NamesSeen } from "./blocked-names";
import { AiChecks, ChecksSeen } from "./checks";
import { ExportButton } from "./copies";
import { Features } from "./features";
import { VersionsPart, VersionsSeen } from "./game-versions";
import { SpendingLimits } from "./limits";
import { LogoField } from "./logo-field";
import { BannerField } from "./looks";
import { PlayerAccounts } from "./player-accounts";
import { PlayerNames, PlayerSettings } from "./player-settings";
import { PrivacyPart } from "./privacy";
import { Profile } from "./profile";
import "./settings.css";
import { useApps, useMe } from "./shell";
import { SocialPart, SocialSeen } from "./social";
import { SteamPart, useTakeOff } from "./steam";
import { StudioPart } from "./studio";
import { atStudio } from "./studios";
import { tell, tellProblem } from "./tell";
import { TestPart } from "./test-app";
import { Ask, Button, Field, Fold, Icon, Id, Loaded, Num, Page, Part, Views, Wrong, useWayTo, wrongNumber } from "./ui";
import { SaveRow, useUnsaved } from "./unsaved";
import { APP_VIEWS } from "./views";

/** The views that show the setup, by the end of their address. It is read once for all of them, and not for the others. */
const OF_SETUP = ["features", "names", "players", "social", "accounts", "steam", "checks", "versions", "privacy"];

export function Settings() {
  const { app, at, reload } = useApp();
  const { ops } = useMe();
  const { may } = app;
  const live = app.status === "live";
  const base = `/app/${app.id}/settings`;
  const open = useLocation().pathname.slice(base.length + 1).replace(/\/$/, "");
  const setup = useData<Rewards>(may.manage && OF_SETUP.includes(open) ? `${at}/setup` : null);
  const of = (draw: (setup: Rewards, reload: () => Promise<void>) => ReactNode) => () => <Loaded from={setup} height="28rem">{(data) => draw(data, setup.reload)}</Loaded>;
  useWayTo("studio", "invites", "recent", "invite-links", "groups", "cards"); // From "All features". Their parts draw with the setup.
  return (
    <Page title="Settings">
      {may.clear && !live && (
        <div className="note warn">
          <Icon name="warning-circle" />
          <p>
            {app.status === "restoring" ? "A backup of this app is being loaded, so its settings can't change for now." : "This app is suspended, so its settings can't change."} You can still export its data or delete it.
            {ops && app.status === "suspended" && <> <Link to={`/ops/apps/${app.id}`}>Resume it on the desk</Link></>}
          </p>
        </div>
      )}
      <Views
        key={app.id}
        label="Settings"
        base={base}
        views={APP_VIEWS.settings}
        side
        show={{
          "": () => (may.manage ? <><AppItself /><TestPart /></> : <AppSeen />),
          features: may.manage && of((data) => <Features setup={data} />),
          profile: may.manage && !app.test_of && (() => <Profile />),
          names: may.manage
            ? of((data, again) => (
                <>
                  <PlayerNames names={data.names} checked={data.checks.names} reload={again} live={live} />
                  <Part sign="guest" title="Guests">
                    <p className="quiet">A guest is a player who hasn't signed in to your game.</p>
                    <GuestDays now={data.guest_days} reload={again} live={live} />
                  </Part>
                </>
              ))
            : () => <NamesSeen />,
          players: may.manage && of((data, again) => <><PlayerSettings setup={data} reload={again} /><div id="studio"><StudioPart from={data.studio_from} reload={again} /></div></>),
          social: may.manage ? of((data, again) => <SocialPart setup={data} reload={again} />) : () => <SocialSeen />,
          accounts: may.manage && of((data, again) => <PlayerAccounts setup={data} reload={again} />),
          steam: may.manage ? of((data) => <SteamOf goals={data.goals} />) : may.clear && !app.test_of && (() => <SteamOf />),
          checks: may.manage ? of((data, again) => <AiChecks setup={data} reload={again} />) : () => <ChecksSeen />,
          versions: may.manage ? of((data, again) => <VersionsPart setup={data} reload={again} />) : () => <VersionsSeen />,
          privacy: may.manage && of((data, again) => <PrivacyPart setup={data} reload={again} />),
          limits: () => <SpendingLimits level="app" path={at} live={live} onSaved={reload} />,
          data: may.clear && (() => <><Export />{may.own && <Delete />}</>),
        }}
      />
    </Page>
  );
}

/** The name first, because it is what most people come for. */
function AppItself() {
  const { app, at, reload } = useApp();
  const apps = useApps();
  const live = app.status === "live";
  const [name, setName] = useState(app.name);
  const rename = useAct(async () => {
    await api(at, { method: "PATCH", body: { name: name.trim() } });
    setName(name.trim());
    reload();
    apps.reload();
  }, () => `The app is called ${name.trim()} now.`);
  const type = (to: string) => (setName(to), rename.clear());
  const dirty = name.trim() !== app.name;
  return (
    <Part sign="app" title="Name and logo">
      <form className="stack" onSubmit={(e) => (e.preventDefault(), live && name.trim() && dirty && rename.act())}>
        <Field label="Name" value={name} onChange={type} maxLength={60} autoComplete="off" disabled={!live} wrong={rename.problem?.message} />
        <SaveRow dirty={dirty} {...rename.button} disabled={!live || !name.trim()} onUndo={() => type(app.name)}>Save the name</SaveRow>
      </form>
      {!app.test_of && <LogoField of={app} what="app" at={`${at}/logo`} open={live} onSaved={() => Promise.all([reload(), apps.reload()])} />}
      {!app.test_of && <AppBanner key={app.banner} />}
      <p className="quiet small row">
        Id of the app <Id what="app id">{app.id}</Id>
      </p>
      {apps.problem && <Wrong>{apps.problem.message}</Wrong>}
    </Part>
  );
}

/** For who can't change the app. While its studio closes, the owner can still take the logo away. */
function AppSeen() {
  const { app, at, reload } = useApp();
  const apps = useApps();
  return (
    <Part sign="app" title="This app" alone>
      <p><b className="long">{app.name}</b></p>
      <p className="quiet small row">Id of the app <Id what="app id">{app.id}</Id></p>
      {app.may.clear ? (
        !app.test_of && app.logo && <LogoField of={app} what="app" at={`${at}/logo`} open={false} onSaved={() => Promise.all([reload(), apps.reload()])} />
      ) : (
        <p className="quiet">An owner or an admin of {app.workspace.name} can change this app. You can see its limits, its blocked names, its AI checks, its game versions, and what players can do together.</p>
      )}
    </Part>
  );
}

/** Without `goals` nothing can be turned on: while the studio closes, what goes to Steam can only be ended. */
function SteamOf({ goals }: { goals?: Rewards["goals"] }) {
  const { at } = useApp();
  const steam = useData<SteamSync>(`${at}/steam`);
  return !goals && steam.data?.state === "off" ? <p className="quiet">Nothing of this app goes to Steam.</p> : <SteamPart from={steam} goals={goals} />;
}

const Export = () => {
  const { at } = useApp();
  return (
    <Part sign="export" title="Take your data with you">
      <p className="quiet">One file with the boards, the players and their entries. Each line is JSON. It holds your player ids, so keep it safe.</p>
      <div>
        <ExportButton href={`${at}/export`}>Export the app</ExportButton>
      </div>
    </Part>
  );
};

function Delete() {
  const { app, at } = useApp();
  const apps = useApps();
  const go = useNavigate();
  const [asked, setAsked] = useState(false);
  const asksSteam = asked && !app.test_of;
  const steam = useTakeOff(useData<SteamSync>(asksSteam ? `${at}/steam` : null), asksSteam, ({ state }) => state !== "off", app.status === "restoring", "app");
  const remove = useAct(async () => {
    await api(at, { method: "DELETE", body: { name: app.name, ...steam.sent } });
    apps.reload();
    go(atStudio(app.workspace.id), { replace: true });
  }, () => (steam.off ? "The app is closed. We're asking Steam to remove its scores, and then we delete the rest." : "The app is deleted."));
  return (
    <Part sign="delete" title="Delete the app">
      <p className="quiet">Every board, player, event and key is deleted. Servers that still use a key are refused.{app.test_app && " Its test app is deleted too."}</p>
      <div>
        <Button kind="danger" icon="trash" onClick={() => setAsked(true)}>Delete the app</Button>
      </div>
      {asked && (
        <Ask sign="delete" title={`Delete ${app.name}?`} typed={app.name} yes="Delete the app" disabled={!steam.ready} busy={remove.busy} problem={remove.problem} onYes={remove.act} onNo={() => (setAsked(false), steam.clear(), remove.clear())}>
          <p>You cannot undo it. If you may want the scores later, export the app first.</p>
          {app.test_app && <p>Its test app is deleted too, with its players and keys.</p>}
          <p className="quiet small">Backups of the database and Cloudflare's history can hold older data for up to 30 days more. It can be longer if a new backup can't be made. A note with only the id stays for 60 days.</p>
          {steam.question}
          {remove.busy && <p className="quiet small">This can take a moment. Keep the page open.</p>}
        </Ask>
      )}
    </Part>
  );
}

function GuestDays({ now, reload, live }: { now: number; reload: () => Promise<void>; live: boolean }) {
  const { at } = useApp();
  const [days, setDays] = useState(String(now));
  const [asked, setAsked] = useState(false);
  useEffect(() => setDays(String(now)), [now]);
  const number = Number(days);
  const fits = !wrongNumber(days, GUEST_DAYS.least, GUEST_DAYS.most);
  const dirty = days.trim() !== String(now);
  const save = useAct(async () => {
    await api(`${at}/setup`, { method: "POST", body: { guest_days: number, check: false } });
    setAsked(false);
    await reload();
  }, () => `An inactive guest is deleted after ${number} ${number === 1 ? "day" : "days"} now.`);
  // Fewer days remove guests that are quiet already, so that asks first.
  const submit = () => fits && number !== now && (number < now ? setAsked(true) : save.act());
  return (
    <>
      <form className="stack" onSubmit={(e) => (e.preventDefault(), submit())}>
        <Num label="Days until an inactive guest is deleted" hint="Counted from the guest's last sign, such as an event or a game save." least={GUEST_DAYS.least} most={GUEST_DAYS.most} value={days} onChange={(to) => (setDays(to), save.clear())} disabled={!live} />
        <SaveRow dirty={dirty} {...save.button} disabled={!live || !fits || number === now} onUndo={() => (setDays(String(now)), save.clear())}>Save the days</SaveRow>
        {save.problem && !asked && <Wrong>{save.problem.message}</Wrong>}
      </form>
      {asked && (
        <Ask sign="guest" title="Remove inactive guests sooner?" yes={`Save ${days} days`} busy={save.busy} problem={save.problem} onYes={save.act} onNo={() => (setAsked(false), save.clear())}>
          <p>Every guest who was inactive for more than {days} days goes at the next daily clean-up, with their results. You cannot undo that.</p>
        </Ask>
      )}
    </>
  );
}

/** The wide picture of the app itself, for a menu of several games. Closed until somebody asks for it. */
function AppBanner() {
  const { app, at, reload } = useApp();
  const [file, setFile] = useState<Blob>();
  useUnsaved(!!file);
  const save = useAct(async (file: Blob) => {
    const made = await api<{ banner: string }>(`${at}/pictures/banner`, { method: "POST", body: file });
    await api(`${at}/banner`, { method: "PUT", body: made });
    await reload();
  }, "The app has a new banner.");
  const take = useAct(async () => {
    const was = app.banner;
    await api(`${at}/banner`, { method: "DELETE" });
    await reload();
    // We keep the file of an unused picture for some weeks, so the same one can come back. A closed app takes none.
    const back = () => api(`${at}/banner`, { method: "PUT", body: { banner: was!.replace("/picture/", "picture:") } }).then(reload).then(() => tell("The banner is as it was."), tellProblem);
    tell("The banner is taken away.", was && app.status === "live" ? { label: "Undo", run: () => void back() } : undefined);
  }, null);
  const problem = save.problem ?? take.problem;
  return (
    <Fold title="Banner" icon="image-square" open={!!app.banner} side={!app.banner && <span className="quiet">none yet</span>}>
      <BannerField shown={app.banner} file={file} hint="A wide picture of your app, for a menu that shows several games." onChange={(chosen) => (setFile(chosen), save.clear(), !chosen && app.banner && !file && take.act())} />
      {file && <div><Button kind="main" {...save.button} onClick={() => save.act(file)}>Save the banner</Button></div>}
      {problem && <Wrong>{problem.message}</Wrong>}
    </Fold>
  );
}
