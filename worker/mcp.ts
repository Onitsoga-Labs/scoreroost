import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { env, waitUntil } from "cloudflare:workers";
import { z } from "zod";
import { appObject } from "./app-object";
import { codesOf } from "./app-object/log";
import { AWAY } from "./app-object/store";
import { actionTools, askShots, publishNews, saveShots } from "./agent-actions";
import { linkTools } from "./agent-links";
import { settingsTools } from "./agent-settings";
import { type App, WHOLE_KEY, addKey, appIn, appsOf, createApp, createTestApp, keysOf, opensUp, revokeKey, rotateKey, shut, trail, whyNoApp } from "./apps";
import { callDid, callWanted } from "./call-words";
import { oursInWords } from "./clef-words";
import type { Answer, Kit, Said } from "./by-agent";
import type { Connection } from "./connection";
import { may, whyNot } from "./gate";
import { D1_FULL, copyFull, full, limitsOfLevel } from "./guard";
import { googleKeyOf } from "./calls/purchases";
import { pushOfApp } from "./calls/push";
import { GUIDE, NOT_LISTED, askForKey, guide } from "./guide";
import { notify } from "./mail";
import { RECENT, SETUP_BYTES } from "./numbers";
import { closeOnline } from "./online";
import { NEW_APPS_A_DAY, STUDIO_LIMITS } from "./plans";
import { countSegments } from "./count-segments";
import { noteChange, setupLine } from "./changes";
import { CREATIONS_OFF_DAYS } from "./end-dates";
import { FEATURES, type Feature, NEAR_WARNING, appsNamed, asksPerson, lineOf, needLine, needsOf, onIn, turnsOn } from "./consent";
import { playerAccounts } from "./player-mail";
import { profileOf, saveProfile } from "./profile";
import { PUBLIC_KEY, addPublicKey, publicKeysOf, revokePublicKey } from "./public-keys";
import { REASONS, type Reason } from "./reasons";
import { report } from "./report";
import { type Setup as SetupSent, board, boardKey, messageId, newsInput, origins, period, profile, roomId, ruleKey, screenshots, segment, setup, simulate, source, statsPart, type TemplateInput, webhook } from "./schemas";
import { reachesOut } from "./studio";
import { SECRET_KINDS } from "./which-key";
import { issuesOf } from "./wire";

/** The templates of an agent as they are saved: one that is new or changed is off, and one that a person turned off stays off. */
function lastLook(sent: TemplateInput[], saved?: object) {
  const old = (saved as { templates?: TemplateInput[] } | undefined)?.templates ?? [];
  return sent.map((one) => (one.off || old.some((is) => JSON.stringify(is) === JSON.stringify(one)) ? one : { ...one, off: true }));
}

/** More items than this and get_setup names their keys only, until the agent asks for some. */
const MANY_ITEMS = 100;
/**
 * The server for coding agents. Every answer is built from named fields. It never holds a player's id, `look`, `show`, a raw event,
 * a player's name, a secret key, a hash or an email address of a player (the contact in `sign_in` is the developer's own): a player could write orders for the agent there.
 */
export const say = (value: object | string): Answer => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] });
export const no = (error: Reason, more: object = {}): Answer => ({ ...say({ error, message: REASONS[error], ...more }), isError: true });
/** What a call of our pages answered. `show` picks what the agent gets: some of those answers name people or players. */
export const passOn = ({ no, said }: Said, show: (said: any) => object): Answer => (no ? { ...say(said), isError: true } : say(show(said)));
/** For what costs money, reaches players or cannot be taken back: refused once, so that the agent asks. `what` says what will happen. */
export const askFirst = (agreed: boolean | undefined, what: string) => (agreed ? null : no("ask_first", { ask: what }));
export const agreed = z.boolean().optional().describe("Send `true` only after your person said yes in this conversation to what `ask` said.");

export const app = z.string().regex(/^[A-Za-z0-9_-]{16}$/, "Use an app id from get_status.").describe("The app's id, from get_status or create_app.");
const name = z.string().trim().min(1).max(60);
const prefix = z.string().regex(/^sr_sk_[A-Za-z0-9_-]{6}$/, "Send only the first 12 characters of the key. If you sent a whole key, never use it: make a new one.");
const keyHash = z.string().regex(/^[0-9a-f]{64}$/, "Send the SHA-256 hash in hex, 64 characters. If you sent a whole key, never use it: make a new one.");

const INSTRUCTIONS = `ScoreRoost keeps leaderboards, streaks, points, levels, goals, counters, rules and weekly leagues for games and apps, and runs multiplayer matches with matchmaking, ratings and tournaments (guides \`rooms\` and \`tournaments\`). Call \`get_status\` first, then \`guide\`. You set up apps, their rules, keys, webhooks, tournaments and gift codes here. If the person let you manage everything, you also change the settings of the studio and its apps, spending limits, live news and push: guide \`manage\`. The game's own server sends scores and actions over HTTPS with a secret key. A game without a server can send scores to boards marked \`unchecked\` (guide \`no_server\`), and actions for streaks and goals with the same mark. This connection reaches one studio, which \`get_status\` names. For another studio, the person must connect you again and pick it. Some features need a yes from the players, a line in the privacy notice, or a way to refuse. When a tool answers \`ask_first\`, nothing has changed: tell your person what \`ask\` says, wait for a clear yes, and only then send the same call with \`person_agreed: true\`. A picture, a key or a secret goes through \`make_link\` as a file. Never open a key file and never print a secret. Read the guide \`privacy\` before you turn on a feature, and before you add code to a game that sends or stores something. If players must say yes first, or a tool says to ask your person, tell your person what it needs and wait for the answer. If it only needs a line in the notice or a way to refuse, go on, and tell your person at the end. Don't add a banner where the guide names no need.`;

const KEY_INSTRUCTIONS = " This connection has an agent key. It cannot make a secret key, a public key or a webhook, and it cannot change the settings of the studio, spending limits, push, live news or gift codes, or cancel a tournament: ask the person to do that in the app.";

const STEAM = " `steam` on a board is the id of a leaderboard on Steam, and on a goal a list of API names of achievements there. Scores of players who agreed then go to Steam, where everybody sees them, so ask the person before you set it. Only an owner or an admin of the studio can.";
/** For both tools that save a board. Nothing brings back what this deletes. */
const KEEPS = " `keep_periods` deletes the results of older periods for good, so tell the person that, and how many stay, and save it only after they said yes. It needs an owner or an admin.";
/** What both tools that save boards say of the mark. An agent must not set it on its own. */
const UNCHECKED = "`unchecked: true` on a board lets the game itself send its scores, and on a streak or a goal its actions, with the app's public key, for a game without a server. Anybody can take that key from the game, so they can be faked. A streak or a goal with it can give nothing that is checked, such as points (`unchecked_pays`). Ask the person before you set it. Only an owner or an admin of the studio can set it, or change what has it. " + needLine("guest") + " A board with `public: true` can be read by anybody. " + needLine("boards");

/** The rest of a webhook's address can hold a key of the developer's own. */
const shortUrl = (url: string) => `${new URL(url).origin}/…`;

function serve(who: Connection) {
  const server = new McpServer({ name: "scoreroost", title: "ScoreRoost", version: "1.0.0" }, { instructions: INSTRUCTIONS + (who.key ? KEY_INSTRUCTIONS : "") });
  /** What an agent key cannot call: what gives out something that would work on after the key has ended, and what a person has to be asked about. It may still stop keys. */
  const barred = new Set<string>();
  if (who.key) {
    // The list leaves these tools out. The server's own way to do that would also lose the answer of a call, which says who can.
    const { server: inner } = server;
    const set = inner.setRequestHandler.bind(inner) as (method: string, handler: (...asked: unknown[]) => unknown) => void;
    inner.setRequestHandler = ((method: string, handler: (...asked: unknown[]) => { tools: { name: string }[] }) =>
      set(method, method === "tools/list" ? (...asked) => ({ tools: handler(...asked).tools.filter(({ name }) => !barred.has(name)) }) : handler)) as typeof inner.setRequestHandler;
  }

  // Our tools never change while an agent is there. Else it could hold a request open to wait for that, also after its person stopped it. Not among the options above: the list would then be set up before the lines above can change it.
  server.server.registerCapabilities({ tools: { listChanged: false } });

  const makeKey = (id: string, test: boolean) => who.key ? askForKey(`${env.AUTH_ORIGIN}/app/${id}/keys`, test) : "Read the guide `key`, then make a key and call add_key.";
  const manage = may(who.role, "manage", who.state);
  const closing = who.state === "closing" && `This studio is closing${who.state_until ? `, on ${new Date(who.state_until).toISOString().slice(0, 10)}` : ""}. You can only read here, and stop or remove things, such as keys and webhooks.`;
  const studio = { name: who.studio, role: who.role, ...(closing && { closing }) }; // `role`: of the person.

  const request = crypto.randomUUID(); // The Worker takes one call in each request, so this names the call.
  /** The app that the gate found, for our lines in the log: any other id is only what somebody typed. */
  let found: string | undefined;
  /** An answer about an app also says which app of which studio it is about, after what was asked for. */
  const about = (app: App, said: Answer) => {
    if (said.content.length > 1) return said; // It says already which app it is about: a new test app, and not its live one.
    said.content.push(...say({ studio: who.studio, app: app.id, name: app.name }).content);
    return said;
  };

  /** One tool. A failure says nothing about its cause to the agent, and our log gets one line for each call, without what was sent or answered. */
  const tool: Kit["tool"] = (id, { title, does, input, ...kind }, run) => {
    if (who.key && (kind.noKey || kind.manage)) barred.add(id);
    const annotations = { title, readOnlyHint: !kind.needs, destructiveHint: !!kind.destructive, idempotentHint: !kind.again, openWorldHint: false };
    const call = async (given: unknown) => {
      if (barred.has(id)) return no(kind.manage ? "not_managing" : "not_with_a_key");
      // Some tools do several things, and only look when they `list`.
      if (kind.needs && !who.write && !(kind.needs === "read" && (given as { do?: string } | undefined)?.do === "list")) return no("read_only");
      if (kind.manage && !who.manage) return no("not_managing");
      const why = kind.needs && whyNot(who.role, kind.needs, who.state);
      if (why) return no(why);
      if (WHOLE_KEY.test(JSON.stringify(given))) return no("key_in_chat");
      try {
        const stop = kind.needs && !kind.takes ? await copyFull(env.DB, D1_FULL) : null;
        if (stop) return no("over_budget", stop);
        return await run(given as Parameters<typeof run>[0]);
      } catch (error) {
        if ((error as Error).message.endsWith(AWAY)) return no("closed_for_now"); // Nothing was written: worker/app.ts says the same to a game.
        report({ event: "tool_failed", tool: id, name: (error as Error).name, message: (error as Error).message, app: found, request });
        return no((error as { overloaded?: boolean }).overloaded === true ? "busy" : "internal");
      }
    };
    // A tool that an agent key cannot call takes anything, so that the answer is the reason and not a missing field.
    server.registerTool(id, { title, description: does, inputSchema: barred.has(id) ? z.looseObject({}) : (input as z.ZodObject), annotations }, async (given) => {
      const said = await call(given);
      const result = "isError" in said ? (JSON.parse(said.content[0]!.text) as { error: string }).error : "ok";
      console.log(JSON.stringify({ event: "tool_call", tool: id, app: found, connection: who.via, result, request }));
      return said;
    });
  };

  /** The one gate. An app that does not exist and an app of somebody else get the same answer. `takes`: it only stops a key, so it passes a suspended app and a full limit, as on our pages. */
  const inApp: Kit["inApp"] = async (id, run, takes = false) => {
    const app = await appIn(env.DB, who, id);
    if (!app) return no("no_app");
    found = app.id;
    const closed = takes ? null : shut(app);
    const stop = takes ? null : full(app, { writes: false, stranger: false });
    return about(app, closed ? no(closed) : stop ? no("over_budget", { product: stop.product, level: stop.level }) : await run(app, appObject(env, app)));
  };

  tool(
    "guide",
    {
      title: "Read the guide",
      does: "How to set up leaderboards, streaks, points, goals, teams, counters, rules, leagues, icons and webhooks, step by step, with code. Also crash reports, A/B tests and which versions of the game may play. Read `start` before you create anything, and a topic before you write code for it. The topic `templates` has ready setups, such as energy or a season pass.",
      input: z.strictObject({ topic: z.enum(Object.keys(GUIDE) as [keyof typeof GUIDE]).default("start") }),
    },
    async ({ topic }) => say(`${guide(topic, env.AUTH_ORIGIN, !!who.key)}${topic === "checks" ? `\n${oursInWords()}` : ""}`),
  );

  tool(
    "get_status",
    {
      title: "Show what exists",
      does: "Call this first. It names the one studio that this connection reaches. Without `app` it lists the apps. With `app` it shows the boards, streaks, currencies, goals, counters, rules, leagues, player segments and items and the keys of live config, how many items players own (a stack counts once, and it counts to 10,000), how often gift codes were used and still can be, the secret keys, the public keys, the webhooks with their last messages, in `players` how many players there are, also those without an event, and how many of them are new today, also by a name alone (it counts the newest 10,000), today's events and how many players had one, how many unusual scores wait for a person on each board, how many scores wait for the developer's server on each board, how many creations of players are shown, wait or were reported, how many tournaments are open, run, ended or were cancelled and why, with the number of players in those that are open or run, how many signing keys the game can use, how many news for players are live or a draft, in `social` how many invites to play were sent today, invite links are open, new players of the last 30 days were confirmed and players are in each kind of group (each count stops at 10,000), whether scores go to Steam, how many purchases came and were refunded today and whether Google's key for them works, how many crashes are open, the counts and the result of each A/B test, what each way to sign players in still needs, and the next step. In a test app those ways are `ready` without the ids of Google, Apple and the others, because it takes only made-up sign-ins.",
      input: z.strictObject({ app: app.optional() }),
    },
    async ({ app: id }) => {
      const access = !who.write || !may(who.role, "boards", who.state) ? "read only" : who.manage && manage ? "read, write and manage" : "read and write";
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
        const [keys, publicKeys, { boards, today: { last_line: _, ...today }, last, feedback, purchases, crashes }, has, hooks, steam, unusual, signing, waiting, { items_owned, gift_codes }, googleKey, social, { experiments }, built, cups, module, players, test] = await Promise.all([
          keysOf(env.DB, app),
          publicKeysOf(env.DB, app),
          object.status(app.room),
          object.setup(),
          object.webhooks(),
          object.steam(),
          object.unusualCounts(),
          object.signingKeys(),
          object.proofCounts(),
          object.itemCounts(),
          googleKeyOf(env.DB, app),
          object.socialCounts(),
          object.experiments(),
          object.creationCounts(),
          object.cupCounts(),
          object.rulesModule(),
          object.playerCounts(),
          app.test_of ? null : env.DB.prepare("SELECT id FROM app WHERE test_of = ? AND status <> 'deleting'").bind(app.id).first<{ id: string }>(),
        ]);
        const { streaks, currencies, goals, counters, rules, leagues, segments = [], config = [] } = has;
        const { items = [] } = has as { items?: { key: string }[] };
        const news = (has as { messages?: object }).messages ? (await object.listNews()).news : null;
        const need = onIn({ ...has, steam_sync: steam.state !== "off" }).filter((name) => ["ask", "object"].includes(lineOf(name).needs));
        const sellsAt = (has as Partial<SetupSent>).purchases?.google; // The package name at Google.
        const live = keys.filter(({ works }) => works);
        // A game without a server needs no secret key: its public key sends the scores.
        const serverless = !live.length && (boards.length ? boards.every(({ unchecked }) => unchecked) : [...streaks, ...goals].some(({ unchecked }) => unchecked)) && publicKeys.some(({ revoked }) => revoked === null);
        // What is set up besides boards, by its keys only. get_setup has the settings.
        const sets = Object.entries({ streaks, currencies, goals, counters, rules, leagues, segments, config, items }).filter(([, list]) => list.length);
        const next = closing || (!boards.length && !sets.length
          ? "Read the guide `start`. Then call save_boards for boards, or save_setup for everything else, with check: true."
          : !live.length && !serverless
            ? `${makeKey(app.id, !!app.test_of)} A game without a server needs no secret key: see the guide \`no_server\`.`
            : !serverless && !live.some(({ last_used }) => last_used)
              ? "Read the guide `events`. No key was used yet, so the game's server has not called us."
              : !last
                ? serverless
                  ? "No score got in from the game yet. Read the guide `no_server`."
                  : "A key works, but no event got in during the last 7 days. Check that the game's server sends results to /v1/events, and read the answer it gets. " + NOT_LISTED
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
          ...(test && { test_app: test.id }),
          access,
          studio,
          api: `${env.AUTH_ORIGIN}/v1`,
          boards,
          ...Object.fromEntries(sets.map(([name, list]) => [name, list.map(({ key }) => key)])),
          ...(hooks.webhooks.length > 0 && {
            webhooks: hooks.webhooks.map(({ id, url, events, off, failing_since, rules_fault }) => ({ id, url: shortUrl(url), events, off, failing_since, ...(rules_fault && { rules_fault }) })),
            // No body: it names players.
            last_messages: hooks.messages.slice(0, 5).map(({ number, webhook, type, created_at, state, tries, status, next_try_at }) => ({ number, webhook, type, created_at, state, tries, status, next_try_at })),
          }),
          ...(module && { rules_module: module }), // Which version judges matches, and what last went wrong. Never its code.
          keys: live.map(({ name, prefix, kind, created, last_used, revoked }) => ({ name, prefix, kind, created: when(created), last_used: when(last_used), ...(revoked && { stops: when(revoked) }) })),
          public_keys: publicKeys.filter(({ revoked }) => revoked === null).map(({ key, name, origins, created }) => ({ key, name, origins, created: when(created) })),
          players, // How many there are, also those without an event. Never who.
          today, // `used`: percent of the app's own limit for scores and changes. get_limits has all of them.
          last_event: last,
          // How many wait, and nothing of what they say: a player could write orders for an agent there.
          ...(feedback && { feedback }),
          ...(news && { news: { live: news.filter(({ state }) => state === "live").length, drafts: news.filter(({ state }) => state === "draft").length } }),
          ...(crashes && { crashes }), // The same: a stranger writes what is in a report.
          ...(experiments.length > 0 && { experiments: experiments.map(({ experiment, state, until, variants, verdict, winner, applied, reads }) => ({ experiment, state, until, variants: variants.map(({ variant, seen, did }) => ({ variant, seen, did })), verdict, winner, applied, reads })) }),
          ...(Object.keys(unusual).length > 0 && { unusual_scores: unusual }), // The same: a number for each board. The person sees who it is on the page of the board.
          ...(Object.keys(waiting).length > 0 && { waiting_scores: waiting }), // The same. A proof is a text of a stranger.
          ...(items_owned > 0 && { items_owned }), // Of all players together, a stack once, and 10,000 at most. Never who owns what.
          ...(gift_codes.batches > 0 && { gift_codes }), // Numbers only. No tool shows a code.
          // The same. A title, a code and a maker are for a person only.
          ...("creations" in has && { creations: { shown: built.shown, waiting: built.waiting, held: built.held, reported: built.reported, room_percent: built.room_percent } }),
          ...("tournaments" in has && { tournaments: cups }), // The same: how many, and never who is in one.
          ...(signing.length > 0 && { signing_keys: signing.length }), // How many, and never a key: a person reads it under Keys and webhooks.
          ...(purchases && { purchases: { today: purchases, ...(sellsAt && { google_key: googleKey?.package === sellsAt ? (googleKey!.wrong ?? "ok") : "missing" }) } }), // Counts, and the state of the key. Never a purchase, a player or the key.
          ...(Object.keys(social).length > 0 && { social }), // How many invites, links and players in groups. Never a code, a group that somebody is in, or a player.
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
      does: "Shows how much of each Cloudflare product this studio used today and this month, and the limits that the studio set. With `app` it shows the same for one app. `save_studio` and `save_app` change them. `limit: null` means that there is no number at this level, so the one above counts. `full` says that calls are refused now. Its `who` says which: `strangers` are calls that do not come from the developer's server, `reads` are calls that only read, also from that server, while its scores still count, and `all` is everything but deletions. `level: copy` says that the limit is one of the whole copy. This tool does not show how much of that one is used. Object time (`busy`) is in GB-seconds and stored data in bytes.",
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
      does: "Creates boards, and changes boards that have no entries yet. All of them are saved, or none. With `check: true` nothing is saved, and `reads` says in plain words what each board will do. Show that to the person before you save. To change a board, take its settings from get_status and leave out `locked`: a setting that you leave out gets its default. These stay as they are when you leave them out: `description`, `icon`, `banner`, `list_from`, `public`, `page`, `archived`, `least`, `most`, `run_code`, `least_seconds`, `most_each_second`, `unchecked`, `teams`, `shown`, `prizes`, `steam`, `unusual`, `signed`, `proof` and `keep_periods`. So send `public: false` to close a board. " + UNCHECKED + STEAM + KEEPS + " A board with `creations` has a list of scores for each thing that players built, and only an owner or an admin can set it: guide `creations`.",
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
      does: "Everything that an app is set up with: boards, streaks, currencies, goals, counters, rules, leagues, player segments (`segments`), live config (`config`), `items` and `item_use`, guest_days, daily_draw_size when it is not 3, the other times that were made shorter (quiet_days, feedback_days, ledger_days, log_days), names, checks, check_config with the wording that is not ours, show_platforms, privacy_url, unique_visitors, sign_in, saves, creations, feedback, friends, online, products and purchases (what a purchase at Apple or Google gives), messages, languages, teams, studio_from, `rooms`, `ladders`, `module_rooms` and `tournaments`, with every setting. With more than " + MANY_ITEMS + " items, `items` has their keys only: ask again with `items` for the settings of those that you need. Read it before you change one with save_setup or save_boards.",
      input: z.strictObject({ app, items: z.array(ruleKey).min(1).max(MANY_ITEMS).optional().describe(`The keys of the items to show with their settings, for an app with more than ${MANY_ITEMS} items.`) }),
    },
    async ({ app: id, items: asked }) =>
      inApp(id, async (_app, object) => {
        const setup = (await object.setup()) as { items?: { key: string }[] };
        const { items = [] } = setup;
        const shown = asked ? items.filter(({ key }) => asked.includes(key)) : items;
        // A thousand items with their settings are hundreds of KB, more than an agent can read.
        return say({ app: id, ...setup, ...(items.length && { items: shown.length > MANY_ITEMS ? shown.map(({ key }) => key) : shown }) });
      }),
  );

  tool(
    "save_setup",
    {
      title: "Save the setup",
      does: "Creates and changes streaks, currencies (points and levels), goals (achievements and quests), counters, rules, leagues, player segments, boards, live config, items, and the kinds of live matches (`rooms`) with their ratings (`ladders`), the kinds of module rooms (`module_rooms`), and `tournaments`: all of it, or none. All but rules and player segments can have a description, an icon and a banner (guide `looks`). What you leave out stays as it is, and nothing is deleted, except a value of live config. Always call it with `check: true` first: nothing is saved, `reads` says in plain words what each thing will do, and `turned_off` lists what `complete` would turn off. Show both to the person, then save. A setting that you leave out of an item gets its default, so take an item to change from get_setup. These settings of a board stay as they are when you leave them out: `description`, `icon`, `banner`, `list_from`, `public`, `page`, `archived`, `least`, `most`, `run_code`, `least_seconds`, `most_each_second`, `unchecked`, `teams`, `shown`, `prizes`, `steam`, `unusual`, `signed`, `proof` and `keep_periods`. So send `public: false` to close a board. Once players have something from an item, only some of it can change, and the refusal names the rest. Ask the person before you set `public: true`. On a counter it needs an owner or an admin, and stays as it is when you leave it out. A rule with `app`, and `studio_from`, reach another app, and need an owner or an admin. Read the guides `streaks`, `points`, `goals`, `rules` or `leagues` first. " + UNCHECKED + STEAM + KEEPS,
      // All of the setup of the API, so that a new list cannot be left out here.
      input: setup.omit({ $schema: true }).extend({
        app,
        guest_days: setup.shape.guest_days.describe("Days after which a quiet guest goes. Only an owner or an admin of the studio can change it."),
        quiet_days: setup.shape.quiet_days.describe("Days after which an inactive player goes, with everything they have. Fewer days than now can delete players at the next daily cleanup, so ask the person first. Only an owner or an admin can change it, and the three below."),
        feedback_days: setup.shape.feedback_days.describe("Days for which a message from a player is kept. Fewer days also apply to the messages that are there. The notice in the game must say the same number."),
        ledger_days: setup.shape.ledger_days.describe("Days for which the history of points and items and the daily totals of each currency are kept. Balances and what players own stay."),
        log_days: setup.shape.log_days.describe("Days for which the log of the last events is kept. A shorter log also gives `replay` less to count."),
        names: setup.shape.names.describe(
          `Player names, and names of teams. \`true\` turns them on. An object turns them on with settings, and what it leaves out stays: \`number\` is \`shared\` (players may share a name, and all but the first show a number such as Ann#7310), \`always\` or \`never\` (a taken name is refused), \`longest\`, \`spaces\`, \`characters\` (\`plain\`: letters of any language, digits and \`_\`; \`marks\`: also \`-\` and \`'\`; \`english\`: only A to Z, digits and \`_\`, which shuts out most names of the world), \`from\` (\`server\`: only the developer's server sets names; \`signed_in\` or \`everyone\`: players choose them in the game, and a name in an event changes nothing), \`change_days\` (how long a player waits between two changes, and with 7 more days how long a last name stays reserved), \`allow\` (exact names that pass), \`refuse\` (the developer's own blocked words) and \`unblock\` (default blocked words to take out; send the whole list, and \`[]\` puts all back). The app's settings show the default list under “Blocked names”. On: a player can have a public nickname, and whoever can read a board or a league of this app sees it, on a public board anybody. We cannot tell a real name from a nickname. \`false\` or \`null\` deletes every stored name. Ask the person before you change any of it. Only an owner or an admin of the studio can change it. ${needLine("names")}`,
        ),
        checks: setup.shape.checks.describe("AI checks, off by default. `{ names: true }` has an AI model on Cloudflare look at each new name of a player or a team before it is public. It needs `names`, and it is not for a game with its own moderation. Ask the person before you turn it on. Only an owner or an admin can turn it on or off. The person reads what it refused on the Players page, and no tool shows you a name. Guide `names`. " + needLine("name_checks") + " `{ feedback: true }` has the model mark new messages from players that look rude or like spam. " + needLine("feedback_checks") + " `{ calls: true }` lets the developer's server send texts and pictures to `POST /v1/check`. " + needLine("sent_checks") + " `{ country: true }` has the check of names also ask what a name says in the player's country. It works only while `names` is on, and nobody has measured it yet. " + needLine("name_country") + " `{ unseen: true }` lets a new name show when the model can't answer, before it was checked. It works only while `names` is on. Without it the name stays hidden and waits. Ask the person before you turn it on, because a bad name can then be public. Read the guide `checks` first."),
        check_config: setup.shape.check_config.describe("The person's own wording of the AI checks, for `names`, `messages`, `texts` and `pictures`. A part that you send replaces that part whole, so first take what is there from get_setup. A field that you leave out of a part is ours, `null` brings back ours, and a part that you leave out stays. Nobody tested another wording than ours, and a high `refuse_from` nearly turns a check off, so show the person the words and ask before you save. Ask about the text or the picture, never about the person who made it. The page of the app can try a wording first. Only an owner or an admin can change it. The guide `checks` has our wording."),
        show_platforms: setup.shape.show_platforms.describe("On: players can see on which platforms the game is opened, in percent, everywhere and in their own country. It comes from the counts of opens and never from a player. Only an owner or an admin can turn it on. Guide `stats`. " + needLine("platforms")),
        privacy_url: setup.shape.privacy_url.describe("The https address of the privacy notice of this game. The pages of its boards and its score cards link to it. Ask the person for it, and never make one up. `null` takes it away, but not while `unique_visitors`, codes by email or the sign-in page is on. Only an owner or an admin can change it."),
        unique_visitors: setup.shape.unique_visitors.describe("On: a web game can count unique visitors, only of those who say yes. `get_stats` already has active players without this. Off by default. It needs `privacy_url`. Only an owner or an admin can turn it on. Guide `privacy`. " + needLine("unique_visitors")),
        sign_in: setup.shape.sign_in.describe("Sign-in with a code by email (`email`), and the sign-in page of this app (`page`, `null` turns it off). What you leave out stays, also inside `page`. Both need `privacy_url`, and the page needs `contact`, which players see. Ask the person for the contact, the notice and every address in `returns`, and never make one up. `get_status` says in `player_sign_in` what is missing. No tool sends a code or shows an address of a player. Only an owner or an admin can change it. Read the guide `player_accounts` first. " + needLine("email_codes") + " " + needLine("sign_in_page")),
        person_agreed: z.array(z.enum(FEATURES as [Feature, ...Feature[]])).max(FEATURES.length).optional().describe("Only after your person said yes in this conversation: the features from `needs` of an `ask_the_person` answer, such as `unique_visitors`. The change log says that you claimed it."),
        messages: setup.shape.messages.describe("Messages to players in the game. `templates` are texts that the app sends by itself when something happens (`on`). A template that is new or changed here is saved with `off: true`, because a person looks at it first. `push` rings on phones and in browsers, and a person turns it on or off and changes it on the Push page of the app. A connection that may manage everything can do both: the first try is refused with `ask_the_person`, and `ask` says what to ask. `push: null` deletes the devices of all players for good. `null` turns messages off. While push is on it turns push off too, so it needs the same yes. Players keep the messages that they have. Only an owner or an admin can change it. " + needLine("inbox")),
        languages: setup.shape.languages.describe("The languages that the texts for players are in, such as `[\"en\", \"de\"]`. A player whose language is missing gets the first one. Only an owner or an admin can change it."),
        saves: setup.shape.saves.describe("Game saves: `from: \"server\"` lets only the person's server save a player's progress, and `from: \"game\"` also the game itself. `room_mb` is the room for all saves together. Ask the person before you change it, and read the guide `saves`. `null` turns saves off, and what players saved is deleted 30 days later. No tool shows you a save. Only an owner or an admin can change it. " + needLine("saves")),
        products: setup.shape.products.describe("What each purchase at Apple or Google gives. `apple` and `google` are the product IDs in the stores: ask the person for them, and never make one up. `once` can be bought again. `permanent` and `subscription` give unique items only. Read the guide `purchases` first. Only an owner or an admin can change it."),
        purchases: setup.shape.purchases.describe("Whether purchases count. `apple` lists the bundle IDs, `google` is the package name, and `from` says who sends a purchase: `server` (safest), `signed_in` or `everyone`. With `test`, a live app takes test purchases too, and they give for real: Apple's reviewers and TestFlight need that. `null` turns it off. Ask the person before you turn it on. Never send Google's key here: the person adds it on the Purchases page of the app, or make_link takes the file, if this connection may manage everything. No tool shows a purchase. Only an owner or an admin can change it. " + needLine("purchases")),
        creations: setup.shape.creations.describe("What players build and share, such as levels. `from` says who can publish, `show` when others see a new one, and `contact` is the address of a page where anybody can report one. Ask the person for all three and never make up an address. Nobody checks the content, so a person has to look at what is reported. Read the guide `creations`. `null` turns it off, and what players built is deleted " + CREATIONS_OFF_DAYS + " days later. No tool shows you a title, a code or a maker, and none decides about one. Only an owner or an admin can change it. " + needLine("creations")),
        feedback: setup.shape.feedback.describe("On: players can send the developer short messages from the game. No tool shows you one: the person reads them on the Feedback page of the app. Ask the person before you turn it on, and build the notice and the list that the guide `feedback` describes. Off takes no new messages and deletes none. Only an owner or an admin can turn it on. " + needLine("feedback")),
        friends: setup.shape.friends.describe("Friends, followers and blocks. `codes`: players become friends only by a code that one gives to the other. `open`: they can also send requests and follow players who allow it. `null` turns friends off and deletes every friend, follower, request and block, and going from `open` to `codes` deletes the requests and followers, so ask the person first. Build the Remove and Block buttons that the guide `friends` describes before you turn it on. No tool shows you who is friends with whom. Only an owner or an admin can change it. " + needLine("friends")),
        online: setup.shape.online.describe("On: friends can see who of them is online. It needs `friends`, and it is off for each player until that player turns it on. Off ends what every player chose, so ask the person first. Build the switch for the player, and read the guide `online` before you turn it on. No tool shows you who is online. Only an owner or an admin can change it. " + needLine("online")),
        rooms: setup.shape.rooms.describe("Kinds of live matches for 2 to 16 players over a WebSocket, 10 at most. `off: true` makes no new room, and matches that run go on. They stay when you leave them out, also with `complete`. Ask the person who decides the result (`referee`) and whether strangers may meet (`matchmaking`), and read the guide `rooms` first. With `referee: rules`, the person's server or a module of theirs judges each move: it needs one webhook with the event `room.move`, or a module (make_link with `rules_module`). Guide `match_rules`. In a match over days (`away_seconds: null`), `matchmaking.wait_days` lets a player wait for strangers with the game closed, 1 to 7 days. With `rated: false` the ladder finds opponents and no match moves its ratings. `stand_ins` lets players leave a team or a run behind that others play against while they are away: it needs `referee: rules`, 2 seats and `away_seconds: null`, and the person's server plays that side. Ask the person before you turn on either. Only an owner or an admin can change one. " + needLine("rooms") + " " + needLine("matchmaking") + " " + needLine("stand_ins")),
        ladders: setup.shape.ladders.describe("Ratings of players from their matches, 5 at most. Each needs a board of its own with `mode: latest`. With `referee: agree` two players can make up a result, so its board gives no prizes. Room kinds with `referee: rules` take a ladder with `server`. Only an owner or an admin can change one."),
        module_rooms: setup.shape.module_rooms.describe("Kinds of rooms that the person's own module runs alone, 10 at most: it decides everything there, and we tell players nothing by ourselves. A room opens only with a module that has a function `room` (make_link `rules_module`) and a webhook with `room.result`. `place: \"near\"` stores a room near its players, which can be outside the EU: only a connection that may manage everything can set it, and the first try is refused with `ask_first`. `off: true` opens no new room, and those that are open go on. The person's server opens rooms, makes tickets and asks the module, so no tool does. Only an owner or an admin can change one. Read the guide `module_rooms` first. " + needLine("rooms")),
        near_agreed: z.boolean().optional().describe("Send `true` only after your person said yes in this conversation to what `ask` said about a module room `near` its players."),
        tournaments: setup.shape.tournaments.describe("Contests with a sign-up, a start, an end and prizes, 10 at most: `kind` is `score` (a board counts), `knockout` or `swiss` (matches, and the person's server sends each result). One that runs keeps the settings that it opened with. Ask the person for the times, the fee and the prizes. Never use it for real money: a fee can't be in a currency that players can buy. The tool `tournaments` cancels one. No tool signs a player up or sets a result. Only an owner or an admin can change one. Read the guide `tournaments`. " + needLine("tournaments")),
        teams: setup.shape.teams.describe("`{ size }` turns teams on, with the most members of one. `null` turns them off and removes nothing. Read the guide `teams` first."),
        segments: setup.shape.segments.describe("Player segments: named groups of players, each by a condition `when`. A rule or a value of live config can then name one. Only an owner or an admin can change who is in one that live config names. Read the guide `segments` first. " + needLine("segments")),
        config: setup.shape.config.describe(
          "Live config: named values that every copy of the game reads when it starts. Anyone with the public key can read them, so never put a secret, or a player's id or name, in one. `value: null` removes a value. A value that you leave out stays, except with `complete`: then a `config` that you send is the whole list, and the rest is removed. Only an owner or an admin of the studio can change one. Read the guide `config` first.",
        ),
        items: setup.shape.items.describe("What players can own, buy with a currency of the game, use up and wear. An item that you leave out stays, even with `complete`, and none can be deleted, only turned off. A member can change them while `item_use.from` is `server`, else only an owner or an admin. No tool gives an item, takes one or says who has it. Read the guide `items` first. " + needLine("items")),
        item_use: setup.shape.item_use.describe("Who can buy, use and wear items in the game: `from: \"server\"` only the person's server, `signed_in` players who signed in, and `everyone` guests too, whom anybody can make. `show: true` lets other players see what somebody wears. Ask the person before you change it. `null` is the default: only the server, and nobody sees it. Only an owner or an admin can change it. " + needLine("worn_items")),
        crashes: setup.shape.crashes.describe("On: the game can report its crashes and errors. Off by default. Ask the person before you turn it on. The tool `crashes` has the counts. No tool shows you the text of a report, because a stranger can write one: the person reads it, and can copy it for you. Only an owner or an admin can turn it on. " + needLine("crashes")),
        experiments: setup.shape.experiments.describe("A/B tests on live config, 3 planned or running at most. `variants` has only the other values: what is in `config` now is variant `a`. `goal` is what is counted. `starts` is a UTC day, tomorrow at the earliest. A test that runs can only change its title, and `off: true` stops it for good. With `complete`, a list that you send stops the tests that it leaves out. Ask the person before you start or stop one, and never test a price. Only an owner or an admin can. " + needLine("experiments")),
        game_versions: setup.shape.game_versions.describe("The oldest version of the game that may still play and the newest one, for each platform, with a text for players. `refuse: true` also stops calls that write from a version that is too old. Ask the person before you raise `oldest`: players below it can't go on until they update. `null` turns it off. Only an owner or an admin can change it."),
        complete: setup.shape.complete.describe("True when this is the whole setup, such as a file of the repo: what it leaves out is turned off."),
        replay: setup.shape.replay.describe("With `check: true`: also count the app's last events again with this setup. The answer has counts only."),
        // Social.
        invites: setup.shape.invites.describe("`{ minutes }` lets a player invite a friend to play. `minutes` is how long it stays open, 1 to 10080, which is 7 days: minutes for a match that starts now, days for a match over days. It needs `friends`. `null` turns it off. Only an owner or an admin can turn it on. " + needLine("play_invites")),
        invite_links: setup.shape.invite_links.describe("Links that a player shares to bring in others. `open` and `web` are addresses of the game with `{code}` once: ask the person for them, and never make one up. `referral` names the action that confirms a new player and the action that the inviter gets. `null` turns the links off. Only an owner or an admin can turn them on. " + needLine("invite_links")),
        groups: setup.shape.groups.describe("Kinds of groups for boards, such as a city, up to 3. With `from: \"player\"` players choose from `values`. With `open: true` anyone can read the ranking of each group. `off: true` deletes who is in one, so ask the person first. `forget_days` deletes who is in one so many days after the last choice, so ask the person before you set or lower it. Never make a group of something sensitive, such as a religion or health. " + needLine("groups")),
        player_cards: setup.shape.player_cards.describe("What a player can see of another one: a `level`, up to 6 `goals` and up to 4 `numbers`, such as `streak.daily`. `null` turns the cards off. Only an owner or an admin can turn them on. " + needLine("player_cards") + " " + needLine("player_card_numbers")),
        recent_players: setup.shape.recent_players.describe(`Players see whom they played with. \`{ players, days }\` says how many people, up to ${RECENT.players.most}, and for how many days, up to ${RECENT.days.most}. \`true\` keeps what is set, or takes ${RECENT.players.usual} and ${RECENT.days.usual}. The privacy notice has to name the days, so ask the person before you raise them. \`false\` turns it off. It needs \`friends\`. Only an owner or an admin can change it. ` + needLine("recent_players")),
        studio_from: setup.shape.studio_from.describe("Ids of other apps of the studio whose rules may count actions here, from get_status. " + needLine("studio")),
      }),
      needs: "boards",
      destructive: true, // It can replace settings, `names: false` or null deletes every name, `friends` off deletes every friend, `online` off ends what players chose, and fewer guest_days or quiet_days remove players sooner.
    },
    async ({ app: id, person_agreed = [], near_agreed, ...asked }) => {
      let sent = asked;
      if (sent.replay && !sent.check) return no("bad_request", { message: "`replay` needs `check: true`." });
      return inApp(id, async (app, object) => {
        // A person has the last look at what is sent to players: in the app, or by a yes to an agent that may manage everything.
        let texts: TemplateInput[] = [];
        if (asked.messages?.templates) {
          const seen = lastLook(asked.messages.templates, ((await object.setup()) as { messages?: object }).messages);
          if (who.manage) texts = asked.messages.templates.filter((one, i) => one !== seen[i]);
          else sent = { ...asked, messages: { ...asked.messages, templates: seen } };
        }
        const saved = manage && !sent.unique_visitors && !sent.sign_in && !sent.online && !sent.purchases && !sent.crashes && !sent.creations && !sent.rooms && !sent.module_rooms && !sent.tournaments && sent.messages !== null && sent.messages?.push === undefined && !appsNamed(sent).length ? null : await object.setup();
        if (saved && !manage && (reachesOut(sent, saved) || opensUp(sent, saved))) return no("not_allowed");
        // Rooms outside the EU are for the person to allow, by the sentence that our page shows before it saves one.
        const before = (saved as { module_rooms?: { key: string; place: string }[] } | null)?.module_rooms ?? [];
        const near = sent.module_rooms?.filter(({ key, place }) => place === "near" && before.find((one) => one.key === key)?.place !== "near") ?? [];
        if (near.length && !who.manage) return no("not_managing");
        // Quiet hours, limits and the page that a press opens are for a person too. What is saved already may come again, as in a whole file.
        const push = sent.messages?.push;
        const now = (saved as { messages?: { push?: Record<string, unknown> | null } | null } | null)?.messages?.push;
        // Off deletes the devices of all players for good, and `messages: null` turns push off too.
        const ends = !!now && (sent.messages === null || push === null);
        const moved = push ? Object.entries(push).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(now?.[name] ?? null)) : [];
        if (!who.manage && (ends || moved.length)) return no("not_allowed", { message: "A person turns push on or off and changes its settings, on the Push page of the app. Messages have to be on first, and stay on while push is. Leave `push` out." });
        // Refused once, so that the agent asks: a warning in a description is easy to miss. An agent can still claim a yes that nobody gave, and then the log says so.
        const goesOut = sent.check ? [] : [
          ...(texts.length ? [`The app sends these texts to players by itself from now on: ${texts.map(({ key, on, title, text, to, off, ...rest }) => `\`${key}\` (on \`${on}\`), ${to?.includes("push") ? (to.includes("inbox") ? "in the inbox and ringing on devices" : "only ringing on devices") : "in the inbox"}: ${JSON.stringify([title, text])}${Object.keys(rest).length ? ` with ${JSON.stringify(rest)}` : ""}`).join("; ")}.`] : []),
          ...(ends ? [`${sent.messages === null ? "Messages are turned off, and push with them." : "Push is turned off."} Nothing rings any more, and the devices of all players are deleted for good. If you turn it on again, each game has to send them again.`] : []),
          ...(moved.length ? [`${now ? "The settings of push change" : "Push is turned on, and can ring on the devices of players who say yes"}: ${moved.map(([name, value]) => `\`${name}\` ${JSON.stringify(value)}`).join(", ")}.`] : []),
        ];
        const ask = sent.check ? [] : [...new Set<Feature>([...(saved ? turnsOn(sent, saved).filter(asksPerson) : []), ...(texts.length ? ["inbox" as const] : []), ...(ends || moved.length ? ["push" as const] : [])])];
        const unasked = ask.filter((name) => !person_agreed.includes(name));
        if (unasked.length) return no("ask_the_person", { needs: needsOf(unasked, env.AUTH_ORIGIN), ...(goesOut.length && { ask: goesOut.join(" ") }) });
        if (near.length && !sent.check && !near_agreed) return no("ask_first", { ask: `For the module rooms ${near.map(({ key }) => `\`${key}\``).join(", ")}: ${NEAR_WARNING}`, message: REASONS.ask_first.replace("person_agreed: true", "near_agreed: true") });
        const said = sent.replay ? await object.replay(sent, app.room) : await object.saveSetup(sent, app.room);
        const line = setupLine(said);
        const claimed = [...ask, ...(near.length ? ["near"] : [])];
        const all = await noteChange(env.DB, who, app, said, line && claimed.length ? `${line} !${claimed.join()}` : line);
        if ("saved" in all) return say(all);
        const { refused, ...rest } = all;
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
      // The form of a setup is in the list once, at save_setup: an agent pays for each word there. A draft is checked by the same form below.
      input: z.strictObject({ app, ...simulate.shape, setup: z.record(z.string(), z.unknown()).optional().describe("A draft, in the form of save_setup without `app`, `check` and `person_agreed`. Without it, the setup of the test app.") }),
      needs: "boards", // It saves nothing, and it uses the day's budget.
    },
    async ({ app: id, ...sent }) =>
      inApp(id, async (app, object) => {
        if (app.test_of === null) return no("not_a_test_app");
        const draft = simulate.safeParse(sent);
        if (!draft.success) return no("bad_request", { issues: issuesOf(draft.error) });
        const said = await object.simulate(draft.data, app.room);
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
        return about(test, say({ app: test.id, name: test.name, test_of: app.id, next: `${who.key ? makeKey(test.id, true) : "Make a key for this app and call add_key with its id."} Webhooks are not copied: ${who.key ? "the person sets one" : "call save_webhook"} for it if the game uses them.` }));
      }),
  );

  tool(
    "get_profile",
    {
      title: "Read the profile",
      does: "What an app is, in the same form for every app: its type, name, texts, categories, platforms, languages and more, with the `id`, `shape` and description (`alt`) of its screenshots. `null` means that it has none yet. Read it before `save_profile`.",
      input: z.strictObject({ app }),
    },
    async ({ app: id }) => inApp(id, async (app) => (app.test_of === null ? say({ profile: await profileOf(env.DB, app.id) }) : no("test_app_profile"))),
  );

  tool(
    "save_profile",
    {
      title: "Save the profile",
      does: "Writes all the words of an app's profile. What you leave out becomes empty, so send back what `get_profile` gave, without `screenshots`, with your changes. The screenshots stay as they are, unless you send `screenshots` or `remove_screenshots`. Take the words from the game's own texts, and show them to the person first. Ask the person if it is made for children, and send `for_children` as true or false. `null` means that nobody answered yet. The person uploads a new screenshot in the app, or make_link takes the file from their machine. Read the guide `app_profile` first.",
      input: profile.safeExtend({
        app,
        screenshots: screenshots.shape.screenshots.optional().describe("All screenshots that stay, in their order, each with its description. Name every one that get_profile shows, and a new one by the id of its upload."),
        remove_screenshots: z.array(screenshots.shape.screenshots.element.shape.id).max(20).optional().describe("Ids of screenshots to delete for good. It is refused once, so that you ask the person."),
        person_agreed: agreed,
      }),
      needs: "manage",
      destructive: true, // It replaces what is there.
    },
    async ({ app: id, screenshots, remove_screenshots, person_agreed, ...words }) =>
      inApp(id, async (app) => {
        const shots = { screenshots, remove_screenshots };
        const stop = await askShots(app, shots, person_agreed);
        if (stop) return stop;
        const said = await saveProfile(env, who, app, words);
        if (!("refused" in said)) return (await saveShots(who, app, shots)) ?? say({ saved: true, ...said, profile: await profileOf(env.DB, app.id) });
        const { refused, ...rest } = said;
        return no(refused!, rest);
      }),
  );

  tool(
    "save_webhook",
    {
      title: "Set a webhook",
      does: "Sets where we send messages about closed periods, streaks at risk, goals, levels, league moves, what a rule tells, that a player sent a message (never its text), that a live match ended or waits for the server's result, the questions about each move of a match (`room.move`, for one webhook only: guide `match_rules`), and that a player was deleted, so that the developer's server can delete them too. The messages name players, so use only the developer's own server, and ask the person to confirm the address first. " + needLine("webhooks") + " " + needLine("reminders") + " Without `id` it adds the address, or changes the webhook that has the same address. It never answers with the secret: the person reads it on the Keys and webhooks page of the app, or their server reads it with GET /v1/webhooks and the secret key. Read the guide `webhooks` first.",
      input: z.strictObject({ app, id: webhook.shape.id.describe("Of a webhook that exists, from get_status."), url: webhook.shape.url.describe("The https address on the developer's server."), events: webhook.shape.events, off: webhook.shape.off.describe("True sends nothing more. False turns it on again.") }),
      needs: "manage",
      noKey: true,
      destructive: true, // It can point the messages elsewhere.
    },
    async ({ app: id, ...asked }) =>
      inApp(id, async (app, object) => {
        const said = await object.saveWebhook(asked, app.room);
        if (!("secret" in said)) return no((said as { refused: Reason }).refused);
        await trail(env.DB, who, "webhook.save", app.id, true).run();
        if (said.moved) waitUntil(notify(env, who.user, "webhook"));
        const { id: hook, url, events, off, failing_since } = said;
        return say({
          saved: true,
          id: hook,
          url: shortUrl(url),
          events,
          off,
          failing_since,
          secret: `Not shown here. ${who.manage ? "make_link with `webhook_secret` puts it into a file on this machine. Or the" : "The"} person reads it on the Keys and webhooks page of the app, or their server reads it with GET ${env.AUTH_ORIGIN}/v1/webhooks and the secret key. Store it as a secret of the server.`,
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
      noKey: true,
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
      noKey: true,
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
      takes: true,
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
      noKey: true,
    },
    async ({ app: id, ...asked }) =>
      inApp(id, async (app) => {
        const added = await addPublicKey(env.DB, who, app, asked);
        if (typeof added === "string") return no(added);
        const { key, name, origins } = added;
        return say({ added: true, key, name, origins, next: "Read the guide `web`. Without a player token the key reads boards with `public: true`, all of live config, public counters and the catalog, and the shares of platforms and the number of players online if those are on. It sends scores only to boards with `unchecked`, and actions only for streaks and goals with it: see the guide `no_server`. change_public_key changes its name and its websites. Before the game counts opens or signs players in, read the guide `privacy`: players may have to say yes first." });
      }),
  );

  tool(
    "revoke_public_key",
    {
      title: "Stop a public key",
      does: "Stops a public key within seconds, for ever. A page or a game that still uses it can no longer show a board or send scores. Take the whole key from get_status.",
      input: z.strictObject({ app, key: z.string().regex(PUBLIC_KEY, "Send the whole public key, as get_status shows it.") }),
      needs: "clear",
      takes: true,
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
      does: "The first 20 places of a board. Players show as random public handles. Without `period` it is the list of now. On a board for the last 24 hours or 7 days, no score on the list is from before `since`. A board with `teams` also answers `teams`: its first 20 teams, by handle, with the number of members. A board with `creations` has a list for each creation, and this tool shows none of them.",
      input: z.strictObject({ app, board: boardKey, period: period.optional().describe("The first day of the period: the day, the Monday, the first of the month or the first day of the season."), segment: segment.optional() }),
    },
    async ({ app: id, board, period, segment }) =>
      inApp(id, async (_app, object) => {
        const said = await object.top(board, { period: period ? [period] : undefined, segment }, 20);
        if ("refused" in said) {
          // With the names of the boards, so that the agent sees the right one at once.
          const there = said.refused === "unknown_board" && (await object.boards()).map(({ key }) => `\`${key}\``).join(", ");
          if (said.refused === "creation_needed") return no("creation_needed", { board, message: "This board has a list for each creation, and no tool shows you one. The person sees them on the page of the board." });
          return no(said.refused as Reason, { board, ...(there !== false && { message: there ? `This app has no board with this key. It has ${there}.` : "This app has no board yet. Create one with save_boards." }) });
        }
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
      does: "Counts only, by day in UTC: active, new and returning players, how often the game was opened, countries, platforms, stores, how often each action was done, how many players started, finished and stopped in each goal, and how many players of the last 8 weeks came back. `totals` has each counter that all players share, with its number now, and is not there with `source`. `null` means that it was not counted. `visitors` and `visitors_month` are browsers that said yes, only in a web game with `unique_visitors` on. Opens need code in the game that asks players first: read the guide `stats`.",
      input: statsPart.extend({ app, source: source.optional().describe("One line of `sources`, such as `ios` or `windows/steam`: the numbers of that platform or store alone, without countries, visitors, goals and `totals`. Leave it out for the whole app.") }),
    },
    async ({ app: id, days, source }) =>
      inApp(id, async (_app, object) => {
        const [stats, totals] = await Promise.all([source === undefined ? object.stats(days) : object.sourceStats(days, source), source === undefined ? object.totals(false) : []]);
        // A number for each day of each action would fill the agent's context. The days of the whole game stay.
        const short = days > 90 && { actions: stats.actions.map(({ by_day: _, ...line }) => line), note: "For more than 90 days, `actions` has no `by_day`. Ask for 90 days or fewer to get it." };
        return say({ ...stats, ...short, ...(totals.length && { totals: totals.map(({ counter, title, value, next_at, public: open }) => ({ counter, title, value, next_at, public: open })) }) });
      }),
  );

  tool(
    "list_events",
    {
      title: "Show the last events",
      does: `The last events that the game's server sent, newest first. A line with \`call\` is no event but counts as one, such as an import or a look: \`did\` says what it was, and \`events\` how many it counts as when that is not 1. \`deleted_player\` is what is left of an event whose player was deleted. ${NOT_LISTED} With \`refused: true\`, only those where something was refused, which reach further back on a busy app. Each board says counted, kept (an earlier or better result stands) or refused, with the reason and what to do. An event with only actions has no scores here: the game's server got its streaks, points and goals in the answer.`,
      input: z.strictObject({ app, limit: z.int().min(1).max(100).default(20), refused: z.boolean().default(false) }),
    },
    async ({ app: id, limit, refused: only }) =>
      inApp(id, async (_app, object) => {
        const why = (reason: string | null | undefined) => (reason ? { reason, message: REASONS[reason as Reason] } : {});
        const all = (await object.events()).events.filter((line) => !only || codesOf(line).length);
        const events = all.slice(0, limit).map(({ received_at, refused, board, scores, call, n, gone, name_refused }) =>
          refused
            ? { received_at, result: "refused", ...(call ? { call, wanted: callWanted(call) } : { board }), ...why(refused) }
            : call
              ? { received_at, call, did: callDid(call, n), events: n }
              : { received_at, deleted_player: gone, ...(name_refused && { name: { result: "refused", ...why(name_refused) } }), scores: scores.map(({ board, period, result, reason }) => ({ board, period: period || null, result, ...why(reason) })) },
        );
        return say({ events, next: events.length ? undefined : `No ${only ? "refused event is in our list" : "event in the last 7 days"}. ${NOT_LISTED}` });
      }),
  );

  // Messages. No tool sends to one player or shows an inbox. A person has the last look at what players read: they publish it, or say yes to an agent that may manage everything.
  tool(
    "list_news",
    {
      title: "Show the news for players",
      does: "The news that the developer wrote for all players or for one player segment, the newest first: the texts, `state` (`draft`, `live` or `ended`), when it starts and ends, whether it rings (`push`), and how many players took its gift (`taken`). It never says who. No tool shows the messages of one player.",
      input: z.strictObject({ app }),
    },
    async ({ app: id }) => inApp(id, async (_app, object) => say(await object.listNews())),
  );

  tool(
    "save_news",
    {
      title: "Save or publish news",
      does: "Writes news for the inbox that players have in the game, as a draft that nobody sees. The person reads it and publishes it in the app. With `publish: true` it goes live, also over news that is live: that needs a connection that may manage everything, and is refused once, so that you ask the person. Without `news` it makes new news, and with `news`, an id from list_news, it changes that one. It is replaced whole, so send all of it. Without `publish`, news that is live is refused. It needs `messages` in the setup, and a gift needs a currency or an item of the app. Never put a player's id or name in it. Read the guide `messages` first.",
      input: newsInput.safeExtend({ app, news: messageId.optional().describe("The id of the news to change."), publish: z.boolean().default(false), person_agreed: agreed }),
      needs: "boards",
      destructive: true, // It replaces a draft, or what players see.
      again: true, // Without an id it makes another one.
    },
    async ({ app: id, news, publish, person_agreed, ...sent }) =>
      inApp(id, async (app, object) => {
        if (publish) return publishNews(who, app, object, sent, news, person_agreed);
        const said = await noteChange(env.DB, who, app, await object.saveNews(sent, { id: news, draft: true }, app.room), "news.save");
        if ("id" in said) return say({ saved: true, draft: said.id, next: `Show the person the texts. They publish it in the app, or their server does with \`PUT /v1/news/:news\`.${who.manage ? " Or send it again with `news` and `publish: true`." : ""}` });
        const { refused, ...rest } = said as { refused: Reason };
        return no(refused, refused === "news_is_live" ? { message: "This news is live, and without `publish` you can change drafts only. Ask the person to change it, or save a new draft." } : rest);
      }),
  );
  // Push. No tool rings on one device, or says who has one.
  tool(
    "push_stats",
    {
      title: "Show how push goes",
      does: "Whether push is on in the app, which keys it has, and what rang in the last 30 days, by UTC day and kind. `keys`: `channel` is `apns` (Apple), `fcm` (Firebase) or `web` (browsers), `names` has the bundle IDs or the Firebase project, and `wrong` says why Apple or Google refused the key last, or is `null`. `sent` and `failed` count devices. `sent` also counts the devices of a player who saw the message in the open game, where nothing rings, so the numbers never say who was playing. `dropped` counts messages that didn't go out, because of a limit, a no or their end. `opened` is what the game reported. It never says who has a device, and no tool rings one device. A person turns push on, changes it and adds the keys in the app. A connection that may manage everything can do it with save_setup, and with make_link for a key, after the person said yes. Read the guide `push` before you write code for it.",
      input: z.strictObject({ app }),
    },
    async ({ app: id }) =>
      inApp(id, async (app) => {
        const has = await pushOfApp(env, app);
        const next = !has.on ? `Push is off. Ask the person to turn it on, on the Push page of the app${who.manage ? ", or whether you may do it with save_setup" : ""}. Messages have to be on first. Read the guide \`push\` first.` : !has.keys.length ? `The studio has no key at Apple or Google yet, and push in browsers is off. The person adds a key in the studio's settings${who.manage ? ", or make_link takes the file from their machine" : ""}. Never ask for a key in the chat.` : undefined;
        return say({ ...has, ...(next && { next }) });
      }),
  );
  // Social.
  // Items.
  // Purchases.
  // Rooms.
  tool(
    "rooms",
    {
      title: "Show the live matches",
      does: "How many live matches are open, run, wait for the result of the developer's server, or ended in the last 7 days, for each room kind, and how the ratings of each ladder are spread. `waiting` has the ids of up to 50 matches that wait: when they pile up, the server does not answer the webhook `room.finished`. `disputed_7d` are matches where the games did not agree. `module_rooms` is there when the app has kinds of them: how many rooms the person's own module runs now, how many results wait for the webhook `room.result`, and what last went wrong. The other counts leave them out. It never says who played or what they did. Read the guide `rooms` before you write code for matches.",
      input: z.strictObject({ app }),
    },
    async ({ app: id }) =>
      inApp(id, async (_app, object) => {
        const [numbers, waits, setup, inModule] = await Promise.all([object.roomNumbers(), object.serverRooms({ state: "waits" }), object.setup(), object.moduleRooms()]);
        const { module_rooms = [] } = setup as { module_rooms?: { key: string }[] };
        // Without `ref`: the server can have put the id of a player there.
        return say({ ...numbers, waiting: waits.rooms.map(({ room, kind, made_at }) => ({ room, kind, made_at })), ...(module_rooms.length ? { module_rooms: { kinds: module_rooms.map(({ key }) => key), ...inModule } } : !Object.keys(numbers.kinds).length && { next: "This app has no room kind yet. Read the guide `rooms`." }) });
      }),
  );

  tool(
    "close_room",
    {
      title: "Close a live match",
      does: "Ends one live match for nobody and deletes its record at once. No result and no rating comes from it, and nothing brings it back. A match that is over keeps its result. Ask the person first, and take the id from `waiting` in `rooms`.",
      input: z.strictObject({ app, room: roomId }),
      needs: "clear",
      destructive: true,
    },
    async ({ app: id, room }) =>
      inApp(id, async (app, object) => {
        const said = await object.closeRoom(room);
        if ("refused" in said) return no(said.refused as Reason);
        await trail(env.DB, who, "room.close (asked for)", app.id, true).run();
        return say(said);
      }),
  );
  // Tournaments.
  // Health.
  // Creations.

  const kit: Kit = { who, tool, inApp };
  settingsTools(kit);
  actionTools(kit);
  linkTools(kit);
  return server;
}

/** Serves the version of 2026-07-28, and the older handshake without a session. */
export const mcpHandler = createMcpHandler(({ authInfo }) => serve(authInfo!.extra as Connection), {
  legacy: "stateless",
  responseMode: "json",
  maxRequestBodySize: SETUP_BYTES,
  onerror: (error) => report({ event: "mcp_error", name: error.name }),
});
