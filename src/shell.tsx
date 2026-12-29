import { type ReactNode, createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch } from "react-router";
import type { AppInfo, AppLine, Apps, Me, OpsMail, WorkspaceLine } from "../worker/contract";
import { api, useData } from "./api";
import { type Home, type Place, iconAt } from "./find";
import { useMark } from "./motion";
import { Palette } from "./palette";
import "./shell.css";
import { SIGN } from "./signs";
import { Ending, MailFails, Strip } from "./strip";
import { NEW_STUDIO, atStudio, listEvery, notesOf, studioAt } from "./studios";
import { tellProblem } from "./tell";
import { Brand, Broken, Button, Here, Icon, Loaded, Logo, UnderHead, count } from "./ui";
import { Leaving, forgetChanges, mayLeave } from "./unsaved";
import { APP_VIEWS, STUDIO_VIEWS, type View } from "./views";

/** What this build is, such as v1.237. vite.config.ts writes it in. */
declare const __APP_VERSION__: string;

const MeContext = createContext<Me>(null!);
export const useMe = () => useContext(MeContext);
type AllApps = { data?: Apps; problem?: ReturnType<typeof useData>["problem"]; reload: () => Promise<void> };
const AppsContext = createContext<AllApps>(null!);
export const useApps = () => useContext(AppsContext);
const StudioContext = createContext<{ studio?: WorkspaceLine; studios: WorkspaceLine[]; where?: string }>({ studios: [] });
/** The open studio, and all of them, the ones that the person owns first. There is one on every page of a studio or an app, and none for somebody who is in no studio. `where` says which one is open, to somebody with several: a phone folds the rail away. */
export const useStudio = () => useContext(StudioContext);

/** The browser loads a new page after it, so nothing of this person stays in memory. `out`: the page says so where Cloudflare still knows them. */
export const signOut = (next = "/signin?out") => api("/auth/sign-out", { method: "POST", body: {} }).then(() => (forgetChanges(), location.assign(next)));

export const To = ({ to, icon, end, children }: { to: string; icon: ReactNode; end?: boolean; children: ReactNode }) => (
  <NavLink className="go" to={to} end={end}>
    {typeof icon === "string" ? <Icon name={icon} /> : icon}
    {children}
  </NavLink>
);

/** How many errors of the copy are open, on the line of the menu that leads there. Only its owner has the number. */
export const OpenErrors = ({ n }: { n?: number }) => !!n && <span className="much">{count(n)}<span className="sr"> open {n === 1 ? "error" : "errors"}</span></span>;

const typing = (it: EventTarget | null) => it instanceof HTMLElement && (it.isContentEditable || it.matches("input, textarea, select"));

/**
 * What stands around every page of the app and of the desk. The rail is the only navigation, and the search leads to the same places.
 * On a small screen the rail folds into a menu. `places` is what the search finds, `app` the open app, and `homes` the apps that a player or a key is looked for in.
 */
export function Frame({ home, pages, last, places, app, homes = [], children }: { home: string; pages: ReactNode; last: ReactNode; places: Place[]; app?: { id: string; name: string }; homes?: Home[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  const { pathname, state } = useLocation();
  const work = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const before = useRef(pathname);
  const mark = useMark<HTMLSpanElement>((rail) => rail.querySelector<HTMLElement>('.go[aria-current="page"]'));
  // Where the person was, for the search. Only in memory, and without what stands behind the # of an address: that can be a player's id.
  const was = useRef<{ path: string; title: string }[]>([]);
  // The cleanup runs before the next page writes its own title.
  useEffect(() => () => void (was.current = [{ path: pathname, title: document.title.replace(/ \| ScoreRoost$/, "") }, ...was.current.filter(({ path }) => path !== pathname)].slice(0, 4)), [pathname]);
  useEffect(() => {
    setOpen(false);
    const there = location.hash && work.current?.contains(document.activeElement); // The # names a part of the page, and the page went there itself.
    const onView = state?.view && !!document.activeElement?.closest(".views"); // The browser's own way back keeps that mark, also from another page.
    if (before.current !== pathname && !there && !onView) work.current?.focus(); // A new page: the keyboard and the screen reader start at its content. From view to view they stay on the link.
    before.current = pathname;
    if (!there) scrollTo(0, 0);
  }, [pathname]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
      const slash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target);
      if ((!k && !slash) || e.isComposing) return;
      const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (slash && dialog) return;
      e.preventDefault();
      if (dialog?.matches(".palette")) dialog.close();
      else if (!dialog) setFinding(true); // Another question is open, and wants its answer first.
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => rail.current!.contains(e.target as Node) || (e.target as Element).closest?.("dialog") || setOpen(false);
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
  }, [open]);
  const nameOf = (path: string) => places.find(({ to }) => to === /^\/app\/(s\/)?[^/]+/.exec(path)?.[0])?.label;
  const recent = was.current
    .filter(({ path, title }) => path !== pathname && title && title !== "ScoreRoost")
    .slice(0, 3)
    .map(({ path, title }): Place => places.find(({ to }) => to === path) ?? { id: `was ${path}`, label: title, kind: nameOf(path), icon: "arrow-left", to: path });
  return (
    <div className="shell">
      {/* The address stays as it is: on Players, a player's id stands behind its #. */}
      <a className="skip" href="#work" onClick={(e) => (e.preventDefault(), work.current?.focus())}>Go to the content</a>
      <div
        ref={rail}
        className={`rail ${open ? "open" : ""}`}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !open) return;
          setOpen(false);
          rail.current!.querySelector<HTMLElement>(".menu")!.focus(); // What had the focus is folded away.
        }}
        // The keyboard left the menu, and what it is on now must not lie under it. The search gives the focus back.
        onBlur={({ relatedTarget: to }) => open && to && !rail.current!.contains(to) && !to.closest("dialog") && setOpen(false)}
      >
        <div className="rail-top">
          <Brand to={home} />
          <Button className="menu" icon={open ? "x" : "list"} aria-expanded={open} aria-controls="rail" aria-label={open ? "Close the menu" : "Open the menu"} onClick={() => setOpen(!open)} />
        </div>
        <nav id="rail" aria-label="Pages">
          <button type="button" className="find" aria-keyshortcuts="Control+K Meta+K /" aria-haspopup="dialog" onClick={() => setFinding(true)}>
            <Icon name="magnifying-glass" />
            <span>Search or go to</span>
            <kbd>Ctrl K</kbd>
          </button>
          {pages}
          <div className="last">
            {last}
            <button type="button" className="go" onClick={() => mayLeave(() => void signOut().catch(tellProblem)) && signOut().catch(tellProblem)}>
              <Icon name="sign-out" />
              Sign out
            </button>
            <small className="version"><span className="sr">ScoreRoost </span>{__APP_VERSION__}</small>
          </div>
        </nav>
        <span className="at" ref={mark} aria-hidden="true" />
      </div>
      <main className="work" id="work" ref={work} tabIndex={-1}><Here value={iconAt(places, pathname)}><Broken at={pathname}>{children}</Broken></Here></main>
      <Leaving />
      {finding && <Palette places={places} last={recent} app={app} homes={homes} onGo={() => setOpen(false)} onClose={() => setFinding(false)} />}
    </div>
  );
}

/** An open app tells the rail and the search what it has (src/main.tsx), so that they need no read of their own. */
export const OpenContext = createContext<(app: AppInfo) => void>(() => {});

/** The pages of an app, as [the end of its address, icon, name, other words for the search]. */
const PAGES = [
  ["boards", SIGN.board, "Boards", "leaderboard ranking"],
  ["rooms", SIGN.room, "Rooms", "live match matches multiplayer pvp versus turns lobby room code matchmaking strangers rating ladder elo result referee"],
  ["tournaments", SIGN.tournament, "Tournaments", "tournament bracket knockout swiss cup contest competition edition entrants sign up prizes entry fee finals round"],
  ["rewards", SIGN.rewards, "Rewards", "streaks currencies points achievements quests badges goals leagues counters rules"],
  ["items", SIGN.item, "Items", "new item bundle shop store inventory price buy sell hat potion wear slot"],
  ["gift-codes", SIGN.giftCode, "Gift codes", "new gift code promo coupon voucher redeem newsletter launch batch"],
  ["config", SIGN.config, "Live config", "remote config values flags feature toggle balance event settings"],
  ["events", SIGN.event, "Events", "log refused errors last"],
  ["players", SIGN.players, "Players", "find delete hide sign-ins"],
  ["feedback", SIGN.feedback, "Feedback", "messages bugs ideas players write inbox report"],
  ["purchases", SIGN.purchase, "Purchases", "in-app purchase iap products apple app store google play refund bought money receipt subscription bundle id package service account key"],
  ["messages", SIGN.message, "Messages", "inbox news announcement write send gift template text language tell players"],
  ["push", SIGN.push, "Push", "push notification notify ring phone browser device apns firebase fcm quiet hours test"],
  ["crashes", SIGN.crash, "Crashes", "crash reports errors exceptions bugs stack trace versions fixed ignored"],
  ["creations", SIGN.creation, "Creations", "levels maps ugc user generated content share published moderation report take down"],
  ["analytics", SIGN.stats, "Analytics", "stats numbers active new returning come back retention opens countries platforms actions funnel stop quit online now"],
  ["keys", SIGN.key, "Keys and webhooks", "secret public leaked stop revoke rotate replace signing signature"],
  ["settings", SIGN.appSettings, "Settings", "limit spending cost money budget cloudflare quota export delete rename test app names nickname username player accounts sign-in page login email code google apple redirect return address delete account contact ai checks moderation bad words wording prompt question country characters neurons messages feedback friends followers block online status presence invites invite links referral groups city school player cards recent players saves cloud save teams platforms guests privacy notice policy gdpr consent children unique visitors keep days steam leaderboards achievements steamworks sync game versions oldest newest update force"],
] as const;
/** The pages of a studio, in the same way. */
const STUDIO_PAGES = [
  ["people", SIGN.players, "People", "add invite member role studio team"],
  ["agents", SIGN.agent, "Agents", "mcp claude codex cursor"],
  ["changes", SIGN.audit, "Changes", "who changed what history audit log trail"],
  ["settings", SIGN.studioSettings, "Studio settings", "name logo google apple game center play games steam player sign-in client id spending limits cost money apps owner hand over leave delete"],
] as const;
/** Only the owner and the admins see who changed what. */
const studioPages = ({ may }: WorkspaceLine) => STUDIO_PAGES.filter(([page]) => page !== "changes" || may.clear);
const OTHERS = 5; // The rest is one press away, under Apps and in the search.

/** Each app with its test app beside it. A test app whose live app is not here stands alone. */
export const paired = (apps: AppLine[]) => apps.filter(({ test_of }) => !apps.some(({ id }) => id === test_of)).map((app) => ({ app, test: apps.find(({ test_of }) => test_of === app.id) }));

/** An app, with its test app one level in, under its pages. The pages of the open one stand one level in under its own line. */
function AppLink({ app, test, open, children }: { app: AppLine; test?: AppLine; open?: string; children?: ReactNode }) {
  return (
    <div className="pair-link">
      <To to={`/app/${app.id}`} icon={<Logo of={app} />} end><span title={app.name}>{app.name}</span>{app.test && <span className="tag">TEST</span>}</To>
      {open === app.id && children}
      {test && (
        <ul className="inside">
          <li>
            <To to={`/app/${test.id}`} icon={SIGN.testApp} end><span>Test app<span className="sr"> of {app.name}</span></span></To>
            {open === test.id && children}
          </li>
        </ul>
      )}
    </div>
  );
}

/** The open studio, as one line. A press opens the list of all of them under it, in the rail. */
function Switcher({ studio, studios, open, onOpen }: { studio: WorkspaceLine; studios: WorkspaceLine[]; open: boolean; onOpen: (open: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useId();
  const close = () => {
    if (box.current!.contains(document.activeElement)) button.current!.focus(); // What had the focus is folded away.
    onOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    // At the click and not at the press: the lines under the list move up when it closes, and the click would miss them.
    const press = (e: MouseEvent) => box.current!.contains(e.target as Node) || close();
    document.addEventListener("click", press);
    return () => document.removeEventListener("click", press);
  }, [open]);
  return (
    <div ref={box} className="switcher" onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), close())}>
      <button type="button" className="go" ref={button} aria-expanded={open} aria-controls={list} title={studio.name} onClick={() => onOpen(!open)}>
        <Logo of={studio} />
        <span><span className="sr">Studio: </span>{studio.name}</span>
        <Icon name="caret-up-down" />
      </button>
      <ul id={list} hidden={!open} aria-label="Your studios">
        {studios.map((one) => {
          const notes = notesOf(one).join(", ");
          return (
            <li key={one.id}>
              <Link className="go" to={atStudio(one.id)} aria-current={one === studio ? "true" : undefined} title={one.name} onClick={close}>
                <Logo of={one} />
                <span>{one.name}{notes && <small>{notes}</small>}</span>
                {one === studio && <Icon name="check" />}
              </Link>
            </li>
          );
        })}
        <li className="ways-on">
          <Link className="go" to={NEW_STUDIO} onClick={close}><Icon name="plus" />New studio</Link>
          {studios.length > 1 && <Link className="go" to="/app" onClick={close}><Icon name="list" />All studios</Link>}
        </li>
      </ul>
    </div>
  );
}

export function Shell() {
  const [owns, setOwns] = useState(false);
  const me = useData<Me>("/api/me", owns ? 5 * 60_000 : undefined); // The owner of the copy sees when something new is open. For everybody else nothing in it changes.
  if (me.data && me.data.ops !== owns) setOwns(me.data.ops);
  const mail = useData<OpsMail>(me.data?.desk?.mail === "fails" ? "/api/ops/mail" : null).data?.mail;
  const [every, setEvery] = useState(listEvery(0));
  const apps = useData<Apps>("/api/apps", every);
  const pace = listEvery(apps.data?.apps.length ?? 0);
  if (pace !== every) setEvery(pace);
  const here = useMatch("/app/:app/*")?.params.app;
  const inStudio = useMatch("/app/s/:studio/*")?.params.studio;
  const [info, setInfo] = useState<AppInfo>();
  const [last, setLast] = useState<string>(); // The studio that was open last. Only in memory.
  const [listed, setListed] = useState(false); // Here and not in the switcher: the mark of the rail finds its place anew when the list opens.
  const { workspaces: studios = [], apps: all = [] } = apps.data ?? {};
  const line = all.find(({ id }) => id === here);
  const named = studioAt(studios, all, { studio: inStudio, app: here });
  if (named && named.id !== last) setLast(named.id);
  const studio = named ?? studios.find(({ id }) => id === last) ?? studios[0];
  const may = line && named?.may;
  const at = studio && atStudio(studio.id);
  const pairs = paired(all.filter(({ workspace }) => workspace === studio?.id));
  const open = pairs.find(({ app, test }) => line && (app === line || test === line));
  const others = pairs.filter((pair) => pair !== open);
  /** How many things wait on a page, and the word for them. */
  const waiting: Record<string, [n: number | undefined, is: string]> = info?.id === here ? { feedback: [info?.feedback, "new"], crashes: [info?.crashes, "open"], creations: [info?.creations, "to look at"] } : {};
  return (
    <Frame
      home={studios.length === 1 ? at! : "/app"}
      app={line}
      homes={(line ? [line] : all).map(({ id, name, workspace, status }) => ({ at: `/app/${id}`, name, manage: studios.find((one) => one.id === workspace)?.may.manage, live: status === "live" }))}
      places={placesOf({ line, info: info?.id === here ? info : undefined, may, all, studio, studios, ops: !!me.data?.ops })}
      pages={
        studio && at ? (
          <>
            <Switcher studio={studio} studios={studios} open={listed} onOpen={setListed} />
            <ul>
              <li><To to={at} icon={SIGN.app} end>Apps</To></li>
              {open && line && (
                <li>
                  <AppLink {...open} open={line.id}>
                    <ul className={`inside ${line.test ? "of-test" : ""}`} aria-label={`Pages of ${line.name}`}>
                      {PAGES.map(([page, icon, name]) => <li key={page}><To to={`/app/${line.id}/${page}`} icon={icon}>{name}{!!waiting[page]?.[0] && <span className="much">{count(waiting[page][0])}<span className="sr"> {waiting[page][1]}</span></span>}</To></li>)}
                    </ul>
                  </AppLink>
                </li>
              )}
              {studioPages(studio).map(([page, icon, name]) => <li key={page}><To to={`${at}/${page}`} icon={icon}>{name}</To></li>)}
              {others.length > 0 && (
                <li>
                  <h2>{open ? "Other apps" : "Your apps"}</h2>
                  <ul>
                    {others.slice(0, OTHERS).map((pair) => <li key={pair.app.id}><AppLink {...pair} /></li>)}
                    {others.length > OTHERS && <li><Link className="go more" to={at}>{others.length - OTHERS} more</Link></li>}
                  </ul>
                </li>
              )}
            </ul>
          </>
        ) : (
          apps.data && <To to="/app" icon="plus" end>New studio</To>
        )
      }
      last={
        <>
          <To to="/app/account" icon={SIGN.account}>Account</To>
          {me.data?.ops && <To to="/ops" icon={SIGN.desk}>Ops desk<OpenErrors n={me.data.desk?.errors} /></To>}
        </>
      }
    >
      <Loaded from={me} height="60vh">
        {(data) => (
          <MeContext value={data}>
            <AppsContext value={apps}>
              <StudioContext value={{ studio, studios, where: studio && studios.length > 1 ? `In the studio ${studio.name}.` : undefined }}>
                <OpenContext value={setInfo}>
                  <UnderHead value={<><Ending last_day={apps.data?.last_day} studio={studio} />{named && <Strip studio={named} />}<MailFails mail={mail} /></>}>
                    <Outlet />
                  </UnderHead>
                </OpenContext>
              </StudioContext>
            </AppsContext>
          </MeContext>
        )}
      </Loaded>
    </Frame>
  );
}

/** Which views of an app this person may open, as the pages themselves decide it (settings.tsx, push.tsx). */
const opensIn = (may: AppInfo["may"] | undefined, { test, status }: AppLine) => (page: string, view: string) => {
  if (page === "push" && view === "test") return !!may?.manage && status === "live";
  if (page === "analytics" && view === "online") return false; // It is there only while online status is on, and the search does not know that.
  if (page !== "settings") return true;
  if (view === "profile") return !!may?.manage && !test;
  if (["features", "players", "accounts", "privacy"].includes(view)) return !!may?.manage;
  if (view === "steam") return !!may?.manage || (!!may?.clear && !test);
  return view !== "data" || !!may?.clear;
};
/** The views inside these pages. They show once somebody types, or the list would be long. */
export const viewsOf = (pages: readonly (readonly [string, string, string, ...string[]])[], views: Record<string, View[]>, at: string, name: string, open: (page: string, view: string) => boolean = () => true): Place[] =>
  pages.flatMap(([page, , label]) => (views[page] ?? []).filter((one) => one.at && open(page, one.at)).map((one) => ({ id: `${at}/${page}/${one.at}`, label: one.label, also: one.also, kind: `${label}, ${name}`, icon: SIGN[one.sign], to: `${at}/${page}/${one.at}`, view: true })));

/** What the search finds in the app. Only what this person may do. `studio`: the open one. */
export function placesOf({ line, info, may, all, studio, studios, ops }: { line?: AppLine; info?: AppInfo; may?: AppInfo["may"]; all: AppLine[]; studio?: WorkspaceLine; studios: WorkspaceLine[]; ops: boolean }): Place[] {
  const at = `/app/${line?.id}`;
  const kind = line?.name;
  const clock = line && (line.test ? line : all.find(({ test_of }) => test_of === line.id));
  const DO = "Things to do";
  const home = studio && atStudio(studio.id);
  const nameOf = (id: string) => studios.find((one) => one.id === id)?.name;
  return [
    ...(line
      ? [
          { id: at, label: line.name, also: "overview home today", kind: "Overview", icon: SIGN.app, logo: line, to: at, group: line.name },
          ...PAGES.map(([page, icon, label, also]) => ({ id: `${at}/${page}`, label, also, kind, icon, to: `${at}/${page}`, group: line.name })),
          ...viewsOf(PAGES, APP_VIEWS, at, line.name, opensIn(may, line)),
          ...(info?.boards ?? []).map(({ key, title }) => ({ id: `board ${key}`, label: title, also: key, kind: `Board, ${kind}`, icon: SIGN.board, to: `${at}/boards/${key}`, group: "Boards" })),
        ]
      : []),
    ...(may?.boards ? [{ id: "new board", label: "New board", also: "make create add leaderboard", kind, icon: "plus", to: `${at}/boards/+new`, group: DO }, { id: "new reward", label: "New reward", also: "make create add streak achievement quest badge goal currency league counter rule", kind, icon: "plus", to: `${at}/rewards/+new`, group: DO }] : []),
    ...(may ? [{ id: "segments", label: "Player segments", also: "groups of players condition count profiling csv", kind, icon: SIGN.players, to: `${at}/players/segments`, group: DO }] : []),
    ...(may ? [{ id: "tests", label: "A/B tests", also: "experiment variant split test live config winner", kind, icon: SIGN.test, to: `${at}/config/+tests`, group: DO }] : []),
    ...(may?.manage ? [{ id: "new key", label: "New key", also: "make create add secret public token", kind, icon: SIGN.key, to: `${at}/keys`, group: DO }] : []),
    ...(may?.boards && clock ? [{ id: "clock", label: "Move the clock of the test app", also: "time forward day week", kind: clock.name, icon: SIGN.clock, to: `/app/${clock.id}#clock`, group: DO }] : []),
    ...(may?.boards && line?.test ? [{ id: "simulate", label: "Simulate players", also: "economy balance", kind, icon: SIGN.simulate, to: `${at}/rewards/+simulate`, group: DO }] : []),
    ...(may?.manage ? [{ id: "privacy", label: "Privacy of this app", also: "notice policy gdpr consent banner children text", kind, icon: SIGN.locked, to: `${at}/settings/privacy`, group: DO }] : []),
    ...(studio?.may.manage ? [{ id: "add-person", label: "Add a person", also: "invite member people role login", kind: "People", icon: "plus", to: `${home}/people#add`, group: DO }] : []),
    ...all.filter((app) => app !== line).map((app) => ({ id: `/app/${app.id}`, label: app.name, also: app.test ? "test app" : "app", kind: (studios.length > 1 && nameOf(app.workspace)) || (app.test ? "Test app" : "App"), icon: SIGN.app, logo: app, to: `/app/${app.id}`, group: "Apps" })),
    ...(studio && home
      ? [
          { id: home, label: "Apps", also: "all list new make", kind: studio.name, icon: SIGN.app, to: home, group: "Go to" },
          ...studioPages(studio).map(([page, icon, label, also]) => ({ id: `${home}/${page}`, label, also, kind: studio.name, icon, to: `${home}/${page}`, group: "Go to" })),
          ...viewsOf(STUDIO_PAGES, STUDIO_VIEWS, home, studio.name, (_, view) => (view === "sign-in" ? studio.may.manage : view === "push" ? studio.may.clear : view === "limits" ? !studio.frozen : view === "data" ? studio.may.clear && !studio.frozen : true)),
        ]
      : []),
    // The open one is there for its name. While nothing is typed, its pages stand above.
    ...studios.map((one) => ({ id: `studio ${one.id}`, label: one.name, also: "studio switch", kind: one === studio ? "The open studio" : "Go to another studio", icon: SIGN.studio, logo: one, to: atStudio(one.id), group: one === studio ? undefined : "Studios" })),
    ...(studios.length > 1 ? [{ id: "/app", label: "All studios", also: "list", icon: "list", to: "/app", group: "Studios" }] : []),
    { id: "new studio", label: "New studio", also: "make create add", icon: "plus", to: NEW_STUDIO, group: DO },
    { id: "/app/account", label: "Account", also: "email address change sessions sign-ins data delete sign", icon: SIGN.account, to: "/app/account", group: "Go to" },
    ...(ops ? [{ id: "/ops", label: "Ops desk", also: "owner", icon: SIGN.desk, to: "/ops", group: "Go to" }] : []),
  ];
}
