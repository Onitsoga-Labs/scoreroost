import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { env, waitUntil } from "cloudflare:workers";
import { z } from "zod";
import { appObject } from "./app-object";
import { type App, WHOLE_KEY, addKey, appIn, appsOf, createApp, createTestApp, keysOf, opensUp, revokeKey, rotateKey, shut, trail, whyNoApp } from "./apps";
import { oursInWords } from "./clef-words";
import type { Connection } from "./connection";
import { type Right, may, whyNot } from "./gate";
import { D1_FULL, copyFull, full, limitsOfLevel } from "./guard";
import { GUIDE, guide } from "./guide";
import { notify } from "./mail";
import { closeOnline } from "./online";
import { NEW_APPS_A_DAY, STUDIO_LIMITS } from "./plans";
import { countSegments } from "./count-segments";
import { noteChange, setupLine } from "./changes";
import { FEATURES, type Feature, appsNamed, asksPerson, lineOf, needLine, needsOf, onIn, turnsOn } from "./consent";
import { playerAccounts } from "./player-mail";
import { profileOf, saveProfile } from "./profile";
import { PUBLIC_KEY, addPublicKey, publicKeysOf, revokePublicKey } from "./public-keys";
import { REASONS, type Reason } from "./reasons";
import { report } from "./report";
import { board, boardKey, origins, period, profile, segment, setup, simulate, statsPart, webhook } from "./schemas";
import { reachesOut } from "./studio";
import { SECRET_KINDS } from "./which-key";

/**
 * The server for coding agents. Every answer is built from named fields. It never holds a player's id, `look`, `show`, a raw event,
 * a player's name, a secret key, a hash or an email address of a player (the contact in `sign_in` is the developer's own): a player could write orders for the agent there.
 */
const say = (value: object | string) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] });
const no = (error: Reason, more: object = {}) => ({ ...say({ error, message: REASONS[error], ...more }), isError: true });

const app = z.string().regex(/^[A-Za-z0-9_-]{16}$/, "Use an app id from get_status.").describe("The app's id, from get_status or create_app.");
const name = z.string().trim().min(1).max(60);
const prefix = z.string().regex(/^sr_sk_[A-Za-z0-9_-]{6}$/, "Send only the first 12 characters of the key. If you sent a whole key, never use it: make a new one.");
const keyHash = z.string().regex(/^[0-9a-f]{64}$/, "Send the SHA-256 hash in hex, 64 characters. If you sent a whole key, never use it: make a new one.");

const INSTRUCTIONS = `ScoreRoost keeps leaderboards, streaks, points, levels, goals, counters, rules and weekly leagues for games and apps. Call \`get_status\` first, then \`guide\`. You set up apps, their rules, keys and webhooks here. The game's own server sends scores and actions over HTTPS with a secret key. A game without a server can send scores to boards marked \`unchecked\` (guide \`no_server\`), and actions for streaks and goals with the same mark. This connection reaches one studio, which \`get_status\` names. For another studio, the person must connect you again and pick it. Some features need a yes from the players, a line in the privacy notice, or a way to refuse. Read the guide \`privacy\` before you turn on a feature, and before you add code to a game that sends or stores something. Tell your person what it needs and wait for the answer. Don't add a banner where the guide names no need.`;

/** Tools that need a right and only take away. They go on when the database has no writes left. */
const TAKES = new Set(["revoke_key", "revoke_public_key"]);
/** What an agent key cannot call: each of these gives out something that would work on after the key has ended. It may still stop keys. */
const NOT_WITH_A_KEY = new Set(["add_key", "rotate_key", "add_public_key", "save_webhook"]);
const KEY_INSTRUCTIONS = " This connection has an agent key. It cannot make a secret key, a public key or a webhook: ask the person to do it on the Keys and webhooks page of the app.";

const STEAM = " `steam` on a board is the id of a leaderboard on Steam, and on a goal a list of API names of achievements there. Scores of players who agreed then go to Steam, where everybody sees them, so ask the person before you set it. Only an owner or an admin of the studio can.";
/** For both tools that save a board. Nothing brings back what this deletes. */
const KEEPS = " `keep_periods` deletes the results of older periods for good, so tell the person that, and how many stay, and save it only after they said yes. It needs an owner or an admin.";
/** What both tools that save boards say of the mark. An agent must not set it on its own. */
const UNCHECKED = "`unchecked: true` on a board lets the game itself send its scores, and on a streak or a goal its actions, with the app's public key, for a game without a server. Anybody can take that key from the game, so they can be faked. A streak or a goal with it can give nothing that is checked, such as points (`unchecked_pays`). Ask the person before you set it. Only an owner or an admin of the studio can set it, or change what has it. " + needLine("guest") + " A board with `public: true` can be read by anybody. " + needLine("boards");

/** The rest of a webhook's address can hold a key of the developer's own. */
const shortUrl = (url: string) => `${new URL(url).origin}/…`;

function serve(who: Connection) {
  const server = new McpServer({ name: "scoreroost", title: "ScoreRoost", version: "1.0.0" }, { instructions: INSTRUCTIONS + (who.key ? KEY_INSTRUCTIONS : "") });
  if (who.key) {
    // The list leaves these tools out. The server's own way to do that would also lose the answer of a call, which says who can.
    const { server: inner } = server;
    const set = inner.setRequestHandler.bind(inner) as (method: string, handler: (...asked: unknown[]) => unknown) => void;
    inner.setRequestHandler = ((method: string, handler: (...asked: unknown[]) => { tools: { name: string }[] }) =>
      set(method, method === "tools/list" ? (...asked) => ({ tools: handler(...asked).tools.filter(({ name }) => !NOT_WITH_A_KEY.has(name)) }) : handler)) as typeof inner.setRequestHandler;
  }

  const makeKey = who.key ? "Ask the person to make a secret key on the Keys and webhooks page of the app." : "Read the guide `key`, then make a key and call add_key.";
  const manage = may(who.role, "manage", who.state);
  const closing = who.state === "closing" && `This studio is closing${who.state_until ? `, on ${new Date(who.state_until).toISOString().slice(0, 10)}` : ""}. You can only read here, and stop keys.`;
  const studio = { name: who.studio, role: who.role, ...(closing && { closing }) }; // `role`: of the person.

  const request = crypto.randomUUID(); // The Worker takes one call in each request, so this names the call.
  /** The app that the gate found, for our lines in the log: any other id is only what somebody typed. */
  let found: string | undefined;
  /** An answer about an app also says which app of which studio it is about, after what was asked for. */
  const about = (app: App, said: ReturnType<typeof say>) => {
    said.content.push(...say({ studio: who.studio, app: app.id, name: app.name }).content);
    return said;
  };

  /** One tool. A failure says nothing about its cause to the agent, and our log gets one line for each call, without what was sent or answered. */
  function tool<Input extends z.ZodObject>(
    id: string,
    { title, does, input, ...kind }: { title: string; does: string; input: Input; needs?: Right; destructive?: true },
    run: (input: z.output<Input>) => Promise<ReturnType<typeof say>>,
  ) {
    const annotations = { title, readOnlyHint: !kind.needs, destructiveHint: !!kind.destructive, idempotentHint: true, openWorldHint: false };
    const call = async (given: unknown) => {
      if (who.key && NOT_WITH_A_KEY.has(id)) return no("not_with_a_key");
      if (kind.needs && !who.write) return no("read_only");
      const why = kind.needs && whyNot(who.role, kind.needs, who.state);
      if (why) return no(why);
      if (WHOLE_KEY.test(JSON.stringify(given))) return no("key_in_chat");
      try {
        const stop = kind.needs && !TAKES.has(id) ? await copyFull(env.DB, D1_FULL) : null;
        if (stop) return no("over_budget", stop);
        return await run(given as z.output<Input>);
      } catch (error) {
        report({ event: "tool_failed", tool: id, name: (error as Error).name, message: (error as Error).message, app: found, request });
        return no("internal");
      }
    };
    server.registerTool(id, { title, description: does, inputSchema: input as z.ZodObject, annotations }, async (given) => {
      const said = await call(given);
      const result = "isError" in said ? (JSON.parse(said.content[0]!.text) as { error: string }).error : "ok";
      console.log(JSON.stringify({ event: "tool_call", tool: id, app: found, connection: who.via, result, request }));
      return said;
    });
  }

  /** The one gate. An app that does not exist and an app of somebody else get the same answer. `takes`: it only stops a key, so it passes a suspended app and a full limit, as on our pages. */
  async function inApp(id: string, run: (app: App, object: ReturnType<typeof appObject>) => Promise<ReturnType<typeof say>>, takes = false) {
    const app = await appIn(env.DB, who, id);
    if (!app) return no("no_app");
    found = app.id;
    const closed = takes ? null : shut(app);
    const stop = takes ? null : full(app, { writes: false, stranger: false });
    return about(app, closed ? no(closed) : stop ? no("over_budget", { product: stop.product, level: stop.level }) : await run(app, appObject(env, app)));
  }

  tool(
    "guide",
    {
      title: "Read the guide",
      does: "How to set up leaderboards, streaks, points, goals, teams, counters, rules, leagues, icons and webhooks, step by step, with code. Read `start` before you create anything, and a topic before you write code for it. The topic `templates` has ready setups, such as energy or a season pass.",
      input: z.strictObject({ topic: z.enum(Object.keys(GUIDE) as [keyof typeof GUIDE]).default("start") }),
    },
    async ({ topic }) => say(`${guide(topic, env.AUTH_ORIGIN)}${topic === "checks" ? `\n${oursInWords()}` : ""}`),
  );

  tool(
    "get_status",
    {
      title: "Show what exists",
      does: "Call this first. It names the one studio that this connection reaches. Without `app` it lists the apps. With `app` it shows the boards, streaks, currencies, goals, counters, rules, leagues, player segments and the keys of live config, the secret keys, the public keys, the webhooks with their last messages, today's events, how many unusual scores wait for a person on each board, how many scores wait for the developer's server on each board, how many signing keys the game can use, whether scores go to Steam, and the next step.",
      input: z.strictObject({ app: app.optional() }),
    },
    async ({ app: id }) => {
      const access = who.write && may(who.role, "boards", who.state) ? "read and write" : "read only";
      if (!id) {
        const apps = await appsOf(env.DB, who);
        return say({
          access,
          studio,
          apps: apps.map(({ id, name, status, test_of }) => ({ app: id, name, status, ...(test_of && { test_of }) })),
          next: apps.length ? "Call get_status with an app's id." : closing || "Read the guide `start`, then call create_app.",
        });
      }
      return inApp(id, async (app, object) => {
        const [keys, publicKeys, { boards, today, last, feedback }, has, hooks, steam, unusual, signing, waiting] = await Promise.all([
          keysOf(env.DB, app),
          publicKeysOf(env.DB, app),
          object.status(app.room),
          object.setup(),
          object.webhooks(),
          object.steam(),
          object.unusualCounts(),
          object.signingKeys(),
          object.proofCounts(),
        ]);
        const { streaks, currencies, goals, counters, rules, leagues, segments = [], config = [] } = has;
        const need = onIn({ ...has, steam_sync: steam.state !== "off" }).filter((name) => ["ask", "object"].includes(lineOf(name).needs));
        const live = keys.filter(({ works }) => works);
        // A game without a server needs no secret key: its public key sends the scores.
        const serverless = !live.length && (boards.length ? boards.every(({ unchecked }) => unchecked) : [...streaks, ...goals].some(({ unchecked }) => unchecked)) && publicKeys.some(({ revoked }) => revoked === null);
        // What is set up besides boards, by its keys only. get_setup has the settings.
        const sets = Object.entries({ streaks, currencies, goals, counters, rules, leagues, segments, config }).filter(([, list]) => list.length);
        const next = closing || (!boards.length && !sets.length
          ? "Read the guide `start`. Then call save_boards for boards, or save_setup for everything else, with check: true."
          : !live.length && !serverless
            ? `${makeKey} A game without a server needs no secret key: see the guide \`no_server\`.`
            : !serverless && !live.some(({ last_used }) => last_used)
              ? "Read the guide `events`. No key was used yet, so the game's server has not called us."
              : !last
                ? serverless
                  ? "No score got in from the game yet. Read the guide `no_server`."
                  : "A key works, but no event got in during the last 7 days. Check that the game's server sends results to /v1/events, and read the answer it gets: a request answered with 400 or 429 is not listed here."
                : boards.length && !boards.some(({ locked }) => locked)
                  ? "Events came, but no board has an entry. If the game sends scores, call list_events for the reason."
                  : serverless
                    ? "All set. read_board shows the scores."
                    : "All set. list_events shows what counted.");
        const when = (time: number | null) => time && new Date(time).toISOString();
        return say({
          app: app.id,
          name: app.name,
          ...(app.test_of && { test_of: app.test_of }),
          access,
          studio,
          api: `${env.AUTH_ORIGIN}/v1`,
          boards,
          ...Object.fromEntries(sets.map(([name, list]) => [name, list.map(({ key }) => key)])),
          ...(hooks.webhooks.length > 0 && {
            webhooks: hooks.webhooks.map(({ id, url, events, off, failing_since }) => ({ id, url: shortUrl(url), events, off, failing_since })),
            // No body: it names players.
            last_messages: hooks.messages.slice(0, 5).map(({ webhook, type, created_at, state, tries, status, next_try_at }) => ({ webhook, type, created_at, state, tries, status, next_try_at })),
          }),
          keys: live.map(({ name, prefix, kind, created, last_used, revoked }) => ({ name, prefix, kind, created: when(created), last_used: when(last_used), ...(revoked && { stops: when(revoked) }) })),
          public_keys: publicKeys.filter(({ revoked }) => revoked === null).map(({ key, name, origins, created }) => ({ key, name, origins, created: when(created) })),
          today, // `used`: percent of the app's own limit for scores and changes. get_limits has all of them.
          last_event: last,
          // How many wait, and nothing of what they say: a player could write orders for an agent there.
          ...(feedback && { feedback }),
          ...(Object.keys(unusual).length > 0 && { unusual_scores: unusual }), // The same: a number for each board. The person sees who it is on the page of the board.
          ...(Object.keys(waiting).length > 0 && { waiting_scores: waiting }), // The same. A proof is a text of a stranger.
          ...(signing.length > 0 && { signing_keys: signing.length }), // How many, and never a key: a person reads it under Keys and webhooks.
          ...(need.length > 0 && { players_need: need }), // What is on that players have to say yes to, or can say no to: guide `privacy`.
          ...(steam.state !== "off" && { steam }), // Whether scores go to Steam, with counts. Never a SteamID.
          player_sign_in: (await playerAccounts(env, app, has.sign_in ?? {})).ways, // What each way still needs, in words. Never an id or an address.
          next,
        });
      });
    },
  );

  tool(
    "get_limits",
    {
      title: "Show the spending limits",
      does: "Shows how much of each Cloudflare product this studio used today and this month, and the limits that the studio set. With `app` it shows the same for one app. You can only read them: an owner or an admin changes them in the settings of the studio or of the app. `limit: null` means that there is no number at this level, so the one above counts. `full` says that calls are refused now, and `level: copy` that the limit is one of the whole copy. This tool does not show how much of that one is used. Object time (`busy`) is in GB-seconds and stored data in bytes.",
      input: z.strictObject({ app: app.optional() }),
    },
    async ({ app: id }) => {
      const app = id ? await appIn(env.DB, who, id) : null;
      if (id && !app) return no("no_app");
      found = app?.id;
      const { settings: _, lines, ...said } = await limitsOfLevel(env.DB, id ? { app: id } : { studio: who.workspace });
      const answer = say({ ...(id ? { app: id } : { studio }), ...said, limits: lines });
      return app ? about(app, answer) : answer;
    },
  );

  tool(
    "create_app",
    { title: "Create an app", does: `Creates an app for one game, in the studio of this connection. The same name again returns the app that exists. A studio has room for ${STUDIO_LIMITS.apps} apps, unless the operator of this service set another number. For an app to try things in, call create_test_app instead.`, input: z.strictObject({ name }), needs: "manage" },
    async ({ name }) => {
      const app = await createApp(env.DB, who, name);
      return app ? say({ app: app.id, name: app.name, studio, next: "Note this app id in your project notes. Then read the guide `boards`, and call save_boards with check: true." }) : no(await whyNoApp(env.DB));
    },
  );

  tool(
    "save_boards",
    {
      title: "Save boards",
      does: "Creates boards, and changes boards that have no entries yet. All of them are saved, or none. With `check: true` nothing is saved, and `reads` says in plain words what each board will do. Show that to the person before you save. To change a board, take its settings from get_status and leave out `locked`: a setting that you leave out gets its default. These stay as they are when you leave them out: `description`, `icon`, `banner`, `list_from`, `public`, `page`, `archived`, `least`, `most`, `run_code`, `least_seconds`, `most_each_second`, `unchecked`, `teams`, `shown`, `prizes`, `steam`, `unusual`, `signed`, `proof` and `keep_periods`. So send `public: false` to close a board. " + UNCHECKED + STEAM + KEEPS,
      input: z.strictObject({ app, boards: z.array(board).min(1).max(20), check: z.boolean().default(false) }),
      needs: "boards",
      destructive: true, // It can replace the settings of an empty board.
    },
    async ({ app: id, boards, check }) =>
      inApp(id, async (app, object) => {
        if (!manage && opensUp({ boards }, { boards: await object.boards() })) return no("not_allowed");
        const said = await noteChange(env.DB, who, app, await object.saveBoards(boards, check, app.room));
        if ("saved" in said) return say(said);
        const { refused, ...more } = said;
        return no(refused as Reason, more);
      }),
  );

  tool(
    "get_setup",
    {
      title: "Show the setup",
      does: "Everything that an app is set up with: boards, streaks, currencies, goals, counters, rules, leagues, player segments (`segments`), live config (`config`), guest_days, daily_draw_size when it is not 3, the other times that were made shorter (quiet_days, feedback_days, ledger_days, log_days), names, checks, check_config with the wording that is not ours, show_platforms, privacy_url, unique_visitors, sign_in, saves, feedback, friends, online, teams and studio_from, with every setting. Read it before you change one with save_setup or save_boards.",
      input: z.strictObject({ app }),
    },
    async ({ app: id }) => inApp(id, async (_app, object) => say({ app: id, ...(await object.setup()) })),
  );

  tool(
    "save_setup",
    {
      title: "Save the setup",
      does: "Creates and changes streaks, currencies (points and levels), goals (achievements and quests), counters, rules, leagues, player segments, boards and live config: all of it, or none. All but rules and player segments can have a description, an icon and a banner (guide `looks`). What you leave out stays as it is, and nothing is deleted, except a value of live config. Always call it with `check: true` first: nothing is saved, `reads` says in plain words what each thing will do, and `turned_off` lists what `complete` would turn off. Show both to the person, then save. A setting that you leave out of an item gets its default, so take an item to change from get_setup. These settings of a board stay as they are when you leave them out: `description`, `icon`, `banner`, `list_from`, `public`, `page`, `archived`, `least`, `most`, `run_code`, `least_seconds`, `most_each_second`, `unchecked`, `teams`, `shown`, `prizes`, `steam`, `unusual`, `signed`, `proof` and `keep_periods`. So send `public: false` to close a board. Once players have something from an item, only some of it can change, and the refusal names the rest. Ask the person before you set `public: true`. On a counter it needs an owner or an admin, and stays as it is when you leave it out. A rule with `app`, and `studio_from`, reach another app, and need an owner or an admin. Read the guides `streaks`, `points`, `goals`, `rules` or `leagues` first. " + UNCHECKED + STEAM + KEEPS,
      // All of the setup of the API, so that a new list cannot be left out here.
      input: setup.omit({ $schema: true }).extend({
        app,
        guest_days: setup.shape.guest_days.describe("Days after which a quiet guest goes. Only an owner or an admin of the studio can change it."),
        quiet_days: setup.shape.quiet_days.describe("Days after which an inactive player goes, with everything they have. Fewer days than now can delete players at the next daily cleanup, so ask the person first. Only an owner or an admin can change it, and the three below."),
        feedback_days: setup.shape.feedback_days.describe("Days for which a message from a player is kept. Fewer days also apply to the messages that are there. The notice in the game must say the same number."),
        ledger_days: setup.shape.ledger_days.describe("Days for which the history of points and the daily totals of each currency are kept. Balances stay."),
        log_days: setup.shape.log_days.describe("Days for which the log of the last events is kept. A shorter log also gives `replay` less to count."),
        names: setup.shape.names.describe(
          `Player names, and names of teams. \`true\` turns them on. An object turns them on with settings, and what it leaves out stays: \`number\` is \`shared\` (players may share a name, and all but the first show a number such as Ann#7310), \`always\` or \`never\` (a taken name is refused), \`longest\`, \`spaces\`, \`characters\` (\`plain\`: letters of any language, digits and \`_\`; \`marks\`: also \`-\` and \`'\`; \`english\`: only A to Z, digits and \`_\`, which shuts out most names of the world), \`from\` (\`server\`: only the developer's server sets names; \`signed_in\` or \`everyone\`: players choose them in the game, and a name in an event changes nothing), \`change_days\` (how long a player waits between two changes, and with 7 more days how long a last name stays reserved), \`allow\` and \`refuse\`. On: a player can have a public nickname, and whoever can read a board or a league of this app sees it, on a public board anybody. We cannot tell a real name from a nickname. \`false\` or \`null\` deletes every stored name. Ask the person before you change any of it. Only an owner or an admin of the studio can change it. ${needLine("names")}`,
        ),
        checks: setup.shape.checks.describe("AI checks, off by default. `{ names: true }` has an AI model on Cloudflare look at each new name of a player or a team before it is public. It needs `names`, and it is not for a game with its own moderation. Ask the person before you turn it on. Only an owner or an admin can turn it on or off. The person reads what it refused on the Players page, and no tool shows you a name. Guide `names`. " + needLine("name_checks") + " `{ feedback: true }` has the model mark new messages from players that look rude or like spam. " + needLine("feedback_checks") + " `{ calls: true }` lets the developer's server send texts and pictures to `POST /v1/check`. " + needLine("sent_checks") + " `{ country: true }` has the check of names also ask what a name says in the player's country. It works only while `names` is on, and nobody has measured it yet. " + needLine("name_country") + " Read the guide `checks` first."),
        check_config: setup.shape.check_config.describe("The person's own wording of the AI checks, for `names`, `messages`, `texts` and `pictures`. A part that you send replaces that part whole, so first take what is there from get_setup. A field that you leave out of a part is ours, `null` brings back ours, and a part that you leave out stays. Nobody tested another wording than ours, and a high `refuse_from` nearly turns a check off, so show the person the words and ask before you save. Ask about the text or the picture, never about the person who made it. The page of the app can try a wording first. Only an owner or an admin can change it. The guide `checks` has our wording."),
        show_platforms: setup.shape.show_platforms.describe("On: players can see on which platforms the game is opened, in percent, everywhere and in their own country. It comes from the counts of opens and never from a player. Only an owner or an admin can turn it on. Guide `stats`. " + needLine("platforms")),
        privacy_url: setup.shape.privacy_url.describe("The https address of the privacy notice of this game. The pages of its boards and its score cards link to it. Ask the person for it, and never make one up. `null` takes it away, but not while `unique_visitors`, codes by email or the sign-in page is on. Only an owner or an admin can change it."),
        unique_visitors: setup.shape.unique_visitors.describe("On: a web game can count unique visitors, only of those who say yes. `get_stats` already has active players without this. Off by default. It needs `privacy_url`. Only an owner or an admin can turn it on. Guide `privacy`. " + needLine("unique_visitors")),
        sign_in: setup.shape.sign_in.describe("Sign-in with a code by email (`email`), and the sign-in page of this app (`page`, `null` turns it off). What you leave out stays, also inside `page`. Both need `privacy_url`, and the page needs `contact`, which players see. Ask the person for the contact, the notice and every address in `returns`, and never make one up. `get_status` says in `player_sign_in` what is missing. No tool sends a code or shows an address of a player. Only an owner or an admin can change it. Read the guide `player_accounts` first. " + needLine("email_codes") + " " + needLine("sign_in_page")),
        person_agreed: z.array(z.enum(FEATURES as [Feature, ...Feature[]])).max(FEATURES.length).optional().describe("Only after your person said yes in this conversation: the features from `needs` of an `ask_the_person` answer, such as `unique_visitors`. The change log says that you claimed it."),
        saves: setup.shape.saves.describe("Game saves: `from: \"server\"` lets only the person's server save a player's progress, and `from: \"game\"` also the game itself. `room_mb` is the room for all saves together. Ask the person before you change it, and read the guide `saves`. `null` turns saves off, and what players saved is deleted 30 days later. No tool shows you a save. Only an owner or an admin can change it. " + needLine("saves")),
        feedback: setup.shape.feedback.describe("On: players can send the developer short messages from the game. No tool shows you one: the person reads them on the Feedback page of the app. Ask the person before you turn it on, and build the notice and the list that the guide `feedback` describes. Off takes no new messages and deletes none. Only an owner or an admin can turn it on. " + needLine("feedback")),
        friends: setup.shape.friends.describe("Friends, followers and blocks. `codes`: players become friends only by a code that one gives to the other. `open`: they can also send requests and follow players who allow it. `null` turns friends off and deletes every friend, follower, request and block, and going from `open` to `codes` deletes the requests and followers, so ask the person first. Build the Remove and Block buttons that the guide `friends` describes before you turn it on. No tool shows you who is friends with whom. Only an owner or an admin can change it. " + needLine("friends")),
        online: setup.shape.online.describe("On: friends can see who of them is online. It needs `friends`, and it is off for each player until that player turns it on. Off ends what every player chose, so ask the person first. Build the switch for the player, and read the guide `online` before you turn it on. No tool shows you who is online. Only an owner or an admin can change it. " + needLine("online")),
        teams: setup.shape.teams.describe("`{ size }` turns teams on, with the most members of one. `null` turns them off and removes nothing. Read the guide `teams` first."),
        segments: setup.shape.segments.describe("Player segments: named groups of players, each by a condition `when`. A rule or a value of live config can then name one. Only an owner or an admin can change who is in one that live config names. Read the guide `segments` first. " + needLine("segments")),
        config: setup.shape.config.describe(
          "Live config: named values that every copy of the game reads when it starts. Anyone with the public key can read them, so never put a secret, or a player's id or name, in one. `value: null` removes a value. A value that you leave out stays, except with `complete`: then a `config` that you send is the whole list, and the rest is removed. Only an owner or an admin of the studio can change one. Read the guide `config` first.",
        ),
        complete: setup.shape.complete.describe("True when this is the whole setup, such as a file of the repo: what it leaves out is turned off."),
        replay: setup.shape.replay.describe("With `check: true`: also count the app's last events again with this setup. The answer has counts only."),
        studio_from: setup.shape.studio_from.describe("Ids of other apps of the studio whose rules may count actions here, from get_status. " + needLine("studio")),
      }),
      needs: "boards",
      destructive: true, // It can replace settings, `names: false` or null deletes every name, `friends` off deletes every friend, `online` off ends what players chose, and fewer guest_days or quiet_days remove players sooner.
    },
    async ({ app: id, person_agreed = [], ...sent }) => {
      if (sent.replay && !sent.check) return no("bad_request", { message: "`replay` needs `check: true`." });
      return inApp(id, async (app, object) => {
        const saved = manage && !sent.unique_visitors && !sent.sign_in && !sent.online && !appsNamed(sent).length ? null : await object.setup();
        if (saved && !manage && (reachesOut(sent, saved) || opensUp(sent, saved))) return no("not_allowed");
        // Refused once, so that the agent asks: a warning in a description is easy to miss. An agent can still claim a yes that nobody gave, and then the log says so.
        const ask = saved && !sent.check ? turnsOn(sent, saved).filter(asksPerson) : [];
        const unasked = ask.filter((name) => !person_agreed.includes(name));
        if (unasked.length) return no("ask_the_person", { needs: needsOf(unasked, env.AUTH_ORIGIN) });
        const said = sent.replay ? await object.replay(sent, app.room) : await object.saveSetup(sent, app.room);
        const line = setupLine(said);
        await noteChange(env.DB, who, app, said, line && ask.length ? `${line} !${ask.join()}` : line);
        if ("saved" in said) return say(said);
        const { refused, ...rest } = said;
        return no(refused as Reason, rest);
      });
    },
  );

  tool(
    "count_segments",
    {
      title: "Count the player segments",
      does: "Counts how many players are in each player segment of an app, and returns the title, the condition in words and the size. A size from the last hour is not counted again. A count reads every player, so it can use up much of the reads that a free Cloudflare plan has in a day. It never says who is in a segment: the developer's server reads that, or an owner or an admin saves it as a file in the app.",
      input: z.strictObject({ app }),
      needs: "boards", // It uses the day's budget, and saves the sizes.
    },
    async ({ app: id }) =>
      inApp(id, async (app) => {
        const said = await countSegments(env, app);
        if ("segments" in said) return say(said);
        const { refused, ...rest } = said;
        return no(refused, rest);
      }),
  );

  tool(
    "simulate",
    {
      title: "Try the setup with made-up players",
      does: "Only for a test app, from create_test_app. Plays up to 90 days with made-up kinds of players, on the setup of the test app or on a draft in `setup`, and saves nothing. Use it before you save points, levels or goals, to see who reaches what, and when. The answer has balances, levels, goals and streaks by day, and warnings. Read the guide `simulator`.",
      input: simulate.extend({ app }),
      needs: "boards", // It saves nothing, and it uses the day's budget.
    },
    async ({ app: id, ...sent }) =>
      inApp(id, async (app, object) => {
        if (app.test_of === null) return no("not_a_test_app");
        const said = await object.simulate(sent, app.room);
        if ("players" in said) return say(said);
        const { refused, ...rest } = said;
        return no(refused as Reason, rest);
      }),
  );

  tool(
    "create_test_app",
    {
      title: "Create the test app",
      does: "Creates the test app of a live app: the same setup except `unique_visitors` and `studio_from`, no players, its own keys and a clock that can move forward. Use it to try the game without test results on the real boards. Again returns the one that exists. Read the guide `test_app`.",
      input: z.strictObject({ app }),
      needs: "manage",
    },
    async ({ app: id }) =>
      inApp(id, async (app) => {
        if (app.test_of !== null) return no("bad_request", { message: "This is a test app. Call create_test_app with the id of its live app." });
        const test = await createTestApp(env, who, app);
        if (test === null && (await whyNoApp(env.DB)) === "service_ending") return no("service_ending");
        if (test === null) return no("too_many_apps", { message: `The studios of one owner can make ${NEW_APPS_A_DAY} new test apps a day. Try again after midnight UTC.` });
        if (test === "name_taken") return no("name_taken", { message: "Another app has the name of this app with (test) after it. Rename that app first." });
        if ("refused" in test) {
          const { refused, ...rest } = test;
          return no(refused as Reason, rest);
        }
        return say({ app: test.id, name: test.name, test_of: app.id, next: `${who.key ? makeKey : "Make a key for this app and call add_key with its id."} Webhooks are not copied: ${who.key ? "the person sets one" : "call save_webhook"} for it if the game uses them.` });
      }),
  );

  tool(
    "get_profile",
    {
      title: "Read the profile",
      does: "What an app is, in the same form for every app: its type, name, texts, categories, platforms, languages and more, with its screenshots by their description. `null` means that it has none yet. Read it before `save_profile`.",
      input: z.strictObject({ app }),
    },
    async ({ app: id }) => inApp(id, async (app) => (app.test_of === null ? say({ profile: await profileOf(env.DB, app.id) }) : no("test_app_profile"))),
  );

  tool(
    "save_profile",
    {
      title: "Save the profile",
      does: "Writes all the words of an app's profile. What you leave out becomes empty, so send back what `get_profile` gave, without `screenshots`, with your changes. Take the words from the game's own texts, and show them to the person first. Ask the person if it is made for children, and send `for_children` as true or false. `null` means that nobody answered yet. You cannot upload a screenshot: the person does that in the app. Read the guide `app_profile` first.",
      input: profile.safeExtend({ app }),
      needs: "manage",
      destructive: true, // It replaces what is there.
    },
    async ({ app: id, ...words }) =>
      inApp(id, async (app) => {
        const said = await saveProfile(env, who, app, words);
        if (!("refused" in said)) return say({ saved: true, ...said });
        const { refused, ...rest } = said;
        return no(refused!, rest);
      }),
  );

  tool(
    "save_webhook",
    {
      title: "Set a webhook",
      does: "Sets where we send messages about closed periods, streaks at risk, goals, levels, league moves, what a rule tells, that a player sent a message (never its text), and that a player was deleted, so that the developer's server can delete them too. The messages name players, so use only the developer's own server, and ask the person to confirm the address first. " + needLine("webhooks") + " " + needLine("reminders") + " Without `id` it adds the address, or changes the webhook that has the same address. It never answers with the secret: the person reads it on the Keys and webhooks page of the app, or their server reads it with GET /v1/webhooks and the secret key. Read the guide `webhooks` first.",
      input: z.strictObject({ app, id: webhook.shape.id.describe("Of a webhook that exists, from get_status."), url: webhook.shape.url.describe("The https address on the developer's server."), events: webhook.shape.events, off: webhook.shape.off.describe("True sends nothing more. False turns it on again.") }),
      needs: "manage",
      destructive: true, // It can point the messages elsewhere.
    },
    async ({ app: id, ...asked }) =>
      inApp(id, async (app, object) => {
        const said = await object.saveWebhook(asked, app.room);
        if (!("secret" in said)) return no((said as { refused: Reason }).refused);
        await trail(env.DB, who, "webhook.save", app.id, true).run();
        const { id: hook, url, events, off, failing_since } = said;
        return say({
          saved: true,
          id: hook,
          url: shortUrl(url),
          events,
          off,
          failing_since,
          secret: `Not shown here. The person reads it on the Keys and webhooks page of the app, or their server reads it with GET ${env.AUTH_ORIGIN}/v1/webhooks and the secret key. Store it as a secret of the server.`,
        });
      }),
  );

  tool(
    "add_key",
    {
      title: "Register a key",
      does: "Registers a secret key that was made on the developer's machine. Send its first 12 characters and its hash, never the key. `kind` says what it may do, and cannot change later. Pick the one with the fewest rights that is enough. The guide `key` has the script and the kinds.",
      input: z.strictObject({ app, name: name.describe('Where the key is used, such as "live server".'), prefix, hash: keyHash, kind: z.enum(SECRET_KINDS).default("full").describe("full: every call. send: only what a game server sends while people play. read: only reads, also of player data.") }),
      needs: "manage",
    },
    async ({ app: id, ...key }) =>
      inApp(id, async (app) => {
        const result = await addKey(env.DB, who, app, key);
        if (typeof result === "string") return no(result);
        const { fresh, ...added } = result;
        if (fresh) waitUntil(notify(env, who.user, "key"));
        return say({ added: true, ...added, next: "Read the guide `events`. The key works from the next request on." });
      }),
  );

  tool(
    "rotate_key",
    {
      title: "Rotate a key",
      does: "Gives a secret key a new secret under the same name and with the same `kind`, and stops the old one. Make the new key on the developer's machine first, as the guide `key` says. With `overlap: true` the old one works for 24 more hours, so that the server can change over. With `false` it is refused from the next request on: use that for a key that leaked. `name` and `prefix` are those of the old key in get_status.",
      input: z.strictObject({ app, name, prefix, new_prefix: prefix, hash: keyHash, overlap: z.boolean().describe("true: the old key works for 24 more hours. false: it stops now.") }),
      needs: "manage",
      destructive: true,
    },
    async ({ app: id, ...key }) =>
      inApp(id, async (app) => {
        const result = await rotateKey(env.DB, who, app, key);
        if (typeof result === "string") return no(result);
        const { fresh, old_stops, ...turned } = result;
        if (fresh) waitUntil(notify(env, who.user, "key_rotated"));
        return say({ rotated: true, ...turned, old_key: old_stops === null ? "It has stopped." : `It works until ${new Date(old_stops).toISOString()}.`, next: "The new key works from the next request on. Check that the game's server has it." });
      }),
  );

  tool(
    "revoke_key",
    {
      title: "Stop a key",
      does: "Stops a secret key at its next request, for ever. A game that still uses it can no longer send scores. The name and the prefix must both match get_status.",
      input: z.strictObject({ app, name, prefix }),
      needs: "clear",
      destructive: true,
    },
    async ({ app: id, ...key }) =>
      inApp(
        id,
        async (app) => {
          if (!(await revokeKey(env.DB, who, app, key))) return no("no_key");
          waitUntil(notify(env, who.user, "key_revoked"));
          return say({ revoked: true, ...key });
        },
        true,
      ),
  );

  tool(
    "add_public_key",
    {
      title: "Make a public key",
      does: "Makes a key that a web page may hold. It reads boards with `public: true`, live config, public counters and the catalog, and with a player token that player's own place and progress. It also lets the game send scores to boards with `unchecked`, and actions for streaks and goals with it. Both can be faked, so ask the person before you make a key. It is no secret, and get_status shows it again. The guides `web` and `no_server` have the code.",
      input: z.strictObject({
        app,
        name: name.describe('Where the key is used, such as "website".'),
        origins: origins.describe("The websites that may use it, such as https://game.example, or http://localhost:5173 for work on a computer. An empty list allows no website, only phone games and servers."),
      }),
      needs: "manage",
    },
    async ({ app: id, ...asked }) =>
      inApp(id, async (app) => {
        const added = await addPublicKey(env.DB, who, app, asked);
        if (typeof added === "string") return no(added);
        const { key, name, origins } = added;
        return say({ added: true, key, name, origins, next: "Read the guide `web`. Without a player token the key reads boards with `public: true`, all of live config, public counters and the catalog, and the shares of platforms and the number of players online if those are on. It sends scores only to boards with `unchecked`, and actions only for streaks and goals with it: see the guide `no_server`. Before the game counts opens or signs players in, read the guide `privacy`: players may have to say yes first." });
      }),
  );

  tool(
    "revoke_public_key",
    {
      title: "Stop a public key",
      does: "Stops a public key within seconds, for ever. A page or a game that still uses it can no longer show a board or send scores. Take the whole key from get_status.",
      input: z.strictObject({ app, key: z.string().regex(PUBLIC_KEY, "Send the whole public key, as get_status shows it.") }),
      needs: "clear",
      destructive: true,
    },
    async ({ app: id, key }) => inApp(id, async (app) => {
      if (!(await revokePublicKey(env.DB, who, app, key))) return no("no_public_key");
      await closeOnline(env, [app], key);
      return say({ revoked: true, key });
    }, true),
  );

  tool(
    "read_board",
    {
      title: "Show the top of a board",
      does: "The first 20 places of a board. Players show as random public handles. Without `period` it is the list of now. On a board for the last 24 hours or 7 days, no score on the list is from before `since`. A board with `teams` also answers `teams`: its first 20 teams, by handle, with the number of members.",
      input: z.strictObject({ app, board: boardKey, period: period.optional().describe("The first day of the period: the day, the Monday, the first of the month or the first day of the season."), segment: segment.optional() }),
    },
    async ({ app: id, board, period, segment }) =>
      inApp(id, async (_app, object) => {
        const said = await object.top(board, { period: period ? [period] : undefined, segment }, 20);
        if ("refused" in said) return no(said.refused as Reason, { board });
        // The names of teams stay out, as those of players do.
        const teams = segment ? undefined : await object.boardTeams(board, { period: period ? [period] : undefined }, 20, undefined, false);
        const clans = teams && "list" in teams ? { teams: teams.list.map(({ place, score, handle, members }) => ({ place, score, handle, members })) } : {};
        return say({ board, period: said.period[0] || null, ...(said.since && { since: said.since }), players: said.of, list: said.list.map(({ place, score, tiebreak, handle }) => ({ place, score, tiebreak, handle })), ...clans });
      }),
  );

  tool(
    "get_stats",
    {
      title: "Show the numbers of the game",
      does: "Counts only, by day in UTC: active, new and returning players, how often the game was opened, countries, platforms, how often each action was done, how many players started, finished and stopped in each goal, and how many players of the last 8 weeks came back. `totals` has each counter that all players share, with its number now. `null` means that it was not counted. `visitors` and `visitors_month` are browsers that said yes, only in a web game with `unique_visitors` on. Opens need code in the game that asks players first: read the guide `stats`.",
      input: statsPart.extend({ app }),
    },
    async ({ app: id, days }) =>
      inApp(id, async (_app, object) => {
        const [stats, totals] = await Promise.all([object.stats(days), object.totals(false)]);
        // A number for each day of each action would fill the agent's context. The days of the whole game stay.
        const short = days > 90 && { actions: stats.actions.map(({ by_day: _, ...line }) => line), note: "For more than 90 days, `actions` has no `by_day`. Ask for 90 days or fewer to get it." };
        return say({ ...stats, ...short, ...(totals.length && { totals: totals.map(({ counter, title, value, next_at, public: open }) => ({ counter, title, value, next_at, public: open })) }) });
      }),
  );

  tool(
    "list_events",
    {
      title: "Show the last events",
      does: "The last events that the game's server sent, newest first. Scores and actions that a game sends itself are not listed. With `refused: true`, only those where something was refused, which reach further back on a busy app. Each board says counted, kept (an earlier or better result stands) or refused, with the reason and what to do. An event with only actions has no scores here: the game's server got its streaks, points and goals in the answer.",
      input: z.strictObject({ app, limit: z.int().min(1).max(100).default(20), refused: z.boolean().default(false) }),
    },
    async ({ app: id, limit, refused: only }) =>
      inApp(id, async (_app, object) => {
        const why = (reason: string | null | undefined) => (reason ? { reason, message: REASONS[reason as Reason] } : {});
        const all = (await object.events()).filter(({ refused, scores }) => !only || refused || scores.some(({ result }) => result === "refused"));
        const events = all.slice(0, limit).map(({ received_at, refused, board, scores }) =>
          refused
            ? { received_at, result: "refused", board, ...why(refused) }
            : { received_at, scores: scores.map(({ board, period, result, reason }) => ({ board, period: period || null, result, ...why(reason) })) },
        );
        return say({ events, next: events.length ? undefined : `No ${only ? "refused event is in our list" : "event in the last 7 days"}. Not listed: the same event sent twice, scores that a game sends itself, and a request that was answered with 400, 401 or 429. Read those answers in the game's server.` });
      }),
  );

  return server;
}

/** Serves the version of 2026-07-28, and the older handshake without a session. */
export const mcpHandler = createMcpHandler(({ authInfo }) => serve(authInfo!.extra as Connection), {
  legacy: "stateless",
  responseMode: "json",
  maxRequestBodySize: 64 * 1024,
  onerror: (error) => report({ event: "mcp_error", name: error.name }),
});
