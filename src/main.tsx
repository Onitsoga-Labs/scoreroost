import { StrictMode, Suspense, lazy, useContext, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Outlet, Route } from "react-router";

/* Every style of the app, in this order and in the first file. A page that brought its own later would win over the rules of style.css. */
import "./rooms.css";
import "./palette.css";
import "./shell.css";
import "./live.css";
import "./badge.css";
import "./boards.css";
import "./items.css";
import "./settings.css";
import "./feedback.css";
import "./player.css";
import "./health.css";
import "./door.css";
import "./messages.css";
import "./push.css";
import "./rewards.css";
import "./live-rooms.css";
import "./tournaments.css";
import "./views.css";
import "./style.css";
import { AppPages, Overview, useApp } from "./app";
import { AppList } from "./apps";
import { Connect, SignIn } from "./door";
import { Events } from "./events";
import { Pages } from "./motion";
import { page } from "./page";
import { People } from "./people";
import { OpenContext, Shell } from "./shell";
import { NewStudioPage, Start, StudioPages } from "./studio-list";
import { keepAnswers } from "./api";
import { Broken, Lost, NoPage, Teller, viewRoutes } from "./ui";
import { APP_VIEWS, STUDIO_VIEWS } from "./views";

/* The pages of a studio and of an app come when somebody opens one. What the first page needs is in the first file. */
const AccountPage = page(() => import("./account").then((file) => file.AccountPage));
const Agents = page(() => import("./agents").then((file) => file.Agents));
const Analytics = page(() => import("./analytics").then((file) => file.Analytics));
const BoardPage = page(() => import("./boards").then((file) => file.BoardPage));
const Boards = page(() => import("./boards").then((file) => file.Boards));
const EditBoard = page(() => import("./boards").then((file) => file.EditBoard));
const Config = page(() => import("./config").then((file) => file.Config));
const EditValue = page(() => import("./config").then((file) => file.EditValue));
const Crash = page(() => import("./crashes").then((file) => file.Crash));
const Crashes = page(() => import("./crashes").then((file) => file.Crashes));
const EditGiftCodes = page(() => import("./gift-codes").then((file) => file.EditGiftCodes));
const GiftCodesPage = page(() => import("./gift-codes").then((file) => file.GiftCodesPage));
const EditTest = page(() => import("./experiments").then((file) => file.EditTest));
const Tests = page(() => import("./experiments").then((file) => file.Tests));
const EditItem = page(() => import("./items").then((file) => file.EditItem));
const Items = page(() => import("./items").then((file) => file.Items));
const Keys = page(() => import("./keys").then((file) => file.Keys));
const Players = page(() => import("./players").then((file) => file.Players));
const Teams = page(() => import("./teams").then((file) => file.Teams));
const Feedback = page(() => import("./feedback").then((file) => file.Feedback));
const EditProduct = page(() => import("./purchases").then((file) => file.EditProduct));
const Purchases = page(() => import("./purchases").then((file) => file.Purchases));
const Messages = page(() => import("./messages").then((file) => file.Messages));
const Push = page(() => import("./push").then((file) => file.Push));
const EditNews = page(() => import("./message-forms").then((file) => file.EditNews));
const EditText = page(() => import("./message-forms").then((file) => file.EditText));
const SendMessage = page(() => import("./message-forms").then((file) => file.SendMessage));
const Creations = page(() => import("./creations").then((file) => file.Creations));
const OneCreation = page(() => import("./creations").then((file) => file.OneCreation));
const EditSegment = page(() => import("./segments").then((file) => file.EditSegment));
const SegmentPlayers = page(() => import("./segments").then((file) => file.SegmentPlayers));
const SegmentList = page(() => import("./segments").then((file) => file.SegmentList));
const EditReward = page(() => import("./rewards").then((file) => file.EditReward));
const NewReward = page(() => import("./rewards").then((file) => file.NewReward));
const Rewards = page(() => import("./rewards").then((file) => file.Rewards));
const MatchPage = page(() => import("./live-rooms").then((file) => file.MatchPage));
const RoomsPage = page(() => import("./live-rooms").then((file) => file.RoomsPage));
const EditLadder = page(() => import("./room-forms").then((file) => file.EditLadder));
const EditRoomKind = page(() => import("./room-forms").then((file) => file.EditRoomKind));
const CupMatchPage = page(() => import("./tournaments").then((file) => file.CupMatchPage));
const EditionPage = page(() => import("./tournaments").then((file) => file.EditionPage));
const TournamentsPage = page(() => import("./tournaments").then((file) => file.TournamentsPage));
const EditTournament = page(() => import("./tournament-form").then((file) => file.EditTournament));
const Settings = page(() => import("./settings").then((file) => file.Settings));
const Share = page(() => import("./share").then((file) => file.Share));
const Simulator = page(() => import("./simulate").then((file) => file.Simulator));
const ChangesPage = page(() => import("./changes").then((file) => file.ChangesPage));
const StudioSettings = page(() => import("./studio-page").then((file) => file.StudioSettings));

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
  return <Suspense><Outlet /></Suspense>;
}

// After sign-out, Back must not show an old page from the browser's memory, with ids or a key on it.
addEventListener("pageshow", (e) => e.persisted && location.reload());

keepAnswers();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Broken>
        <Teller>
          <Pages>
            <Route path="/" element={<Navigate to="/app" replace />} />
            <Route path="/signin" element={<SignIn />} />
            <Route path="/connect" element={<Connect />} />
            <Route path="/app" element={<Shell />}>
              <Route index element={<Start />} />
              <Route path="s/+new" element={<NewStudioPage />} />
              <Route path="s/:studio" element={<StudioPages />}>
                <Route index element={<AppList />} />
                <Route path="people" element={<People />} />
                <Route path="agents" element={<Agents />} />
                <Route path="changes" element={<ChangesPage />} />
                {viewRoutes("settings", STUDIO_VIEWS.settings, <StudioSettings />)}
                <Route path="*" element={<NoPage />} />
              </Route>
              <Route path="account" element={<Suspense><AccountPage /></Suspense>} />
              <Route path=":app" element={<AppPages />}>
                <Route element={<Opened />}>
                  <Route index element={<Overview />} />
                  <Route path="boards" element={<Boards />} />
                  {/* No board can have this key, so no board hides behind it. */}
                  <Route path="boards/+new" element={<EditBoard />} />
                  <Route path="boards/:board" element={<BoardPage />} />
                  <Route path="boards/:board/edit" element={<EditBoard />} />
                  <Route path="boards/:board/share" element={<Share />} />
                  {viewRoutes("rooms", APP_VIEWS.rooms, <RoomsPage />)}
                  <Route path="rooms/+new" element={<EditRoomKind />} />
                  <Route path="rooms/:key" element={<EditRoomKind />} />
                  <Route path="rooms/ladders/+new" element={<EditLadder />} />
                  <Route path="rooms/ladders/:key" element={<EditLadder />} />
                  <Route path="rooms/match/:room" element={<MatchPage />} />
                  <Route path="tournaments" element={<TournamentsPage />} />
                  <Route path="tournaments/+new" element={<EditTournament />} />
                  <Route path="tournaments/:key" element={<EditTournament />} />
                  <Route path="tournaments/run/:id" element={<EditionPage />} />
                  <Route path="tournaments/run/:id/:match" element={<CupMatchPage />} />
                  {viewRoutes("rewards", APP_VIEWS.rewards, <Rewards />)}
                  <Route path="rewards/+new" element={<NewReward />} />
                  <Route path="rewards/+templates" element={<Templates />} />
                  <Route path="rewards/+simulate" element={<Simulator />} />
                  <Route path="rewards/:kind/+new" element={<EditReward />} />
                  <Route path="rewards/:kind/:key" element={<EditReward />} />
                  <Route path="config" element={<Config />} />
                  <Route path="config/+new" element={<EditValue />} />
                  {/* No value can have this key either. */}
                  <Route path="config/+tests" element={<Tests />} />
                  <Route path="config/+tests/+new" element={<EditTest />} />
                  <Route path="config/+tests/:key" element={<EditTest />} />
                  <Route path="config/:key" element={<EditValue />} />
                  <Route path="items" element={<Items />} />
                  <Route path="items/+new" element={<EditItem />} />
                  <Route path="items/:key" element={<EditItem />} />
                  <Route path="gift-codes" element={<GiftCodesPage />} />
                  <Route path="gift-codes/+new" element={<EditGiftCodes />} />
                  <Route path="gift-codes/:batch" element={<EditGiftCodes />} />
                  <Route path="players" element={<Players />} />
                  {viewRoutes("analytics", APP_VIEWS.analytics, <Analytics />)}
                  <Route path="players/teams" element={<Teams />} />
                  <Route path="players/segments" element={<SegmentList />} />
                  <Route path="players/segments/+new" element={<EditSegment />} />
                  <Route path="players/segments/:key" element={<EditSegment />} />
                  <Route path="players/segments/:key/players" element={<SegmentPlayers />} />
                  <Route path="feedback" element={<Feedback />} />
                  {viewRoutes("purchases", APP_VIEWS.purchases, <Purchases />)}
                  <Route path="purchases/+new" element={<EditProduct />} />
                  <Route path="purchases/:key" element={<EditProduct />} />
                  {viewRoutes("messages", APP_VIEWS.messages, <Messages />)}
                  <Route path="messages/+new" element={<EditNews />} />
                  <Route path="messages/+send" element={<SendMessage />} />
                  <Route path="messages/text/+new" element={<EditText />} />
                  <Route path="messages/text/:key" element={<EditText />} />
                  <Route path="messages/:news" element={<EditNews />} />
                  {viewRoutes("push", APP_VIEWS.push, <Push />)}
                  <Route path="crashes" element={<Crashes />} />
                  <Route path="crashes/:crash" element={<Crash />} />
                  {viewRoutes("creations", APP_VIEWS.creations, <Creations />)}
                  <Route path="creations/:code" element={<OneCreation />} />
                  <Route path="events" element={<Events />} />
                  {viewRoutes("keys", APP_VIEWS.keys, <Keys />)}
                  {viewRoutes("settings", APP_VIEWS.settings, <Settings />)}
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
