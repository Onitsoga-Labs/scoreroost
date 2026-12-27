/*
 * The pages of the app by their pattern, for a report of a page that broke. The address itself has ids in it and never goes out.
 * The browser sends one of these names, and the Worker takes no other. test/alerts.test.ts holds them against the routes of src/main.tsx.
 */

const APP = ["", "/boards", "/boards/+new", "/boards/:board", "/boards/:board/edit", "/boards/:board/share", "/rewards", "/rewards/+new", "/rewards/+templates", "/rewards/+simulate", "/rewards/:kind/+new", "/rewards/:kind/:key", "/config", "/config/+new", "/config/:key", "/players", "/analytics", "/players/teams", "/players/segments", "/players/segments/+new", "/players/segments/:key", "/feedback", "/events", "/keys", "/settings", "/settings/profile"];
const STUDIO = ["", "/people", "/agents", "/changes", "/settings"];
/** A fixed name stands before the pattern that would match it too. The desk is one name: what it has is nobody's business. */
export const PAGE_NAMES = ["/signin", "/connect", "/invite", "/app", "/app/s/+new", ...STUDIO.map((page) => `/app/s/:studio${page}`), "/app/account", ...APP.map((page) => `/app/:app${page}`), "/ops/*", "other"];

const LIKE = PAGE_NAMES.map((name) => [name, new RegExp(`^${name.replace(/\+/g, "\\+").replace("/*", "(/.*)?").replace(/:\w+/g, "[^/]+")}/?$`)] as const);
/** The name of the page at this path. */
export const pageOf = (path: string) => LIKE.find(([, like]) => like.test(path))?.[0] ?? "other";
