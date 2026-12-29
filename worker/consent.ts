import type { FeatureNeed } from "./contract";
import { FEEDBACK_DAYS, REFUSED_NAME_DAYS } from "./end-dates";
import { CRASH_DAYS, PROOFS, RECENT } from "./numbers";
import { SIGNED_IN_DAYS } from "./sign-in-words";

/**
 * What each feature needs towards players: a yes first, a way to say no, a sentence in the privacy notice, or nothing. This is the one list.
 * The switches, the docs, the schemas, the answers of a save and the MCP server read it, so no text stands twice. A new feature with player data adds its line
 * here in the same change: test/consent.test.ts fails for a setting, or a call of a game, without one. Nothing of the engine is imported here, because the pages use this too.
 * No text here says that something is allowed. It says what we know of, and `open` what a lawyer has to confirm.
 */

/** What a save sends, or what is saved, as far as this list reads it. */
export type Read = {
  complete?: boolean;
  boards?: { key: string; public?: boolean; unchecked?: boolean; archived?: boolean; unusual?: number | null; proof?: boolean }[];
  streaks?: { key: string; unchecked?: boolean; off?: boolean }[];
  goals?: { key: string; unchecked?: boolean; off?: boolean }[];
  leagues?: { key: string; public?: boolean; off?: boolean }[];
  segments?: { key: string; off?: boolean }[];
  rules?: { key: string; off?: boolean; do: { app?: string }[] }[];
  studio_from?: string[];
  names?: boolean | object | null;
  checks?: { names?: boolean; feedback?: boolean; calls?: boolean; country?: boolean; unseen?: boolean };
  feedback?: boolean;
  friends?: "codes" | "open" | null;
  online?: boolean;
  show_platforms?: boolean;
  unique_visitors?: boolean;
  sign_in?: { email?: boolean; page?: object | null };
  saves?: object | null;
  items?: { key: string; off?: boolean }[];
  item_use?: { show?: boolean } | null;
  purchases?: object | null;
  messages?: { push?: object | null } | null;
  invites?: object | null;
  invite_links?: object | null;
  groups?: { key: string; open?: boolean; off?: boolean }[];
  player_cards?: { numbers?: string[] } | null;
  recent_players?: boolean | { days?: number } | null;
  crashes?: boolean;
  experiments?: { key: string; off?: boolean }[];
  game_versions?: object | null;
  creations?: { show?: string } | null;
  rooms?: { key: string; off?: boolean; matchmaking?: object | null; stand_ins?: object | null }[];
  module_rooms?: { key: string; off?: boolean }[];
  ladders?: { key: string; off?: boolean }[];
  tournaments?: { key: string; off?: boolean; public?: boolean }[];
  steam_sync?: boolean; // Whether the app is connected with Steam. No setting: worker/app-object/steam.ts.
};
type Line = {
  name: string;
  needs: "ask" | "object" | "notice" | "nothing";
  who: string; // Whose yes, no or notice.
  why: string;
  todo: string; // What the developer does.
  docs: string; // A page of the docs.
  notice?: string; // The sentence for players. Square brackets are for the developer.
  open?: string; // What a lawyer has to confirm.
  told: "always" | "setup" | "app" | "tick" | "team"; // How the ready text of a notice learns that a feature is used: from nothing, the setup, the app's webhooks and ways to sign in, or a box that the developer ticks. `team`: not about players, so never in it.
  on?: (setup: Read) => string[]; // What a setup turns on: "on", or a kind and a key, because a second public board is a new thing to tell about.
  calls?: string[]; // The calls that a game makes for it, as in CALLS of worker/which-key.ts.
  person?: true; // An agent asks its person first, although no player has to be asked.
  children?: string; // An app made for children cannot have it. The words for a sentence.
};

/** The other apps that a setup names: in the `act` of a rule, and in `studio_from`. */
export const appsNamed = ({ rules = [], studio_from = [] }: { rules?: { do: { app?: string }[] }[]; studio_from?: string[] }) => [...new Set([...rules.flatMap((rule) => rule.do.flatMap(({ app }) => app ?? [])), ...studio_from])];

const on = (is: unknown) => (is ? ["on"] : []);
const PLAYERS = "Every player.";

export const NEEDS = {
  unique_visitors: {
    name: "Unique visitors",
    needs: "ask",
    who: "Everybody who opens your web game.",
    why: "The browser keeps the day it was last counted, only for your statistics. The law in the EU and in other places asks for a yes before that.",
    todo: "Add a question to your web game that names this, and call countOpen(true) only after a yes. In a frame, as on a game portal, it counts nobody.",
    notice: "If you say yes, your browser keeps the day it was last counted. We learn only that it's your first visit today or this month. You can take the yes back at any time.",
    docs: "/docs/privacy#unique-visitors",
    told: "setup",
    children: "unique visitors",
    on: ({ unique_visitors }) => on(unique_visitors),
  },
  opens: {
    name: "Opens that the game sends",
    needs: "ask",
    who: "Everybody who opens your game.",
    why: "This call only serves your statistics.",
    todo: "Ask in the game first, and send the open only after a yes. The game works the same after a no. The same yes covers the call that says a push was opened.",
    notice: "If you say yes, we count how often the game is opened, by day, country, platform and store. We don't store who opened it.",
    open: "The law isn't clear for a call without an ID, so asking is the safe way.",
    docs: "/docs/privacy#ask",
    told: "tick",
    children: "opens that the game sends",
    calls: ["POST /v1/public/:key/opens", "POST /v1/public/:key/push/opened"],
  },
  studio: {
    name: "Actions that count in another game",
    needs: "ask",
    who: "Each player, in both games.",
    why: "What a player does in one of your games then reaches another one.",
    todo: "Ask in both games, and send each answer with `PUT /v1/players/:id/studio`. Without both, nothing is delivered.",
    notice: "If you say yes, what you do in one of our games also counts in the other. You can take the yes back at any time.",
    docs: "/docs/studio",
    told: "setup",
    children: "actions from or for another game",
    on: ({ rules = [], studio_from = [] }) => [...appsNamed({ rules: rules.filter(({ off }) => !off) }).map((app) => `to ${app}`), ...studio_from.map((app) => `from ${app}`)],
  },
  game_center: {
    name: "Game Center, Play Games and Steam at the start",
    needs: "ask",
    who: "Every player who is signed in there.",
    why: "The game would send their ID at the start, without a press.",
    todo: "Ask once before the game reads the ID, keep the answer, and have a switch in the settings that turns it off again.",
    notice: "If you say yes, we use your Game Center, Play Games or Steam ID to save your scores.",
    open: "Whether being signed in there is already a request for an account in your game, and whether Apple's agreement allows a Game Center ID to be kept in your copy at Cloudflare.",
    docs: "/docs/sign-in",
    told: "tick",
    calls: ["POST /v1/public/:key/sign-in"],
  },
  reminders: {
    name: "Reminders that you send",
    needs: "ask",
    who: "Every player who would get one.",
    why: "A webhook can lead to a push message or an email. The webhook alone needs no question.",
    todo: "Will you send a push message or an email because of this? Then ask the player first.",
    notice: "We send reminders only if you turned them on. You can stop them at any time.",
    docs: "/docs/webhooks",
    told: "tick",
  },
  boards: {
    name: "Public boards and leagues",
    needs: "object",
    who: "Every player on the board or in the league.",
    why: "Anybody can then see a player's place, score and public name. A made-up name is still personal data.",
    todo: "Say it in your notice. Give players a switch in the game that hides them, with `PUT /v1/public/:key/player/hidden`. A game with its own server sends the player's choice with `PUT /v1/players/:id/hidden` and `by_player: true`.",
    notice: "Your place, score and public name are shown on public leaderboards. You can hide yourself from them at any time.",
    open: "Which legal ground fits, and if hiding is enough.",
    docs: "/docs/fair-play",
    told: "setup",
    on: ({ boards = [], leagues = [] }) => [...boards.flatMap((one) => (one.public ? [`board ${one.key}`] : [])), ...leagues.flatMap((one) => (one.public && !one.off ? [`league ${one.key}`] : []))],
    calls: ["PUT /v1/public/:key/player/hidden"],
  },
  unusual_scores: {
    name: "Marks on unusual scores",
    needs: "notice",
    who: "Every player on a board that has it on.",
    why: "Your copy compares each new score with the others on the board, and marks one that is far better than usual. The mark is about a player, so it is personal data.",
    todo: "Say it in your notice. A mark is a sign and no proof, so let a person look before you remove a score or hide a player. Never ban by the mark alone.",
    notice: "We compare scores to find ones that are far better than usual, to keep the leaderboards fair. A person looks at a marked score before anything happens to it. A mark is deleted after 30 days at the latest.",
    open: "Which legal ground fits.",
    docs: "/docs/fair-play",
    told: "setup",
    children: "marks on unusual scores",
    on: ({ boards = [] }) => boards.flatMap((one) => (one.unusual && !one.archived ? [`board ${one.key}`] : [])),
  },
  score_proofs: {
    name: "Scores that your server checks",
    needs: "notice",
    who: "Every player who sends a score to such a board.",
    why: "The game sends a recording of the round, and your server looks at it.",
    todo: "Say it in your notice. Put only the moves and the seed of the round in it: no names, no chat and no details of the device. If your server keeps a copy, delete it when the score is checked.",
    notice: `When you send a score, the game also sends a recording of that round, such as your moves. We use it to check the score. It's deleted when the score is checked, or after ${PROOFS.days} days at the latest.`,
    docs: "/docs/no-server#proofs",
    told: "setup",
    children: "score proofs",
    on: ({ boards = [] }) => boards.flatMap((one) => (one.proof && !one.archived ? [`board ${one.key}`] : [])),
  },
  segments: {
    name: "Player segments",
    needs: "object",
    who: PLAYERS,
    why: "Sorting players into groups by what they do is profiling.",
    todo: "Say it in your notice, and show the no when the game first starts. Send `segments: false` with the first event of a player who says no. Never set a price or a ban by segment alone.",
    notice: "We sort players into groups by what they do in the game, to choose what the game shows them. You can say no.",
    open: "Which legal ground fits.",
    docs: "/docs/rules#segments",
    told: "setup",
    children: "player segments",
    on: ({ segments = [] }) => segments.flatMap((one) => (one.off ? [] : [`segment ${one.key}`])),
    calls: ["PUT /v1/public/:key/player/segments"],
  },
  names: {
    name: "Public names of players and teams",
    needs: "notice",
    who: "Every player with a name.",
    why: "Whoever can see a board or a league can read the name.",
    todo: "Say it in your notice, and beside the field where a player types the name. Send only a nickname that the player chose to show, and let players remove it.",
    notice: "You can choose a public name. Everybody who sees a leaderboard can read it, sometimes with a number. Please don't use your real name. You can change it [in the game], and remove it at any time. When you change it, your last name stays reserved for you for some days. When you remove it, it is free at once. Visitors can report a name, and a person decides. If you delete your account and come back, you can choose a name 7 days after the deletion. If we refuse a name, we keep it for up to 30 days, so that it doesn't come back.",
    docs: "/docs/names",
    told: "setup",
    children: "public names of players or teams",
    // Who chooses it is a new thing to tell about.
    on: ({ names }) => (names ? ["on", ...(typeof names === "object" && "from" in names && names.from !== "server" ? [`from ${names.from}`] : [])] : []),
    calls: ["PUT /v1/public/:key/player/name", "POST /v1/public/:key/names/report", "POST /v1/players/:id/names/report"],
  },
  name_checks: {
    name: "The AI check of names",
    needs: "notice",
    who: "Every player who gets a new name.",
    why: "Cloudflare reads the text of the name with an AI model, without the player ID. It can do that outside the EU.",
    todo: "Say it in your notice, and beside the field where a player types the name. Read the names that it refuses, because it makes mistakes.",
    notice: `Cloudflare checks the text of a new name with an AI model, without your ID. It can do that outside the EU. A name that was refused is kept for up to ${REFUSED_NAME_DAYS} days, so that it doesn't come back and we can correct a mistake. A name that still waits for the check is deleted after ${REFUSED_NAME_DAYS} days.`,
    open: "How a transfer outside the EU has to be covered.",
    docs: "/docs/names",
    told: "setup",
    children: "AI checks of names",
    on: ({ checks }) => on(checks?.names),
  },
  name_country: {
    name: "The player's country in the AI check of names",
    needs: "notice",
    who: "Every player who gets a new name.",
    why: "Cloudflare's AI model also gets the name of the player's country, and judges the name for people there too. It can do that outside the EU.",
    todo: "Say it in your notice, and beside the field where a player types the name. If your server sends names, send only the player's country, never a place or an IP address.",
    notice: "With the text of a new name, Cloudflare's AI model gets the country you connect from, or the one we have for you, to understand the name better. We keep the country only until the name is checked, and for up to 30 days at most.",
    open: "How a transfer outside the EU has to be covered.",
    docs: "/docs/names#country",
    told: "setup",
    children: "the player's country in AI checks of names",
    on: ({ checks }) => on(checks?.names && checks.country), // Alone it does nothing.
  },
  feedback: {
    name: "Feedback from players",
    needs: "notice",
    who: "Every player who writes one.",
    why: "You get to read what a player wrote, and it can hold anything.",
    todo: "Say it in your notice, above the Send button. No tick box is needed, as far as we know.",
    notice: `Only we read your message. It's deleted after [${FEEDBACK_DAYS.sent}] days at the latest, and you can delete it sooner. [If you answer: We can answer you once, in the game.]`,
    docs: "/docs/feedback",
    told: "setup",
    children: "player feedback",
    on: ({ feedback }) => on(feedback),
    calls: ["POST /v1/public/:key/feedback", "DELETE /v1/public/:key/feedback/:feedback"],
  },
  friends: {
    name: "Friends",
    needs: "notice",
    who: "Every player who has friends or followers.",
    why: "A friend or a follower sees a player's name, look and scores, and you can read who is friends with whom.",
    todo: "Say it in your notice. Both sides have to agree to a friendship, so no other question is needed, as far as we know. Leave requests and followers off until the player turns them on, and never read the contacts on the phone.",
    notice: "Your friends see your name and scores, and so do players who follow you if you allow it. [If your game says it: Your friends can hear that you passed their score, some hours later.] We can see who your friends are. You can remove or block anyone at any time.",
    docs: "/docs/friends",
    told: "setup",
    children: "friends",
    on: ({ friends }) => (friends === "open" ? ["codes", "open"] : friends ? ["codes"] : []),
    calls: ["POST /v1/public/:key/friend-code", "POST /v1/public/:key/friends", "PUT /v1/public/:key/friends", "PUT /v1/public/:key/friends/:other", "DELETE /v1/public/:key/friends/:other"],
  },
  online: {
    name: "Online status",
    needs: "ask",
    who: "Every player who lets friends see when they're online.",
    why: "Friends see that somebody is playing right now. It says something about a person's day, and the game keeps a connection open for it.",
    todo: "Ask in the game first, and send `show_online` as `true` only after a yes. Say that friends see it, and that you can see it too. Put the switch where the player sees their friends, and open the connection only while it's on.",
    notice: "If you turn it on, friends who turned it on too can see whether you're online. We can see it too while you're online. We keep no record of when you were online. A friend can still write down what they see. You can turn it off at any time.",
    open: "Whether a yes to this is enough for the open connection, or the question has to name it.",
    docs: "/docs/online",
    told: "setup",
    children: "online status",
    on: ({ friends, online }) => on(friends && online),
    calls: ["GET /v1/public/:key/online/connect"],
  },
  steam_sync: {
    name: "Scores and achievements on Steam",
    needs: "ask",
    who: "Every player whose scores you send to Steam.",
    why: "Your copy then stores the player's SteamID as it is, and sends it to Valve with scores and achievements. Everybody can see them on Steam under the player's name there.",
    todo: "Ask in the game first, and send `steam_sync` as `true` with the Steam sign-in only after a yes. Show the switch in the settings of the game with `GET /v1/public/:key/player/steam`, and turn it off with `DELETE`. The game works the same after a no.",
    notice: "If you say yes, we store your SteamID and send your scores and achievements to Valve, the company behind Steam. Everybody can see them there under your Steam name. You can take the yes back at any time. We then delete your SteamID here and ask Steam to remove your scores. We keep the SteamID for up to 2 days while we ask. Achievements that you unlocked on Steam stay there.",
    open: "Which role Valve has for this data, and how a transfer outside the EU has to be covered.",
    docs: "/docs/steam",
    told: "app",
    person: true,
    children: "scores on another game platform", // Without the name, because sales pages show this sentence.
    on: ({ steam_sync }) => on(steam_sync),
    calls: ["DELETE /v1/public/:key/player/steam"],
  },
  feedback_checks: {
    name: "The AI check of feedback",
    needs: "notice",
    who: "Every player who writes a message.",
    why: "Cloudflare reads the text of the message with an AI model, without the player ID. It can do that outside the EU.",
    todo: "Say it in your notice, above the Send button. The mark is a guess, so look at marked messages too before you delete them.",
    notice: "Cloudflare checks the text of your message with an AI model, without your ID, and marks what looks rude or like spam. It can do that outside the EU. A person decides what happens to your message.",
    open: "How a transfer outside the EU has to be covered.",
    docs: "/docs/checks",
    told: "setup",
    children: "AI checks of feedback",
    on: ({ checks }) => on(checks?.feedback),
  },
  sent_checks: {
    name: "Texts and pictures that you send to be checked",
    needs: "notice",
    who: "Every player whose text or picture you send. If `show` of creations is `after_check`, also every player who publishes one, for its title.",
    why: "Cloudflare looks at the text, the picture or the title of a creation with an AI model. It can do that outside the EU. Your copy doesn't store what you send to be checked, and it keeps a creation until that is deleted.",
    todo: "Say it in your notice, and beside the button that uploads the picture, saves the text or publishes the creation. Send only what other players would see, and no names, player IDs or private messages. Let a person decide about a player.",
    notice: "Cloudflare checks [avatars, profile texts and titles of levels] with an AI model before other players see them. It can do that outside the EU. You can ask us to have a person look at the result.",
    open: "How a transfer outside the EU has to be covered.",
    docs: "/docs/checks#send",
    told: "setup",
    children: "AI checks of texts or pictures",
    on: ({ checks, creations }) => on(checks?.calls || creations?.show === "after_check"), // The title of a creation goes the same way.
  },
  upload_checks: {
    name: "The AI check of uploaded pictures",
    needs: "notice",
    who: "The people who upload a logo, an icon, a banner or a screenshot in your copy.",
    why: "If you turn it on, on the admin page of the copy, Cloudflare looks at each new picture with an AI model. It can do that outside the EU. Pictures of players aren't part of it.",
    todo: "Say it in the notice of whoever runs the copy.",
    docs: "/docs/checks#uploads",
    told: "setup",
  },
  saves: {
    name: "Game saves",
    needs: "notice",
    who: PLAYERS,
    why: "The progress of a player leaves the device.",
    todo: "Say it in your notice, and show players that it happens. Put no device details and nothing for statistics into a save.",
    notice: "Your progress is saved online, so that you can go on after a lost device. You can delete it at any time. A deleted save can stay in backups for up to 30 days, and longer if a new backup can't be made or a restore hasn't finished.",
    docs: "/docs/saves",
    told: "setup",
    children: "game saves",
    on: ({ saves }) => on(saves),
    calls: ["PUT /v1/public/:key/saves/:slot", "DELETE /v1/public/:key/saves/:slot"],
  },
  server_opens: {
    name: "Opens that your server counts",
    needs: "notice",
    who: "Everybody who opens your game.",
    why: "Your server counts a request that the game makes anyway.",
    todo: "Say it in your notice. An extra call from the game, only to count, needs the question again.",
    notice: "We count how often the game is opened, by day, country and platform.",
    docs: "/docs/stats",
    told: "tick",
  },
  sign_in: {
    name: "Sign-in after a press",
    needs: "notice",
    who: "Every player who signs in.",
    why: "We keep which of Google, Apple, Game Center, Play Games or Steam it was, and an ID made from theirs, and no name, email address or picture.",
    todo: `Say it in your notice. Load the scripts of Google and Apple only after a press, or every visitor contacts them. Say beside the button that players stay signed in for ${SIGNED_IN_DAYS} days.`,
    notice: `If you sign in with [Google, Apple or Steam], they learn that you use this game. We keep which one it was and an ID made from theirs, and no name, email address or picture. If you join two of them, we also keep that they're both yours. The game keeps a secret key for ${SIGNED_IN_DAYS} days. The same ID counts in all our games.`,
    open: "Whether the press is enough for what Google does with its own cookies.",
    docs: "/docs/sign-in",
    told: "app",
    children: "sign-in for players",
    calls: ["POST /v1/public/:key/sign-in/start", "POST /v1/public/:key/sign-in", "POST /v1/public/:key/sign-in/link-code", "POST /v1/public/:key/sign-in/link", "POST /v1/public/:key/sign-in/unlink", "POST /v1/public/:key/sign-in/delete"],
  },
  email_codes: {
    name: "Sign-in with a code by email",
    needs: "notice",
    who: "Every player who types an email address to sign in, or to delete their account.",
    why: "The address is used for that one mail, and your copy doesn't store it. Cloudflare's mail log keeps it for 31 days. The player ID is a keyed hash made from it. Whoever runs the copy can test one address against that ID, so it is still personal data.",
    todo: "Say it in your notice, with the address in `privacy_url`. Show a link to the notice beside the field. Tell players that whoever holds their address can sign in as them, so they should remove an address that they give up. Turn off Email preview for your domain at Cloudflare. It starts on, and keeps each mail with its address and code for about 7 days.",
    notice: "If you sign in by email, we use your address to send you the code. We don't store the address. To limit how many mails one address gets, we keep a hash made from it until the next day at the latest. We also keep an ID made from it with a secret key, and [we, or the company that runs our server] could check one address against that ID. If you join it to another sign-in, we also keep roughly when you last used it. Cloudflare sends the mail and keeps your address and the subject in a log for 31 days. If the mail bounced or you marked it as spam, it can keep the address longer. [If the preview is on: It also keeps the sent mail for about 7 days.]",
    open: "How long Cloudflare keeps such an address, and where it handles the mail.",
    docs: "/docs/sign-in",
    told: "setup",
    person: true,
    children: "codes by email",
    on: ({ sign_in }) => on(sign_in?.email),
    calls: ["POST /v1/public/:key/sign-in/code"],
  },
  sign_in_page: {
    name: "The sign-in page",
    needs: "notice",
    who: "Every player who signs in or deletes their account on the page.",
    why: "A press on Google or Apple opens that company's own page, and Google also sends the player's email address, which is dropped. Meanwhile the browser tab keeps one entry, so that the response fits the sign-in. It holds no email address, code or secret, and is removed when the player is back or closes the tab.",
    todo: "Name the ways to sign in in your notice, and the address where players delete their account. Check the contact and every address that can open your game.",
    notice: "On our sign-in page you can use [the ways that are on]. If you choose Google or Apple, that company learns that you sign in to this game. Google also sends your email address, which we don't keep. You can delete your account at [address].",
    open: "Whether the entry in the browser tab needs a question first. The sign-in can't work without it.",
    docs: "/docs/player-accounts",
    told: "setup",
    person: true,
    children: "the sign-in page",
    on: ({ sign_in }) => on(sign_in?.page),
  },
  guest: {
    name: "A player ID and a secret on the device",
    needs: "notice",
    who: "Every guest that the game creates.",
    why: "The game keeps this ID and secret so that it knows the player again. No banner, as long as the player pressed Join. A guest created at the first start needs a yes.",
    todo: "Create the guest only after a press on Join. Say under the button that the game remembers the player on this device until they remove their scores.",
    notice: "The game keeps your player ID and a secret key on this device, so that you stay on the leaderboard. It keeps a score until it's sent, and how many days in a row you played.",
    open: "Whether the press on Join covers a secret that stays for months.",
    docs: "/docs/no-server",
    told: "tick",
    children: "boards, streaks or achievements that count what the game itself sends",
    on: ({ boards = [], streaks = [], goals = [] }) => [
      ...boards.flatMap((one) => (one.unchecked && !one.archived ? [`board ${one.key}`] : [])),
      ...streaks.flatMap((one) => (one.unchecked && !one.off ? [`streak ${one.key}`] : [])),
      ...goals.flatMap((one) => (one.unchecked && !one.off ? [`goal ${one.key}`] : [])),
    ],
    calls: [
      "POST /v1/public/:key/players", "POST /v1/public/:key/runs", "POST /v1/public/:key/events", "POST /v1/public/:key/move-code", "POST /v1/public/:key/moves", "POST /v1/public/:key/player-tokens", "DELETE /v1/public/:key/player",
    ],
  },
  passkeys: {
    name: "Passkeys",
    needs: "notice",
    who: "Every player who adds one.",
    why: "We keep a public key for the player. The fingerprint or the face stays on the device.",
    todo: "Say it in your notice, and ask for a passkey only after a press.",
    notice: "We keep a public key so that you can sign in again. Your fingerprint or face stays on your device.",
    docs: "/docs/guests",
    told: "tick",
  },
  scores: {
    name: "Scores, streaks, points, achievements, quests, counters and teams",
    needs: "notice",
    who: PLAYERS,
    why: "They are what your game runs on.",
    todo: "Say it in your notice.",
    notice: "We keep your player ID, scores and progress to run the game and its leaderboards.",
    docs: "/docs/players",
    told: "always",
  },
  stats: {
    name: "Active players, achievements, quests and action counts",
    needs: "notice",
    who: PLAYERS,
    why: "They are totals from the events that you send anyway. Nothing is added to the game for them.",
    todo: "Say it in your notice. Does the game send an action only to count it, and no reward uses it? Then ask players first.",
    notice: "We count how many people play and come back, and which achievements and quests they reach. We use totals only.",
    open: "Whether scores that were sent for the game can also be used for statistics.",
    docs: "/docs/stats",
    told: "always",
  },
  sources: {
    name: "The platform and store of a player",
    needs: "notice",
    who: "Every player whose `platform` you send with an event, a look or a score.",
    why: "Your copy stores on which platforms and from which stores each player plays, with the first and the last day. It is only for your statistics.",
    todo: "Say it in your notice. Send only what the build was made for, and never read it from the device.",
    notice: "We keep the platforms and stores that you play our game on, with the first and the last day, to see where it is played. We delete this with your player data.",
    open: "Whether a platform that comes with a score can also be used for statistics.",
    docs: "/docs/stats",
    told: "tick",
    children: "platform or store of a player",
  },
  signed_in_with: {
    name: "How a player signed in at your own server",
    needs: "notice",
    who: "Every player whose `signed_in_with` you send.",
    why: "Your copy stores with what a player signed in, such as Google Play, and since when. After a merge it also keeps a keyed hash of the old ID. That lets you find the player by the old ID.",
    todo: "Say it in your notice. Send only which way it was, and never an ID, a name or an address from there.",
    notice: "We keep with what you signed in to our game, such as Google Play, and since when. If you played without signing in before, we keep until when. We delete this with your player data.",
    docs: "/docs/guests#signed-in",
    told: "tick",
    children: "record of a sign-in at your own server",
  },
  opened: {
    name: "Players who opened the game",
    needs: "notice",
    who: "Every player whose `opened` you send, also when they did nothing else.",
    why: "Your copy stores the player's ID and the last day they opened the game, before they have a score. An extra request from the game, only to count, needs a question first. So does an ID that the game makes at the first start.",
    todo: "Send it from your server with a request that the game makes anyway. If the game makes the player's ID at the first start, ask before that, and send nothing after a no.",
    notice: "We keep an ID for you and the last day you opened the game, also before you have a score. We delete this with your player data.",
    open: "Whether a player who only opened the game can be stored without a question.",
    docs: "/docs/guests#opened",
    told: "tick",
    children: "players who only opened the game",
  },
  time_zone: {
    name: "The time zone of a player",
    needs: "notice",
    who: "Every player whose `utc_offset` you send.",
    why: "It is used to find the player's own day. It isn't stored, except for a streak with a reminder: there we store when the player's day ends, which shows their time zone, until the streak ends. Push stores the zone itself, as long as the player has push on.",
    todo: "Say it in your notice, and use it for days only.",
    notice: "The game sends your time zone, so that your day ends at your midnight. We don't keep it, except for a streak with a reminder: there we store when your day ends, which shows your time zone, until the streak ends. If you turned on push messages, we keep it as long as they are on.",
    docs: "/docs/streaks",
    told: "tick",
  },
  webhooks: {
    name: "Webhooks",
    needs: "notice",
    who: PLAYERS,
    why: "The messages hold player IDs and results.",
    todo: "Is this address another company's service? Then name it in your notice and have a contract with it.",
    notice: "[Company] receives your player ID and results for [purpose].",
    docs: "/docs/webhooks",
    told: "app",
  },
  files: {
    name: "CSV files, exports and backups",
    needs: "notice",
    who: PLAYERS,
    why: "A file that you save holds player IDs and scores, and nobody deletes it for you.",
    todo: "Give a full history an end date, and name it in your notice.",
    notice: "We keep a history of what you did in the game for [time].",
    docs: "/docs/your-data",
    told: "tick",
  },
  platforms: {
    name: "Shares of platforms for players",
    needs: "notice",
    who: "Everybody who opens your game.",
    why: "This uses your counts of opens. Those may need a yes, so the shares are only from players who said yes.",
    todo: "Add to the question about opens: other players can see how many percent play on each platform, also in their country.",
    docs: "/docs/privacy#ask",
    told: "setup",
    on: ({ show_platforms }) => on(show_platforms),
  },
  config: {
    name: "Live config",
    needs: "nothing",
    who: "Nobody.",
    why: "The values are the same for everyone, and reading them says nothing about a player.",
    todo: "Nothing to ask, while the values only run the game. A value that goes by player segment has the needs of player segments.",
    docs: "/docs/rules",
    told: "setup",
  },
  totals: {
    name: "Public totals",
    needs: "nothing",
    who: "Nobody.",
    why: "A counter that all players share names no player.",
    todo: "Nothing to ask.",
    docs: "/docs/rules",
    told: "setup",
  },
  agents: {
    name: "Agents over MCP",
    needs: "nothing",
    who: "Nobody.",
    why: "No tool gives an agent your player IDs, names or messages.",
    todo: "Nothing to ask.",
    docs: "/docs/mcp",
    told: "setup",
  },
  team_login: {
    name: "The login of your team",
    needs: "notice",
    who: "The people who sign in to your copy.",
    why: "One cookie keeps them signed in, and nothing else reads it.",
    todo: "Name who runs the copy on the ops desk, with a contact and a notice. The sign-in page and the mails then show it.",
    notice:
      "[Company, address, email] runs this copy and decides how your data is used. We keep your email address for your account, to sign you in and to send you mails about it and your studios. We ask for no password and no name. We can see your address, and so can the owners and admins of your studios. Somebody whom you add to a studio sees it too. " +
      "One cookie keeps you signed in, for up to 7 days. We keep when you signed in, what you changed and what we did to your account, for up to a year. We also keep the month of your last sign-in. [If the copy can send mail: If nobody uses your account for 24 months, we delete it, after a mail at least 30 days before. Some accounts stay, such as that of a studio's owner.] " +
      "Our servers run at Cloudflare, which handles the data for us, also your IP address at each request. We don't store your IP address. The databases with your account and their backups are stored in the EU. Requests, logs and email can be handled elsewhere. To limit how many codes one address gets, we keep a hash made from it until the next day at the latest. Cloudflare sends our mails and keeps your address and the subject in a log for 31 days. If a mail bounced or you marked it as spam, it can keep the address longer. [If the preview is on: It also keeps each sent mail for about 7 days.] [If you use Cloudflare's login: Cloudflare gets your address when you sign in and keeps its own log of sign-ins.] " +
      "You can download a copy of your data and delete your account on the account page. After a deletion, lists of changes keep a random ID of your account for up to a year, and a note with that ID stays for 60 days. If we stopped your account, a code made from your address stays for a year after the deletion, so that nobody opens a new account with it. Backups and Cloudflare's history of the database can hold older data for up to 30 days more. It can be longer if a new backup can't be made or a restore hasn't finished. " +
      "You can ask for a copy, a correction or deletion at [email]. You can also complain to your data protection authority. Legal grounds: [Your choice. Ask a lawyer.]",
    docs: "/docs/your-own-copy",
    told: "team",
  },
  // Messages.
  inbox: {
    name: "Messages in the game",
    needs: "notice",
    who: "Every player who gets a message from you.",
    why: "What you send a player is stored until it ends, with what they read and which gifts they took.",
    todo: "Say it in your notice. Let the player delete a message in the game.",
    notice: "We can send you messages in the game. You no longer see a message after it ends, 90 days after it was sent at the latest, and we delete it within a week of that. You can delete it sooner. We keep what you read and which gifts you took.",
    docs: "/docs/messages",
    told: "setup",
    on: ({ messages }) => on(messages),
    calls: ["POST /v1/public/:key/messages/read", "DELETE /v1/public/:key/messages/:message", "POST /v1/public/:key/messages/:message/take", "POST /v1/public/:key/news/:news/take"],
  },
  // Push.
  push: {
    name: "Push messages",
    needs: "ask",
    who: "Every player whose phone or browser may ring.",
    why: "The address of the device, the time zone and the language are stored, and Apple, Google or the maker of the browser gets each push. The device also has a question of its own, and that one says none of this.",
    todo: "Ask in the game before you call the device's own question. Send `yes: true` with the device only after the player agreed. Show a switch where they can stop it, and send `push` as `false` then.",
    notice:
      "If you agree, we send you push messages. For that we store an address of your device or browser that Apple, Google or the maker of your browser gave us, your time zone and your language. Apple and Google get the text of each push. The maker of a browser gets it encrypted. They can handle it outside the EU. You can stop push in the game at any time, and then we delete the address, the time zone and the language. We also delete an address that we have not seen for 90 days. If you said yes to being counted, we count how many pushes were opened, and not who opened them.",
    open: "Whether the makers of phones and browsers handle this data for you or for themselves.",
    docs: "/docs/push",
    told: "setup",
    children: "push messages",
    on: ({ messages }) => on(messages?.push),
    calls: ["PUT /v1/public/:key/push/devices", "PUT /v1/public/:key/push", "DELETE /v1/public/:key/push/devices/:device"],
  },
  news_push: {
    name: "News and reminders by push",
    needs: "ask",
    who: "Every player who agreed to push.",
    why: "News, sales and a call to come back draw a player to the game or sell something, so they take a yes of their own.",
    todo: "Ask with a second question, and never tick it before. Send `news: true` only after the player agreed.",
    notice: "If you also agree to news, we send you push messages about news, offers and events. You can stop these and keep the others.",
    open: "Whether this yes is enough for offers under the law on advertising in each country.",
    docs: "/docs/push",
    told: "setup",
    children: "news by push",
    on: ({ messages }) => on(messages?.push),
  },
  // Social.
  play_invites: {
    name: "Invites to play",
    needs: "object",
    who: "Every player who has friends.",
    why: "A friend can ask a player to play now, and the invite reaches the player. Only friends can do it.",
    todo: "Put a switch where the player sees their friends, and send `takes_invites` as `false` when they turn it off. Never show the `data` of an invite as text.",
    notice: "Your friends can invite you to play, and you can turn that off.",
    docs: "/docs/social#invites",
    told: "setup",
    children: "play invites",
    on: ({ friends, invites }) => on(friends && invites),
    calls: ["PUT /v1/public/:key/invites/:other", "POST /v1/public/:key/invites/:other/accept", "DELETE /v1/public/:key/invites/:other"],
  },
  invite_links: {
    name: "Invite links",
    needs: "object",
    who: "Every player who shares a link, and everybody who joins with one.",
    why: "Your copy keeps who came by whose link, until 30 days after they joined, and how many new players counted for each player.",
    todo: "Say it in your notice, and let the player take a link back. Let a new player type the code. If your game reads the install referrer of Google Play, do it only after the player pressed “I have an invite”: it reads something from the device.",
    notice: "When you share an invite link, we count who joined with it. The link does not show your name before somebody joins. If you install the game from Google Play through such a link, Google gets its code.",
    open: "Whether reading the install referrer after that press needs a yes.",
    docs: "/docs/social#links",
    told: "setup",
    children: "invite links",
    on: ({ invite_links }) => on(invite_links),
    calls: ["POST /v1/public/:key/invite-links", "POST /v1/public/:key/invite-links/use", "DELETE /v1/public/:key/invite-links/:code"],
  },
  groups: {
    name: "Groups on boards",
    needs: "object",
    who: "Every player who is in a group, such as a city, a school or a club.",
    why: "A group says something about a person, such as where they live. The others in it see their name and scores, and a player can choose another group and read that one too.",
    todo: "Let the player choose or leave it out, and give them a switch that sends `on` as `false`. Set the group of a school or a class from your server. Never make groups of something sensitive, such as a religion or health, and never take a city from GPS without a yes. Set `forget_days` when you don't need it for longer.",
    notice: "You can compare yourself with players in the same [city, school or club]. We keep which one you chose [and forget it 7 days after you last chose it]. Other players can see that you are in it. You can leave at any time.",
    docs: "/docs/social#groups",
    told: "setup",
    children: "groups",
    on: ({ groups = [] }) => groups.flatMap(({ key, off }) => (off ? [] : [`group ${key}`])),
    calls: ["PUT /v1/public/:key/player/groups", "PUT /v1/players/:id/groups"],
  },
  open_groups: {
    name: "Groups that anybody can see",
    needs: "object",
    who: "Every player who is in a group with `open`.",
    why: "Everybody can read the ranking of each group, also somebody who doesn't play.",
    todo: "Say it before the player chooses a group. If you open a group that players chose before, tell them first.",
    notice: "Anybody can see that you are in this group.",
    docs: "/docs/social#groups",
    told: "setup",
    on: ({ groups = [] }) => groups.flatMap(({ key, off, open }) => (off || !open ? [] : [`group ${key}`])),
    calls: ["GET /v1/public/:key/boards/:board/groups/:group"],
  },
  player_cards: {
    name: "Player cards",
    needs: "object",
    who: "Every player.",
    why: "Any player of the game can see the name, the look and what else you choose of another one, in one place.",
    todo: "Say it in your notice, and show the switch that hides a player from public boards: `PUT /v1/public/:key/player/hidden`. It takes the card away too.",
    notice: "Other players can see your [level, badges, streak and numbers]. You can hide yourself at any time.",
    docs: "/docs/social#cards",
    told: "setup",
    on: ({ player_cards }) => on(player_cards),
    calls: ["POST /v1/public/:key/player-cards", "POST /v1/player-cards"],
  },
  player_card_numbers: {
    name: "Numbers on player cards",
    needs: "object",
    who: "Every player.",
    why: "A streak or a counter on a card can tell others on which days somebody plays.",
    todo: "Show only numbers that players expect others to see. The switch that hides a player from public boards also takes the card away.",
    docs: "/docs/social#cards",
    told: "setup",
    children: "numbers on player cards",
    on: ({ player_cards }) => (player_cards?.numbers ?? []).map((name) => `number ${name}`),
  },
  recent_players: {
    name: "Recent players",
    needs: "object",
    who: "Every player who plays with others.",
    why: `People who played together see each other's name for the days that you set, ${RECENT.days.usual} unless you change it, so that they can become friends.`,
    todo: "Put a switch where the player sees the list, and send `in_recent` as `false` when they turn it off. Write your number of days into the notice, and keep it as low as your game needs.",
    notice: `For [${RECENT.days.usual} days], people you played with can see your name and ask to be friends. You can turn that off.`,
    docs: "/docs/social#recent",
    told: "setup",
    children: "recent players",
    // More days are a new thing to tell about.
    on: ({ friends, recent_players: now }) => (friends && now ? ["on", ...(typeof now === "object" && (now.days ?? 0) > RECENT.days.usual ? [`${now.days} days`] : [])] : []),
    calls: ["POST /v1/played-together"],
  },
  // Items.
  items: {
    name: "Items that players own",
    needs: "notice",
    who: PLAYERS,
    why: "What a player owns and how they got it is stored with their player ID.",
    todo: "Say it in your notice.",
    notice: "We keep what you own in the game and how you got it, with your player ID.",
    docs: "/docs/items",
    calls: ["POST /v1/public/:key/items/buy", "POST /v1/public/:key/items/use"],
    told: "setup",
    on: ({ items }) => (items ?? []).filter(({ off }) => !off).map(({ key }) => key),
  },
  gift_codes: {
    name: "Gift codes",
    needs: "notice",
    who: "Every player who redeems a code.",
    why: "It is stored which batch of codes a player used, so that each counts once.",
    todo: "Say it in your notice when you make gift codes.",
    notice: "We keep which gift codes you used, with your player ID. To limit wrong tries, we also keep a code made from your player ID until the next day at the latest.",
    docs: "/docs/items#gift-codes",
    calls: ["POST /v1/public/:key/redeem"],
    told: "tick",
  },
  worn_items: {
    name: "Worn items that others see",
    needs: "notice",
    who: PLAYERS,
    why: "Other players see on boards, among friends and in matches what somebody put on.",
    todo: "Say it in your notice, and tell players where others see it.",
    notice: "Other players can see what you wear in the game.",
    docs: "/docs/items#who",
    calls: ["PUT /v1/public/:key/worn/:slot", "PUT /v1/public/:key/worn"],
    told: "setup",
    children: "worn items that others see",
    on: ({ item_use }) => on(item_use?.show),
  },
  // Purchases.
  purchases: {
    name: "Purchases",
    needs: "notice",
    who: "Every player who buys something in the game.",
    why: "Your copy checks the purchase with Apple or Google, and keeps a mark of it, so that it counts once and a refund can be handled.",
    todo: "Say it in your notice, and name Google if you sell there: it gets the purchase token that it made itself. Tell players about their right to withdraw from a purchase.",
    notice: "We check your purchases with Apple or Google, and keep a mark of each one so that it counts once and a refund can be handled. To limit how many you can send, we also keep a code made from your player ID until the next day at the latest. If you delete your data, a code made from the purchase stays for up to 180 days, or 400 days after a refund, without your player ID.",
    open: "Whether the mark may stay for 180 days after a deletion.",
    docs: "/docs/purchases",
    told: "setup",
    person: true,
    children: "the check of purchases at Apple or Google",
    on: ({ purchases }) => on(purchases),
    calls: ["POST /v1/public/:key/purchases", "POST /v1/public/:key/purchases/apple"],
  },
  // Rooms.
  rooms: {
    name: "Matches in live rooms",
    needs: "notice",
    who: "Every player who starts or joins a match.",
    why: "The others in a match see the player's public name, look, public handle, rating and moves, and whether they are connected.",
    todo: "Say it in your notice. Never put a text that a player wrote into a move: nobody checks moves.",
    notice: "In a match, the other players see your public name, your look, your rating, your moves and whether you are connected. We delete the record of a match 24 hours after it ends, or after 7 days at most when our server decides the result. Cloudflare's history of the storage can hold it for up to 30 days more. We keep who played in a match and how it ended for 7 days. A rating is worked out from your results, by rules, and it decides whom you meet.",
    open: "Whether a rating that decides whom a player meets needs more than a sentence in the notice.",
    docs: "/docs/rooms",
    calls: ["POST /v1/public/:key/rooms", "POST /v1/public/:key/rooms/join", "DELETE /v1/public/:key/rooms/:room", "GET /v1/public/:key/rooms/:room/connect"],
    told: "setup",
    children: "live rooms",
    on: ({ rooms = [], ladders = [] }) => [...rooms.flatMap((one) => (one.off ? [] : [`room ${one.key}`])), ...ladders.flatMap((one) => (one.off ? [] : [`ladder ${one.key}`]))],
  },
  module_rooms: {
    name: "Matches that your module runs",
    needs: "notice",
    who: "Every player who is in such a match.",
    why: "Your module decides what the others in a match get to see, and ScoreRoost keeps what it remembers until the match is over. For a kind with `place: \"near\"` that is near the players, which can be outside the EU.",
    todo: "Say in your notice what the others see. Nobody checks what your module or a player sends.",
    notice: "In a match, the other players see what the game sends them, which can include your name and your moves. We keep the data of a match until it is over, for 30 days at most, and a result for up to 7 days until our server has it. Cloudflare's history of the storage can hold it for up to 30 days more. [If matches are stored near their players: Such a match is stored near you, which can be outside the EU.]",
    open: "How a match that is stored outside the EU has to be covered.",
    docs: "/docs/module-rooms",
    calls: ["POST /v1/module-rooms", "GET /v1/module-rooms/connect"],
    told: "setup",
    children: "live rooms",
    on: ({ module_rooms = [] }) => module_rooms.flatMap((one) => (one.off ? [] : [`module room ${one.key}`])),
  },
  matchmaking: {
    name: "Matches with strangers",
    needs: "ask",
    who: "Every player, before their first match with somebody they don't know.",
    why: "Players who don't know each other meet, and see the name, look, rating and moves of the others, and what they wear when the app shows it. The same is true when your server puts strangers in one room.",
    todo: "Show once in the game what the others will see, and connect to the line or call `rooms/find` only after the player pressed. Nobody sees them before that.",
    notice: "If you look for a match, you meet players you don't know.",
    docs: "/docs/rooms",
    calls: ["GET /v1/public/:key/matchmaking/:kind/connect", "POST /v1/public/:key/rooms/find", "DELETE /v1/public/:key/rooms/find/:kind", "POST /v1/rooms"],
    told: "setup",
    children: "matches with strangers",
    on: ({ rooms = [] }) => rooms.flatMap((one) => (one.matchmaking && !one.off ? [`room ${one.key}`] : [])),
  },
  stand_ins: {
    name: "Teams that others play against",
    needs: "ask",
    who: "Every player, before the game leaves their team, deck, base or run behind for others.",
    why: "Other players play against it while the player is away. They see the player's public name, look and public handle, the card that you send with it, and its rating.",
    todo: "Ask in the game first, and send `yes: true` only after a yes. Show a switch where they can take it back, and call `DELETE` with it. Put no name and no text of the player into `data` or `card`.",
    notice: "If you agree, other players can play against your team while you are away. They see your public name, your look and what the game shows of your team. You can take it back at any time. We delete it 30 days after you last saved it. [If you set `keep_days`: name your number.]",
    docs: "/docs/match-rules#stand-ins",
    calls: ["PUT /v1/public/:key/stand-ins/:kind", "DELETE /v1/public/:key/stand-ins/:kind", "POST /v1/public/:key/rooms/against"],
    told: "setup",
    children: "teams that others play against",
    on: ({ rooms = [] }) => rooms.flatMap((one) => (one.stand_ins && !one.off ? [`room ${one.key}`] : [])),
  },
  // Tournaments.
  tournaments: {
    name: "Tournaments",
    needs: "notice",
    who: "Every player who signs up.",
    why: "The other players see their public name, their opponents and their results. With `public`, anybody does.",
    todo: "Say it in your notice, and show it beside the button that signs a player up. If your server signs players up, ask them first.",
    notice: "When you enter a tournament, the other players see your name and your results. [If a tournament is public: Anybody can see them, for example on our website.] If you hide yourself from public lists, only your opponents still see you. We delete a tournament with its players and results 90 days after it ends.",
    open: "Whether a public tournament needs a way to say no besides hiding.",
    docs: "/docs/tournaments",
    calls: ["PUT /v1/public/:key/tournaments/:id/me", "DELETE /v1/public/:key/tournaments/:id/me", "PUT /v1/public/:key/tournaments/:id/ready"],
    told: "setup",
    children: "tournaments",
    on: ({ tournaments = [] }) => tournaments.flatMap((one) => (one.off ? [] : [`tournament ${one.key}`, ...(one.public ? [`public tournament ${one.key}`] : [])])),
  },
  // Health.
  crashes: {
    name: "Crash reports",
    needs: "ask",
    who: "Everybody whose game sends a report.",
    why: "The game reads what went wrong on the player's device and sends it to you. The law in the EU asks for a yes unless the game needs it to work.",
    todo: "Ask in the game first, or show a Send button after a crash. The game works the same after a no. Put no player ID, name or device ID in a report.",
    notice: `If you say yes, the game sends us a report when it crashes: what went wrong, the game's version and the platform. We don't store who sent it. We delete each report after ${CRASH_DAYS.sample} days. We keep the kind of error, its place in the program and counts until ${CRASH_DAYS.counts} days after the last report of the same kind.`,
    open: "Whether a report without an ID needs a yes in every country.",
    docs: "/docs/health",
    calls: ["POST /v1/public/:key/crashes"],
    told: "setup",
    children: "crash reports",
    on: ({ crashes }) => on(crashes),
  },
  experiments: {
    name: "A/B tests",
    needs: "object",
    who: PLAYERS,
    why: "Some players get other values than others, and we count who does more. Your copy keeps a mark that a player did it, until the day the test was planned to end or the player says no.",
    todo: "Say it in your notice. The no to player segments is also the no to tests: `PUT /v1/public/:key/player/segments`. Never test a price for a person, a chance to win or anything that costs a player money.",
    notice: "We sometimes show players different versions of the game to see which works better. You can say no.",
    open: "Which legal ground fits.",
    docs: "/docs/health#tests",
    told: "setup",
    children: "A/B tests",
    on: ({ experiments = [] }) => experiments.flatMap((one) => (one.off ? [] : [`experiment ${one.key}`])),
  },
  game_versions: {
    name: "Game versions",
    needs: "nothing",
    who: "Nobody.",
    why: "The game sends its own version and platform to learn whether it still works. Your copy stores neither.",
    todo: "Nothing to ask.",
    docs: "/docs/health#versions",
    told: "setup",
  },
  // Creations.
  creations: {
    name: "Things that players build and share",
    needs: "notice",
    who: "Every player who publishes something, and every player who likes or reports it.",
    why: "Other players see what a player built, with their public name. Your copy also stores what each player opened, liked and reported.",
    todo: "Say it in your notice, and beside the button that publishes. Put a way to report in the game and answer the address in `contact`, also to people without the game. Nobody checks the content, so let a person look at what is reported.",
    notice: "When you publish a level, other players see it with your public name. We store which levels you played, liked and reported with your account. You can delete your levels at any time. Players can report a level, and a person of ours decides what happens to it.",
    open: "Which duties a service has that shows what players built, such as how fast a report needs an answer.",
    docs: "/docs/creations",
    told: "setup",
    children: "creations that players share",
    on: ({ creations }) => on(creations),
    calls: [
      "POST /v1/public/:key/creations", "PUT /v1/public/:key/creations/:code", "DELETE /v1/public/:key/creations/:code", "POST /v1/public/:key/creations/:code/hidden",
      "POST /v1/public/:key/creations/:code/play", "POST /v1/public/:key/creations/:code/like", "POST /v1/public/:key/creations/:code/report",
    ],
    person: true,
  },
} satisfies Record<string, Line>;
export type Feature = keyof typeof NEEDS;

const LINES: Record<Feature, Line> = NEEDS;
export const FEATURES = Object.keys(NEEDS) as Feature[];
export const lineOf = (name: Feature) => LINES[name];
/** Whether an agent needs its person's yes before it turns this on. */
export const asksPerson = (name: Feature) => LINES[name].needs === "ask" || !!LINES[name].person;
/** The same in words, for what a setup turns on: the docs and the guide say for what `save_setup` refuses once. */
export const REFUSED_ONCE = FEATURES.filter((name) => LINES[name].told === "setup" && asksPerson(name)).map((name) => LINES[name].children!);

/** A setup as it is after a save, as far as this list reads it: what a board leaves out stays, and `complete` turns off what the file does not name. worker/app-object/setup.ts and board.ts do the save itself. */
export function after(sent: Read, saved: Read): Read {
  const items = <Item extends { key: string }>(list: Item[] | undefined, old: Item[] = [], off?: Partial<Item>) => {
    const named = new Map(list?.map((one) => [one.key, one]));
    return [...(list ?? []), ...old.flatMap((one) => (named.has(one.key) ? [] : [off ? { ...one, ...off } : one]))];
  };
  const boards = new Map(saved.boards?.map((one) => [one.key, one]));
  const merged = sent.boards?.map((one) => {
    const old = boards.get(one.key);
    return { key: one.key, public: one.public ?? old?.public, unchecked: one.unchecked ?? old?.unchecked, archived: one.archived ?? (sent.complete ? false : old?.archived), unusual: one.unusual === undefined ? old?.unusual : one.unusual, proof: one.proof ?? old?.proof };
  });
  /** `unchecked` stays too when it is left out. */
  const marked = <Item extends { key: string; unchecked?: boolean }>(list?: Item[], old?: Item[]) => list?.map((one) => ({ ...one, unchecked: one.unchecked ?? old?.find(({ key }) => key === one.key)?.unchecked }));
  const gone = sent.complete ? { off: true } : undefined;
  return {
    ...saved,
    ...Object.fromEntries((["names", "feedback", "friends", "online", "show_platforms", "unique_visitors", "saves", "messages", "item_use", "purchases", "invites", "invite_links", "player_cards", "recent_players", "crashes", "game_versions", "creations"] as const).flatMap((name) => (sent[name] === undefined ? [] : [[name, sent[name]]]))),
    checks: { ...saved.checks, ...sent.checks },
    sign_in: { ...saved.sign_in, ...sent.sign_in },
    boards: items(merged, saved.boards, sent.complete ? { archived: true } : undefined),
    streaks: items(marked(sent.streaks, saved.streaks), saved.streaks, gone),
    goals: items(marked(sent.goals, saved.goals), saved.goals, gone),
    leagues: items(sent.leagues, saved.leagues, gone),
    rules: items(sent.rules, saved.rules, gone),
    // A file that names no segments does not turn them off.
    segments: items(sent.segments, saved.segments, sent.segments && gone),
    items: items(sent.items, saved.items), // They stay on, also with `complete`.
    groups: items(sent.groups, saved.groups, sent.groups && gone),
    // The same for A/B tests.
    experiments: items(sent.experiments, saved.experiments, sent.experiments && gone),
    ...((sent.rooms || saved.rooms) && { rooms: items(sent.rooms, saved.rooms, sent.rooms && gone) }),
    ...((sent.module_rooms || saved.module_rooms) && { module_rooms: items(sent.module_rooms, saved.module_rooms, sent.module_rooms && gone) }),
    ...((sent.ladders || saved.ladders) && { ladders: items(sent.ladders, saved.ladders, sent.ladders && gone) }),
    ...((sent.tournaments || saved.tournaments) && { tournaments: items(sent.tournaments, saved.tournaments, sent.tournaments && gone) }),
    studio_from: sent.studio_from ?? (sent.complete ? [] : saved.studio_from),
  };
}

/** The features that a setup has on. */
export const onIn = (setup: Read) => FEATURES.filter((name) => LINES[name].on?.(setup).length);
/** What a save turns on that is off now. */
export const turnsOn = (sent: Read, saved: Read) => {
  const then = after(sent, saved);
  return FEATURES.filter((name) => {
    const old = LINES[name].on?.(saved);
    return old && LINES[name].on!(then).some((key) => !old.includes(key));
  });
};

const CHILD = "A child's own yes may not count. Ask a parent, or leave this off.";
/** The words of each need, for the pages and the docs. */
export const NEED_WORDS = { ask: "Ask players first", object: "Players can say no", notice: "Say it in your notice", nothing: "Nothing to ask" } as const;
/** What to do for a feature, with what is open. */
const todoOf = ({ needs, todo, open, children }: Line, child = true) => [todo, open && `A lawyer hasn't confirmed this: ${open[0]!.toLowerCase()}${open.slice(1)}`, child && needs === "ask" && CHILD, children && "Not for games made for children."].filter(Boolean).join(" ");
/** One sentence or a few for a tool, a schema, a field or a call. The need comes first, unless what to do begins with the same words. */
export const needLine = (name: Feature) => {
  const { needs, why, todo } = LINES[name];
  return `${todo.startsWith(NEED_WORDS[needs]) ? "" : `${NEED_WORDS[needs]}. `}${why} ${todoOf(LINES[name])}`;
};
/** The same under a heading that says the need, and the sentence on children, once for all. */
export const shortLine = (name: Feature) => `${LINES[name].why} ${todoOf(LINES[name], false)}`;
/** The same as data, for the answer of a save. `at` is the address of the docs. */
export const needsOf = (names: Feature[], at: string): FeatureNeed[] =>
  names.map((name) => {
    const { needs, who, why, docs } = LINES[name];
    return { feature: name, needs, who, why, todo: todoOf(LINES[name]), docs: `${at}${docs}` };
  });
/** The sentences for a privacy notice, of the features that are named. */
export const noticeOf = (names: Feature[]) => names.flatMap((name) => LINES[name].notice ?? []);
/** A first text for the privacy notice of a game. Square brackets are for the developer, and nobody else fills them in. */
export const noticeText = (names: Feature[]) =>
  [
    "Your data in [game]",
    "[Company, address, email] runs this game and decides how your data is used.",
    `${noticeOf(FEATURES.filter((name) => LINES[name].told === "always")).join(" ")} Our servers run at Cloudflare, which handles the data for us. Databases and backups are stored in the EU${names.includes("module_rooms") ? "[, except for matches that are stored near their players]" : ""}. Requests, short caches, logs and email can be handled elsewhere.`,
    ...noticeOf(names.filter((name) => !["always", "team"].includes(LINES[name].told))),
    "How long: If you don't play for [24] months, we delete your data. Guests are deleted after [guest_days] days. Backups can hold older data for up to 30 days more. It can be longer if a new backup can't be made or a restore hasn't finished. If you ask us to delete your data, we keep a code made from your player ID for 60 days, so that it stays deleted. [If guests can sign in or you merge players: When what you did as a guest moves to your account, we keep a code made from both IDs for 60 days. With it, we can move it again after we restore a backup.] [If you use the webhook player.deleted: A message with your player ID tells our server about the deletion. It's deleted 30 days after the last try to send it at the latest.]",
    "Your rights: You can ask for a copy, a correction or deletion, and say no to [public leaderboards, player segments and A/B tests]. You can take back a yes at any time. Write to [email], or use [place in the game]. You can also complain to your data protection authority.",
    "Legal grounds: [Your choice. Ask a lawyer.]",
  ].join("\n\n");
/** Before a kind of module room can be stored near the players. The page, the docs and an agent say the same. */
export const NEAR_WARNING = "Matches of this kind are stored near your players, which can be outside the EU, until they are over. Cloudflare can keep a backup of them for up to 30 days. Say so in your privacy notice.";
/** Texts of the docs page and of the guide for agents, which both show. */
export const ABOUT = {
  eu: "Your databases and backups are stored in the EU, except for matches that you choose to store near their players. Cloudflare can handle requests, short caches, logs, email and AI checks outside the EU.",
  yours: "You decide how your players' data is used, so the notice, the legal ground and the answers to players are your job. Where you ask players for a yes, you must be able to show it, so keep your own record of the question and of when each player answered. Your copy stores the time only for Steam. We get none of the data in your copy.",
  requests: "In the EU, you normally have one month to answer. Check first that it's really the player who asks. Each call covers one app, so repeat it in every app where the player is, and look in your own tools too.",
  rights: [
    "A copy of their data: `GET /v1/players/:id`. A game without a server can get it with `GET /v1/public/:key/player`. The game's copy leaves out marks on unusual scores. If the player asks for everything, use `GET /v1/players/:id`.",
    "A correction: send a new `look` or `name` with `PUT /v1/players/:id`. In a game where players choose their names, they do it with `PUT /v1/public/:key/player/name`. Or remove a wrong entry with `DELETE /v1/players/:id/entries`.",
    "Deletion: `DELETE /v1/players/:id`, or `DELETE /v1/public/:key/player` from a game without a server. Players who signed in can do it themselves in the browser, at `/play/PUBLIC_KEY/delete` in your copy. It takes a code by email if your copy can send one, Google and Apple once the sign-in page has their IDs, and a code from the game. Set `contact` and `privacy_url`, because it shows them.",
    "What stays after a deletion: if the app counts purchases, a code made from each one-time purchase stays for up to 180 days, so that it can't count twice, and one of any refunded purchase for 400 days. No player ID is with it. `purchase_marks` in the response says how many there are. Tell the player.",
    "A pause while you look into something: `PUT /v1/players/:id/restricted`. The player is still on public boards, so hide them too if you have to.",
    "A no to public boards: the game sends `PUT /v1/public/:key/player/hidden` with `on: true`. Your server sends `PUT /v1/players/:id/hidden` with `from: public` and `by_player: true`. Only the same player can take that back.",
    "Removing their name: `PUT /v1/public/:key/player/name` or `PUT /v1/players/:id`, each with `name: null`.",
    "A no to player segments and A/B tests: `PUT /v1/public/:key/player/segments` from the game, or `PUT /v1/players/:id/segments`, each with `on: false`.",
    "Turning off online status, friend requests or followers: `PUT /v1/public/:key/friends` from the game, or `PUT /v1/players/:id/friends`, with `show_online`, `takes_requests` or `takes_followers` as `false`.",
    "A no to invites and to recent players: `PUT /v1/public/:key/friends` from the game, or `PUT /v1/players/:id/friends`, with `takes_invites` or `in_recent` as `false`.",
    "A no to push: `PUT /v1/public/:key/push` from the game, or `PUT /v1/players/:id/push`, with `push: false`. It removes every device, the time zone and the language. `news: false` stops only news and reminders.",
    "Leaving groups: `PUT /v1/public/:key/player/groups` from the game, or `PUT /v1/players/:id/groups`. `on: false` leaves all of them for good, and `null` for one kind leaves only that one.",
    "Taking an invite link back: `DELETE /v1/public/:key/invite-links/:code` from the game, or `DELETE /v1/players/:id/invite-links/:code`.",
    "Deleting one save or one message: `DELETE /v1/public/:key/saves/:slot` or `DELETE /v1/public/:key/feedback/:feedback` from the game. Your server has the same calls under `/v1/players/:id`.",
    "Taking back a yes to your other games: `PUT /v1/players/:id/studio` with `on: false`. For opens and unique visitors, the game calls `countOpen(false)`.",
    "Taking back a yes to Steam: `DELETE /v1/public/:key/player/steam` from the game, or `DELETE /v1/players/:id/steam`. Your copy deletes the SteamID and asks Steam to remove the scores.",
    "A deleted Steam account: your copy asks Steam once a day which accounts were deleted. It deletes a player who had no other way into your game. Everyone else stays, and only the SteamID goes. If they have another sign-in or an ID of your own, the Steam sign-in goes too.",
  ],
  always: "Some calls work even when a spending limit is reached or the app is stopped: deleting a player, a save or a message, removing a name, a sign-in, a friend, a device or an invite link, restricting a player, ending a player's secrets, and a no to public boards, segments and A/B tests, groups, invites, push, online status, Steam or your other games. Only while a backup is being loaded do you have to try again later. A copy of the data can be refused while the limit for calls or reads is reached.",
  leak: [
    "Stop the key first. Secret and public keys are under “Keys and webhooks”, export keys are in the studio's settings, and agent keys are under “Agents”.",
    "Work out what it opened. A secret key opens every player of its app, and an export key opens every player of the studio. A public key ships in your game anyway.",
    "Was a player's secret stolen? End that player's secrets with `POST /v1/players/:id/end-secrets`.",
    "Write down what happened, when, and which apps and players it touched. Your copy counts what each secret key read, wrote and deleted on each day, for 90 days.",
    "In the EU, you may have to tell your data protection authority within 72 hours after you find out, and your players too if the risk to them is high.",
    "If other people have a studio on your copy, tell them as well.",
  ],
  cloudflare: [
    "Cloudflare runs your copy, so it handles every request, with the IP address of whoever sends it.",
    "Cloudflare publishes a data processing addendum and a list of the companies that help it. Check that they cover your account.",
    "What you turn on there can add cookies or scripts, such as bot protection and web analytics. They may need a question to visitors, so check before you turn one on.",
    "Cloudflare can add a header that asks browsers to report network errors to it. ScoreRoost doesn't set that header.",
    "Its preview of sent emails can keep whole emails for some days. If it's on for your domain, turn it off.",
    "While an AI check is on, its model reads the texts or pictures. Cloudflare says that it doesn't keep them after the answer, unless the law or its duties for safety and security require it, and that it doesn't train AI models on them.",
    "Whoever can open the Cloudflare account can read everything in your copy. Keep that to a few people, each with a second step at sign-in.",
  ],
  browser: "An embed, a board page and a score card set no cookie and keep nothing in the browser. They load from your copy at Cloudflare, which sees the visitor's IP address, so say that in the privacy notice of the page that shows them.",
  banner: "As it comes, nothing here needs a banner, as far as we know. A lawyer hasn't confirmed it. Ask players first when you use one of these:",
  others: "Players can say no to public boards, and to player segments and A/B tests. Most of the rest is a sentence in your privacy notice. What counts is where your players are. This is not legal advice.",
  signal: "A browser that sends Do Not Track or Global Privacy Control has said no. The code doesn't ask there, removes what it kept and sends nothing. Your copy also ignores an open from the game with such a header.",
  tool: "Does your game have a consent tool already? Then leave out the question and its code. Call `countOpen(true)` when the tool reports a yes for statistics, on each load and on each change, and `countOpen(false)` for a no and when an answer expires.",
  both: "Both buttons look the same, and the game works without an answer. Keep the button for changing the answer in the settings or at the foot of the page.",
  shares: "Do your players see the shares of platforms? Then the question also says: “Other players can see how many percent play on each platform, also in their country.”",
  visitors: "Unique visitors are off until an owner or an admin turns them on. They need the address of your privacy notice first, in `privacy_url`. Use the question below in place of the other one, set `UNIQUE` to `true` in the game, and raise `WORDS` so that everybody is asked again.",
  kept: "The browser keeps the day it was last counted. The game sends whether this is its first visit today or this month, and your copy stores a number for each day, for 25 months. There is no code for a browser, so you can't look up, show or delete one visitor. A total from before a no stays, because nobody can tell who was in it.",
  number: "The number is lower than the real one: it only has people who said yes. Another browser counts as another visitor, and so does one whose storage was emptied. Safari empties it after 7 days without a visit. Anyone with the public key can fake it.",
  off: "Before you turn it off, set `UNIQUE` to `false` in the game, so that browsers forget the day.",
  mark: "You cannot turn one on while the app's profile says that it is made for children, and the profile cannot say so while one is on.",
  children: "A child's own yes may not count. In the EU, a parent's yes is needed below an age between 13 and 16, by country, where you rely on a yes. The US has its own rule for children under 13, COPPA. Its agency says that asking the child is not enough. We haven't checked games for all ages against it.",
  counting: "France and the UK have exceptions for some counting. We haven't confirmed that they fit, so our samples ask everywhere.",
  stores: "The app stores have their own rules and forms. Apple asks for a yes to usage data, even when no person is named in it. Your copy stores the country of each open, so check if you have to name a rough location.",
};
