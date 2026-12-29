import type { Thing } from "./signs";

/* The views of the long pages. Each has an address of its own under its page, and the first one is the page itself. The page, the search and the routes read them here. */

/** `at`: the end of its address. A `+` stands before it where the key of something else can stand in its place. `also`: other words for the search, which are not shown. */
export type View = { at: string; label: string; sign: Thing; also: string };
const view = (at: string, label: string, sign: Thing, also: string): View => ({ at, label, sign, also });

/** The pages of one app that have views, by the end of their address. */
export const APP_VIEWS = {
  settings: [
    view("", "General", "app", "name rename logo banner id test app"),
    view("features", "All features", "appSettings", "features list what is on off turn on enable switches"),
    view("profile", "Game profile", "profile", "public profile public page game list directory screenshots categories platforms store links"),
    view("names", "Names and guests", "player", "nickname username blocked words quiet guests"),
    view("players", "Friends, teams and saves", "players", "what players can do scores without a server friends online status teams saves feedback switches platforms unique visitors other games"),
    view("social", "Invites, groups and cards", "invite", "invite links groups player cards recent players"),
    view("accounts", "Player accounts", "signIn", "sign-in page login email code google apple redirect return address"),
    view("steam", "Steam", "steam", "steamworks sync scores achievements"),
    view("checks", "AI checks", "check", "moderation names pictures texts wording"),
    view("versions", "Game versions", "version", "oldest version update force"),
    view("privacy", "Privacy", "locked", "notice policy gdpr consent banner children text how long data stays"),
    view("limits", "Spending limits", "limit", "cost money budget cloudflare quota"),
    view("data", "Data and deletion", "export", "export download backup delete app"),
  ],
  rewards: [
    view("", "Overview", "rewards", "all try play"),
    view("goals", "Achievements and quests", "achievement", "badges goals daily draw"),
    view("streaks", "Streaks", "streak", "freeze days"),
    view("currencies", "Currencies", "currency", "points coins xp levels"),
    view("leagues", "Leagues", "league", "tiers promotion"),
    view("counters", "Counters", "counter", "energy lives totals"),
    view("rules", "Rules", "rule", "condition"),
  ],
  analytics: [
    view("", "At a glance", "stats", "active new returning"),
    view("coming-back", "Coming back", "players", "retention new returning"),
    view("actions", "Actions and goals", "event", "what players do actions goals funnel stop quit"),
    view("opens", "Opens", "browser", "how often opened unique visitors countries platforms code"),
    view("online", "Online now", "online", "online status"),
  ],
  keys: [
    view("", "Secret keys", "key", "server token rotate revoke"),
    view("public", "Public keys", "share", "game browser read cors"),
    view("signing", "Signing keys", "signingKey", "signature signed scores hmac"),
    view("webhooks", "Webhooks", "webhook", "address events messages secret"),
  ],
  rooms: [
    view("", "Matches", "room", "live now last 7 days"),
    view("+kinds", "Room kinds", "appSettings", "referee players"),
    view("+ladders", "Ladders", "ladder", "rating elo"),
    view("+module", "Your module", "rulesModule", "javascript rules file module rooms kinds"),
  ],
  purchases: [
    view("", "Purchases", "purchase", "last bought refunded"),
    view("+products", "Products", "item", "in-app price store"),
    view("+settings", "Settings", "appSettings", "on off service account"),
  ],
  messages: [
    view("", "News", "message", "announcement"),
    view("+texts", "Sent by the app", "again", "template text moments"),
    view("+settings", "Settings", "appSettings", "on off languages"),
  ],
  push: [
    view("", "Overview", "stats", "last 30 days rang sent failed"),
    view("test", "Try it", "testApp", "ring your own device"),
    view("settings", "Settings", "appSettings", "on off quiet hours"),
  ],
  creations: [
    view("", "Creations", "creation", "levels reported"),
    view("+settings", "Settings", "appSettings", "on off reports"),
  ],
} satisfies Record<string, View[]>;

/** The pages of a studio that have views. */
export const STUDIO_VIEWS = {
  settings: [
    view("", "General", "studio", "name logo viewers apps people"),
    view("sign-in", "Players sign in with", "signIn", "google apple game center play games steam client id"),
    view("push", "Push keys", "push", "apns firebase fcm browser"),
    view("limits", "Spending limits", "limit", "cost money"),
    view("data", "Your data", "export", "export download export key"),
    view("owner", "Owner and deletion", "owner", "hand over leave delete"),
  ],
} satisfies Record<string, View[]>;

/** The pages of the desk that have views. */
export const DESK_VIEWS = {
  settings: [
    view("", "This copy", "studio", "your name contact who gets in"),
    view("mail", "Email and alerts", "email", "sender alerts address test mail"),
    view("switches", "Switches", "appSettings", "new data writes agents pictures studios without an owner game list"),
    view("end", "End of the service", "clock", "last day"),
  ],
  limits: [
    view("", "Limits", "limit", "budget this copy"),
    view("plan", "Plan and warnings", "cost", "cloudflare plan free paid shares backups"),
    view("stop", "Stop all writes", "stop", "stop everything emergency new data intake"),
  ],
  errors: [
    view("", "Errors", "errors", "by cause by the hour"),
    view("jobs", "Jobs", "clock", "backup clean up"),
  ],
} satisfies Record<string, View[]>;
