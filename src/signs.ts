/*
 * One sign for each thing and each action, by the name of its file in src/icons. The app, the desk, the docs and the home page take it from here,
 * so that a person finds a thing by its sign everywhere. test/signs.test.ts holds the list against the files.
 */
export const SIGN = {
  board: "ranking",
  rewards: "trophy",
  achievement: "medal",
  quest: "flag-banner", // It has dates, or it starts again.
  shared: "handshake", // One for all players.
  friends: "handshake",
  online: "browser", // The game is open there now.
  invite: "paper-plane-tilt", // To play, or with a link. Also groups and player cards together with it.
  streak: "flame",
  freeze: "snowflake",
  currency: "coins",
  level: "stairs",
  league: "shield-star",
  item: "treasure-chest", // What players own, and a bundle of it.
  giftCode: "ticket",
  counter: "gauge",
  rule: "lightning",
  config: "toggle-right", // Live config.
  test: "arrows-split", // An A/B test. Our own drawing.
  crash: "bug",
  errors: "bug", // Those of a copy, on the desk.
  version: "download-simple", // Of the game: players get a newer one.
  room: "joystick", // A live match, and the kinds of it.
  ladder: "ladder", // Ratings from matches. Our own drawing.
  tournament: "bracket", // Our own drawing. A trophy is for rewards.
  secret: "eye-slash",
  locked: "lock-simple",
  gives: "gift",
  event: "pulse",
  player: "user",
  players: "users", // And people.
  team: "users-three",
  guest: "ghost",
  passkey: "fingerprint",
  hidden: "eye-slash",
  unusual: "flag", // A score that a person should look at.
  waiting: "clock", // A score that waits for a yes.
  key: "key", // And one that opens everything.
  signingKey: "key", // A game signs its scores with it.
  sendKey: "arrow-up", // A secret key that only sends.
  readKey: "eye",
  license: "key", // The owner pastes it as one.
  webhook: "webhooks-logo",
  rulesModule: "code", // The developer's own rules, which run in the copy.
  app: "squares-four",
  appSettings: "sliders",
  testApp: "flask",
  simulate: "chart-line",
  stats: "chart-line-up",
  studio: "buildings",
  studioSettings: "gear-six",
  owner: "crown",
  admin: "user-gear",
  member: "user",
  viewer: "eye",
  account: "user-circle",
  browser: "browser", // Also a page on the web, and a person who is signed in there.
  agent: "robot",
  country: "globe", // Our own drawing, in the manner of the others. Also a game on the web.
  dates: "calendar-blank",
  clock: "clock",
  share: "code",
  card: "cards",
  logo: "image-square",
  profile: "storefront", // What an app shows of itself, and the directory shows these.
  directory: "storefront",
  docs: "book-open",
  import: "upload-simple",
  export: "download-simple",
  google: "user-circle", // Players sign in with it, inside a game. No logo of theirs, as for Steam below.
  apple: "user-circle",
  signIn: "user-circle", // Also the accounts of players.
  signInPage: "browser", // The page of a copy where players sign in.
  moveCode: "arrow-right", // A code that takes a player from the game to another device.
  steam: "user-circle", // Any way to sign in. The set has no logo of theirs, and we draw none.
  email: "envelope-simple",
  feedback: "envelope-simple", // What players write to the developer.
  message: "chat-text", // What the developer writes to players: messages and news.
  push: "bell", // It rings on a phone or in a browser.
  limit: "chart-bar",
  check: "magnifying-glass", // An AI check looks at it.
  audit: "scroll",
  desk: "toolbox",
  purchase: "shopping-bag", // What a player bought at Apple or Google, and the products.
  creation: "puzzle-piece", // What a player built for others, such as a level. Also a puzzle game, on the website.
  // Only on the desk, so their files are in src/ops/icons.
  overview: "house",
  cost: "receipt",
  backup: "hard-drives",
  // Only in the docs, in site/icons.
  call: "brackets-curly",
  unity: "cube", // Our own drawings, both.
  godot: "gamepad",
  // Only on the website, in site/icons too.
  deploy: "upload-simple", // No cloud: beside the name of Cloudflare it would pass for their logo.
  cloud: "cloud", // Somebody's own Cloudflare account.
  why: "lightbulb",
  puzzle: "puzzle-piece", // Its file is with those of the app.
  arcade: "joystick", // As a room, so its file is in src/icons.
  learning: "graduation-cap",
  turn: "dice-five", // A game in turns, such as a board game.
  party: "hands-clapping",
  progress: "kanban", // What we work on: the public board. Our own drawing.
  // What a person does.
  add: "plus",
  done: "check-circle",
  change: "pencil-simple",
  delete: "trash",
  stop: "prohibit",
  again: "arrows-clockwise",
  leave: "sign-out",
  warning: "warning-circle",
  find: "magnifying-glass",
} as const;
export type Thing = keyof typeof SIGN;

/** An achievement, or what a goal is besides: one for a team or for everybody, or a quest. */
export const signOfGoal = (goal: { for?: string; starts?: unknown; ends?: unknown; resets?: string }) =>
  goal.for === "team" ? SIGN.team : (goal.for ?? "player") !== "player" ? SIGN.shared : goal.starts || goal.ends || (goal.resets ?? "never") !== "never" ? SIGN.quest : SIGN.achievement;
