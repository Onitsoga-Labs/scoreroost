/*
 * The pages of the app by their pattern, for a report of a page that broke. The address itself has ids in it and never goes out.
 * The browser sends one of these names, and the Worker takes no other. test/alerts.test.ts holds them against the routes of src/main.tsx.
 */

const APP = ["", "/boards", "/boards/+new", "/boards/:board", "/boards/:board/edit", "/boards/:board/share", "/rooms", "/rooms/+new", "/rooms/+kinds", "/rooms/+ladders", "/rooms/+module", "/rooms/:key", "/rooms/ladders/+new", "/rooms/ladders/:key", "/rooms/match/:room", "/tournaments", "/tournaments/+new", "/tournaments/:key", "/tournaments/run/:id", "/tournaments/run/:id/:match", "/rewards", "/rewards/+new", "/rewards/+templates", "/rewards/+simulate", "/rewards/:view", "/rewards/:kind/+new", "/rewards/:kind/:key", "/config", "/config/+new", "/config/+tests", "/config/+tests/+new", "/config/+tests/:key", "/config/:key", "/items", "/items/+new", "/items/:key", "/gift-codes", "/gift-codes/+new", "/gift-codes/:batch", "/players", "/analytics", "/analytics/:view", "/players/teams", "/players/segments", "/players/segments/+new", "/players/segments/:key", "/players/segments/:key/players", "/feedback", "/purchases", "/purchases/+new", "/purchases/+products", "/purchases/+settings", "/purchases/:key", "/messages", "/messages/+new", "/messages/+texts", "/messages/+settings", "/messages/+send", "/messages/text/+new", "/messages/text/:key", "/messages/:news", "/push", "/push/:view", "/crashes", "/crashes/:crash", "/creations", "/creations/+settings", "/creations/:code", "/events", "/keys", "/keys/:view", "/settings", "/settings/:view"];
const STUDIO = ["", "/people", "/agents", "/changes", "/settings", "/settings/:view"];
/** A fixed name stands before the pattern that would match it too. The desk is one name: what it has is nobody's business. */
export const PAGE_NAMES = ["/signin", "/connect", "/app", "/app/s/+new", ...STUDIO.map((page) => `/app/s/:studio${page}`), "/app/account", ...APP.map((page) => `/app/:app${page}`), "/ops/*", "other"];

const LIKE = PAGE_NAMES.map((name) => [name, new RegExp(`^${name.replace(/\+/g, "\\+").replace("/*", "(/.*)?").replace(/:\w+/g, "[^/]+")}/?$`)] as const);
/** The name of the page at this path. */
export const pageOf = (path: string) => LIKE.find(([, like]) => like.test(path))?.[0] ?? "other";
