import { StrictMode, Suspense, lazy, useContext, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Outlet, Route } from "react-router";
import { AccountPage } from "./account";
import { Agents } from "./agents";
import { Analytics } from "./analytics";
import { AppPages, Overview, useApp } from "./app";
import { AppList } from "./apps";
import { BoardPage, Boards, EditBoard } from "./boards";
import { Config, EditValue } from "./config";
import { Connect, SignIn } from "./door";
import { Events } from "./events";
import { Invite } from "./invite";
import { Keys } from "./keys";
import { Pages } from "./motion";
import { People } from "./people";
import { Players } from "./players";
import { Teams } from "./teams";
import { ProfileOfApp } from "./profile";
import { Feedback } from "./feedback";
import { EditSegment, SegmentList } from "./segments";
import { EditReward, NewReward, Rewards } from "./rewards";
import { Settings } from "./settings";
import { Share } from "./share";
import { OpenContext, Shell } from "./shell";
import { Simulator } from "./simulate";
import { ChangesPage } from "./changes";
import { NewStudioPage, Start, StudioPages } from "./studio-list";
import { StudioSettings } from "./studio-page";
import "./style.css";
import { Broken, Lost, NoPage, Teller } from "./ui";

/** Only the owner gets this file (worker/app.ts). For everybody else there is no page. For the owner a failed load is a fault, such as an old page after a deploy. */
const Desk = lazy(() =>
  import("./ops").catch(async (fault) => {
    if ([401, 404].includes((await fetch("/api/ops/overview")).status)) return { default: Lost };
    throw fault;
  }),
);

/** The ready setups name their badges. No list of names is in the first file. */
const Templates = lazy(() => import("./templates"));

/** Every control side by side, for who builds the app. In a build `DEV` is false, and the file is in no bundle. */
const KitPage = import.meta.env.DEV ? lazy(() => import("./kit-page")) : null;

/** Around the pages of one app: the rail and the search learn here what it has. */
function Opened() {
  const { app } = useApp();
  const note = useContext(OpenContext);
  useLayoutEffect(() => note(app), [app, note]);
  return <Outlet />;
}

// After sign-out, Back must not show an old page from the browser's memory, with ids or a key on it.
addEventListener("pageshow", (e) => e.persisted && location.reload());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Broken>
        <Teller>
          <Pages>
            <Route path="/" element={<Navigate to="/app" replace />} />
            <Route path="/signin" element={<SignIn />} />
            <Route path="/connect" element={<Connect />} />
            <Route path="/invite" element={<Invite />} />
            <Route path="/app" element={<Shell />}>
              <Route index element={<Start />} />
              <Route path="s/+new" element={<NewStudioPage />} />
              <Route path="s/:studio" element={<StudioPages />}>
                <Route index element={<AppList />} />
                <Route path="people" element={<People />} />
                <Route path="agents" element={<Agents />} />
                <Route path="changes" element={<ChangesPage />} />
                <Route path="settings" element={<StudioSettings />} />
                <Route path="*" element={<NoPage />} />
              </Route>
              <Route path="account" element={<AccountPage />} />
              <Route path=":app" element={<AppPages />}>
                <Route element={<Opened />}>
                  <Route index element={<Overview />} />
                  <Route path="boards" element={<Boards />} />
                  {/* No board can have this key, so no board hides behind it. */}
                  <Route path="boards/+new" element={<EditBoard />} />
                  <Route path="boards/:board" element={<BoardPage />} />
                  <Route path="boards/:board/edit" element={<EditBoard />} />
                  <Route path="boards/:board/share" element={<Share />} />
                  <Route path="rewards" element={<Rewards />} />
                  <Route path="rewards/+new" element={<NewReward />} />
                  <Route path="rewards/+templates" element={<Suspense><Templates /></Suspense>} />
                  <Route path="rewards/+simulate" element={<Simulator />} />
                  <Route path="rewards/:kind/+new" element={<EditReward />} />
                  <Route path="rewards/:kind/:key" element={<EditReward />} />
                  <Route path="config" element={<Config />} />
                  <Route path="config/+new" element={<EditValue />} />
                  <Route path="config/:key" element={<EditValue />} />
                  <Route path="players" element={<Players />} />
                  <Route path="analytics" element={<Analytics />} />
                  <Route path="players/teams" element={<Teams />} />
                  <Route path="players/segments" element={<SegmentList />} />
                  <Route path="players/segments/+new" element={<EditSegment />} />
                  <Route path="players/segments/:key" element={<EditSegment />} />
                  <Route path="feedback" element={<Feedback />} />
                  <Route path="events" element={<Events />} />
                  <Route path="keys" element={<Keys />} />
                  <Route path="settings" element={<Settings />} />
                  <Route path="settings/profile" element={<ProfileOfApp />} />
                </Route>
              </Route>
              <Route path="*" element={<NoPage />} />
            </Route>
            <Route path="/ops/*" element={<Suspense><Desk /></Suspense>} />
            {KitPage && <Route path="/kit" element={<Suspense><KitPage /></Suspense>} />}
            <Route path="*" element={<Lost />} />
          </Pages>
        </Teller>
      </Broken>
    </BrowserRouter>
  </StrictMode>,
);
