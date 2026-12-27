import type { FeatureNeed } from "./contract";
import { FEEDBACK_DAYS } from "./end-dates";
import { PROOFS } from "./numbers";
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
  checks?: { names?: boolean; feedback?: boolean; calls?: boolean; country?: boolean };
  feedback?: boolean;
  friends?: "codes" | "open" | null;
  online?: boolean;
  show_platforms?: boolean;
  unique_visitors?: boolean;
  sign_in?: { email?: boolean; page?: object | null };
  saves?: object | null;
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
    todo: "Ask in the game first, and send the open only after a yes. The game works the same after a no.",
    notice: "If you say yes, we count how often the game is opened, by day, country and platform. We don't store who opened it.",
    open: "The law isn't clear for a call without an ID, so asking is the safe way.",
    docs: "/docs/privacy#ask",
    told: "tick",
    children: "opens that the game sends",
    calls: ["POST /v1/public/:key/opens"],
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
    calls: ["PUT /v1/public/:key/player/name", "POST /v1/public/:key/names/report"],
  },
  name_checks: {
    name: "The AI check of names",
    needs: "notice",
    who: "Every player who gets a new name.",
    why: "Cloudflare reads the text of the name with an AI model, without the player ID. It can do that outside the EU.",
    todo: "Say it in your notice, and beside the field where a player types the name. Read the names that it refuses, because it makes mistakes.",
    notice: "Cloudflare checks the text of a new name with an AI model, without your ID. It can do that outside the EU. A name that was refused is kept for up to 30 days, so that it doesn't come back and we can correct a mistake.",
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
    name: "Messages from players",
    needs: "notice",
    who: "Every player who writes one.",
    why: "You get to read what a player wrote, and it can hold anything.",
    todo: "Say it in your notice, above the Send button. No tick box is needed, as far as we know.",
    notice: `Only we read your message. It's deleted after [${FEEDBACK_DAYS.sent}] days at the latest, and you can delete it sooner.`,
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
    notice: "Your friends see your name and scores, and so do players who follow you if you allow it. We can see who your friends are. You can remove or block anyone at any time.",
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
    name: "The AI check of messages",
    needs: "notice",
    who: "Every player who writes a message.",
    why: "Cloudflare reads the text of the message with an AI model, without the player ID. It can do that outside the EU.",
    todo: "Say it in your notice, above the Send button. The mark is a guess, so look at marked messages too before you delete them.",
    notice: "Cloudflare checks the text of your message with an AI model, without your ID, and marks what looks rude or like spam. It can do that outside the EU. A person decides what happens to your message.",
    open: "How a transfer outside the EU has to be covered.",
    docs: "/docs/checks",
    told: "setup",
    children: "AI checks of messages",
    on: ({ checks }) => on(checks?.feedback),
  },
  sent_checks: {
    name: "Texts and pictures that you send to be checked",
    needs: "notice",
    who: "Every player whose text or picture you send.",
    why: "Cloudflare looks at the text or the picture with an AI model. It can do that outside the EU. Your copy doesn't store it.",
    todo: "Say it in your notice, and beside the button that uploads the picture or saves the text. Send only what other players would see, and no names, player IDs or private messages. Let a person decide about a player.",
    notice: "Cloudflare checks [avatars and profile texts] with an AI model before other players see them. It can do that outside the EU. You can ask us to have a person look at the result.",
    open: "How a transfer outside the EU has to be covered.",
    docs: "/docs/checks#send",
    told: "setup",
    children: "AI checks of texts or pictures",
    on: ({ checks }) => on(checks?.calls),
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
  time_zone: {
    name: "The time zone of a player",
    needs: "notice",
    who: "Every player whose `utc_offset` you send.",
    why: "It is used to find the player's own day. It isn't stored, except for a streak with a reminder: there we store when the player's day ends, which shows their time zone, until the streak ends.",
    todo: "Say it in your notice, and use it for days only.",
    notice: "The game sends your time zone, so that your day ends at your midnight. We don't keep it, except for a streak with a reminder: there we store when your day ends, which shows your time zone, until the streak ends.",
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
      "[Company, address, email] runs this copy and decides how your data is used. We keep your email address for your account, to sign you in and to send you mails about it and your studios. We ask for no password and no name. We can see your address, and so can the owners and admins of your studios. Somebody whom you invite to a studio sees it too. " +
      "One cookie keeps you signed in, for up to 7 days. We keep when you signed in, what you changed and what we did to your account, for up to a year. We also keep the month of your last sign-in. [If the copy can send mail: If nobody uses your account for 24 months, we delete it, after a mail at least 30 days before. Some accounts stay, such as that of a studio's owner.] " +
      "Our servers run at Cloudflare, which handles the data for us, also your IP address at each request. We don't store your IP address. Databases and backups are stored in the EU. Requests, logs and email can be handled elsewhere. To limit how many codes one address gets, we keep a hash made from it until the next day at the latest. Cloudflare sends our mails and keeps your address and the subject in a log for 31 days. If a mail bounced or you marked it as spam, it can keep the address longer. [If the preview is on: It also keeps each sent mail for about 7 days.] [If you use Cloudflare's login: Cloudflare gets your address when you sign in and keeps its own log of sign-ins.] " +
      "You can download a copy of your data and delete your account on the account page. After a deletion, lists of changes keep a random ID of your account for up to a year, and a note with that ID stays for 60 days. If we stopped your account, a code made from your address stays for a year after the deletion, so that nobody opens a new account with it. Backups and Cloudflare's history of the database can hold older data for up to 30 days more. It can be longer if a new backup can't be made or a restore hasn't finished. " +
      "You can ask for a copy, a correction or deletion at [email]. You can also complain to your data protection authority. Legal grounds: [Your choice. Ask a lawyer.]",
    docs: "/docs/your-own-copy",
    told: "team",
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
    ...Object.fromEntries((["names", "feedback", "friends", "online", "show_platforms", "unique_visitors", "saves"] as const).flatMap((name) => (sent[name] === undefined ? [] : [[name, sent[name]]]))),
    checks: { ...saved.checks, ...sent.checks },
    sign_in: { ...saved.sign_in, ...sent.sign_in },
    boards: items(merged, saved.boards, sent.complete ? { archived: true } : undefined),
    streaks: items(marked(sent.streaks, saved.streaks), saved.streaks, gone),
    goals: items(marked(sent.goals, saved.goals), saved.goals, gone),
    leagues: items(sent.leagues, saved.leagues, gone),
    rules: items(sent.rules, saved.rules, gone),
    // A file from before there were segments does not turn them off.
    segments: items(sent.segments, saved.segments, sent.segments && gone),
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
/** One sentence or a few for a tool, a schema, a field or a call. */
export const needLine = (name: Feature) => `${NEED_WORDS[LINES[name].needs]}. ${LINES[name].why} ${todoOf(LINES[name])}`;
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
    `${noticeOf(FEATURES.filter((name) => LINES[name].told === "always")).join(" ")} Our servers run at Cloudflare, which handles the data for us. Databases and backups are stored in the EU. Requests, short caches, logs and email can be handled elsewhere.`,
    ...noticeOf(names.filter((name) => !["always", "team"].includes(LINES[name].told))),
    "How long: If you don't play for [24] months, we delete your data. Guests are deleted after [guest_days] days. Backups can hold older data for up to 30 days more. It can be longer if a new backup can't be made or a restore hasn't finished. If you ask us to delete your data, we keep a code made from your player ID for 60 days, so that it stays deleted. [If you use the webhook player.deleted: A message with your player ID tells our server about the deletion. It's deleted 30 days after the last try to send it at the latest.]",
    "Your rights: You can ask for a copy, a correction or deletion, and say no to [public leaderboards, player segments]. You can take back a yes at any time. Write to [email], or use [place in the game]. You can also complain to your data protection authority.",
    "Legal grounds: [Your choice. Ask a lawyer.]",
  ].join("\n\n");
/** Texts of the docs page and of the guide for agents, which both show. */
export const ABOUT = {
  eu: "Your databases and backups are stored in the EU. Cloudflare can handle requests, short caches, logs, email and AI checks outside the EU.",
  yours: "You decide how your players' data is used, so the notice, the legal ground and the answers to players are your job. Where you ask players for a yes, you must be able to show it, so keep your own record of the question and of when each player answered. Your copy stores the time only for Steam. We get none of the data in your copy.",
  requests: "In the EU, you normally have one month to answer. Check first that it's really the player who asks. Each call covers one app, so repeat it in every app where the player is, and look in your own tools too.",
  rights: [
    "A copy of their data: `GET /v1/players/:id`. A game without a server can get it with `GET /v1/public/:key/player`. The game's copy leaves out marks on unusual scores. If the player asks for everything, use `GET /v1/players/:id`.",
    "A correction: send a new `look` or `name` with `PUT /v1/players/:id`. In a game where players choose their names, they do it with `PUT /v1/public/:key/player/name`. Or remove a wrong entry with `DELETE /v1/players/:id/entries`.",
    "Deletion: `DELETE /v1/players/:id`, or `DELETE /v1/public/:key/player` from a game without a server. Players who signed in can do it themselves in the browser, at `/play/PUBLIC_KEY/delete` in your copy. It takes a code by email if your copy can send one, Google and Apple once the sign-in page has their IDs, and a code from the game. Set `contact` and `privacy_url`, because it shows them.",
    "A pause while you look into something: `PUT /v1/players/:id/restricted`. The player is still on public boards, so hide them too if you have to.",
    "A no to public boards: the game sends `PUT /v1/public/:key/player/hidden` with `on: true`. Your server sends `PUT /v1/players/:id/hidden` with `from: public` and `by_player: true`. Only the same player can take that back.",
    "Removing their name: `PUT /v1/public/:key/player/name` or `PUT /v1/players/:id`, each with `name: null`.",
    "A no to player segments: `PUT /v1/public/:key/player/segments` from the game, or `PUT /v1/players/:id/segments`, each with `on: false`.",
    "Turning off online status, friend requests or followers: `PUT /v1/public/:key/friends` from the game, or `PUT /v1/players/:id/friends`, with `show_online`, `takes_requests` or `takes_followers` as `false`.",
    "Deleting one save or one message: `DELETE /v1/public/:key/saves/:slot` or `DELETE /v1/public/:key/feedback/:feedback` from the game. Your server has the same calls under `/v1/players/:id`.",
    "Taking back a yes to your other games: `PUT /v1/players/:id/studio` with `on: false`. For opens and unique visitors, the game calls `countOpen(false)`.",
    "Taking back a yes to Steam: `DELETE /v1/public/:key/player/steam` from the game, or `DELETE /v1/players/:id/steam`. Your copy deletes the SteamID and asks Steam to remove the scores.",
    "A deleted Steam account: your copy asks Steam once a day which accounts were deleted. It deletes a player who had no other way into your game. Everyone else stays, and only the SteamID goes. If they have another sign-in or an ID of your own, the Steam sign-in goes too.",
  ],
  always: "Some calls work even when a spending limit is reached or the app is stopped: deleting a player, a save or a message, removing a name, a sign-in or a friend, restricting a player, ending a player's secrets, and a no to public boards, segments, online status, Steam or your other games. Only while a backup is being loaded do you have to try again later. A copy of the data can be refused while the limit for calls or reads is reached.",
  leak: [
    "Stop the key first. Secret and public keys are under “Keys and webhooks”, copy keys are in the studio's settings, and agent keys are under “Agents”.",
    "Work out what it opened. A secret key opens every player of its app, and a copy key opens every player of the studio. A public key ships in your game anyway.",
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
  others: "Players can say no to public boards and to player segments. Most of the rest is a sentence in your privacy notice. What counts is where your players are. This is not legal advice.",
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
