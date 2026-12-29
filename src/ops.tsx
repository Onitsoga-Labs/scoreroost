import { Outlet, Route, Routes } from "react-router";
import type { Me, OpsMail, OpsSettings } from "../worker/contract";
import { useData } from "./api";
import { AppList, AppPage } from "./ops/apps";
import { Directory } from "./ops/directory";
import { Alone, CountAgain } from "./ops/kit";
import { License } from "./ops/license";
import { SpendingLimits } from "./ops/limits";
import { MailContext } from "./ops/mail";
import { Home } from "./ops/overview";
import { People, Person } from "./ops/people";
import { Studio, Studios } from "./ops/studios";
import { Audit, Errors, Settings, Usage, UsageDay } from "./ops/system";
import { Frame, OpenErrors, To, viewsOf } from "./shell";
import { SIGN } from "./signs";
import { MailFails } from "./strip";
import { Loaded, Lost, NoPage, UnderHead, moreIcons, viewRoutes } from "./ui";
import { DESK_VIEWS } from "./views";

moreIcons(import.meta.glob<string>("./ops/icons/*.svg", { query: "?raw", import: "default", eager: true }));

/* The owner's desk. */

const PAGES = [
  ["/ops", SIGN.overview, "Overview"],
  ["/ops/developers", SIGN.players, "Developers"],
  ["/ops/studios", SIGN.studio, "Studios"],
  ["/ops/apps", SIGN.app, "Apps"],
  ["/ops/directory", SIGN.directory, "Public game list"],
  ["/ops/usage", SIGN.cost, "Usage and cost"],
  ["/ops/limits", SIGN.limit, "Spending limits"],
  ["/ops/errors", SIGN.errors, "Errors and jobs"],
  ["/ops/audit", SIGN.audit, "Audit"],
  ["/ops/license", SIGN.license, "License"],
  ["/ops/settings", SIGN.appSettings, "Settings"],
] as const;

function Shell() {
  // Nothing of the desk shows before the server says that this person has it.
  const gate = useData<OpsSettings>("/api/ops/settings");
  const mail = useData<OpsMail>("/api/ops/mail");
  const me = useData<Me>("/api/me", 60_000);
  // The same words as for any address that does not exist: nobody else learns that there is a desk.
  if (gate.problem?.code === "not_found") return <Lost />;
  if (!gate.data)
    return (
      <main className="work">
        <Loaded from={gate} height="60vh">
          {() => null}
        </Loaded>
      </main>
    );
  const { alone, directory } = gate.data;
  // While it is off and nobody else has a login, its page is reached from Settings only.
  const pages = alone && directory === "off" ? PAGES.filter(([to]) => to !== "/ops/directory") : PAGES;
  return (
    <Frame
      home="/ops"
      places={[...pages.map(([to, icon, label]) => ({ id: to, label, icon, to, kind: "Owner's desk", group: "Owner's desk" })), ...viewsOf(pages.map(([to, icon, label]) => [to.slice(5), icon, label]), DESK_VIEWS, "/ops", "Owner's desk"), { id: "/app", label: "Your apps", icon: "arrow-left", to: "/app", group: "Go to" }]}
      pages={
        <div>
          <h2>Owner's desk</h2>
          {pages.map(([to, icon, name]) => <To key={to} to={to} icon={icon} end={to === "/ops"}>{name}{to === "/ops/errors" && <OpenErrors n={me.data?.desk?.errors} />}</To>)}
        </div>
      }
      last={<To to="/app" icon="arrow-left">Your apps</To>}
    >
      <MailContext value={mail}>
        <CountAgain value={me.reload}>
          <Alone value={{ is: alone, look: gate.reload }}>
            <UnderHead value={<MailFails mail={mail.data?.mail} />}>
              <Outlet />
            </UnderHead>
          </Alone>
        </CountAgain>
      </MailContext>
    </Frame>
  );
}

export default function Desk() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="developers" element={<People />} />
        <Route path="developers/:user" element={<Person />} />
        <Route path="studios" element={<Studios />} />
        <Route path="studios/:workspace" element={<Studio />} />
        <Route path="apps" element={<AppList />} />
        <Route path="apps/:app" element={<AppPage />} />
        <Route path="directory" element={<Directory />} />
        <Route path="usage" element={<Usage />} />
        <Route path="usage/:day" element={<UsageDay />} />
        {viewRoutes("limits", DESK_VIEWS.limits, <SpendingLimits />)}
        {viewRoutes("errors", DESK_VIEWS.errors, <Errors />)}
        <Route path="audit" element={<Audit />} />
        <Route path="license" element={<License />} />
        {viewRoutes("settings", DESK_VIEWS.settings, <Settings />)}
        <Route path="*" element={<NoPage />} />
      </Route>
    </Routes>
  );
}
