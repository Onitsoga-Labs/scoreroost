import { env } from "cloudflare:workers";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { z } from "zod";
import { AGENT_PREFIX } from "./agent-keys";
import { MINUTE } from "./app-object/day";
import { AWAY } from "./app-object/store";
import { type App, appIn, shut } from "./apps";
import { type Kit, type Said, ofApp, ofStudio } from "./by-agent";
import { type Connection, agentsIn } from "./connection";
import { type Right, whyNot } from "./gate";
import { D1_FULL, copyFull, full } from "./guard";
import { giveBack, takeOne, visitorOf } from "./limit";
import { agreed, app, askFirst, no, say } from "./mcp";
import { isFrozen, placeIn } from "./member";
import { KINDS } from "./pictures";
import { MODULE } from "./numbers";
import type { Reason } from "./reasons";
import { goneClient, goneSteamApp, moreCodes, newOutsideKey, oneSigningKey, oneWebhook, ruleKey, rulesModuleSent } from "./schemas";
import { settings } from "./settings";
import { issuesOf, refuse, under } from "./wire";

/*
 * One link for one file: a picture or a key goes in without passing the chat, and a secret comes out the same way.
 * The pass is sealed and not stored. It says who made it and what for, so that everything is asked again when it is used. It works once, for 10 minutes, and opens nothing else.
 */

const LASTS = 10 * MINUTE;
const PATH = "/file"; // Under the address of the MCP server.

const [apple, firebase, , google] = newOutsideKey.options;
type Ids = Record<string, unknown>;
/**
 * `needs`: what the person must be allowed to do, as on our pages. `manage`: the connection must have it too. `ids`: what the tool takes beside `for`. `app`: it is about one app.
 * `into`: the call of our pages that takes the file. `form`: what the file must be. `ask`: what the person is asked first.
 * `out`: the call that gives the text. `save`: where the command puts it.
 */
type One = { needs: Right; manage?: true; app?: true; ids?: z.ZodObject; ask?: (ids: Ids, at: string) => string } & (
  | { most: number; form: string; into: (who: Connection, app: App, ids: Ids, file: Uint8Array<ArrayBuffer>) => Promise<Said>; next: string }
  | { out: (who: Connection, app: App, ids: Ids, once: string) => Promise<Said>; text: (said: any) => string; save: (ids: Ids) => { file: string; name?: string } }
);

const picture = (kind: keyof typeof KINDS) => {
  const { width, height, most } = KINDS[kind];
  return { most, form: `A still PNG, JPEG or WebP picture of ${width} by ${height} pixels and up to ${most / 1024} KB, with no notes in it, such as EXIF or XMP.` };
};
const KEY_MOST = 12 * 1024; // The largest file of a service account that newOutsideKey takes, and a little more.
/** A key is text. A line break at its end is of the editor. */
const textOf = (file: Uint8Array) => new TextDecoder().decode(file).trim();
const NOT_SEEN = "Nobody can read it here again.";

const LINKS = {
  logo: { ...picture("logo"), needs: "manage", manage: true, app: true, into: (who, app, _, file) => ofApp(who, app, "POST", "/logo", file), next: "It replaces the logo of the app at once." },
  studio_logo: { ...picture("logo"), needs: "manage", manage: true, into: (who, _app, _, file) => ofStudio(who, "POST", "/logo", file), next: "It replaces the logo of the studio at once." },
  icon: { ...picture("icon"), needs: "boards", app: true, into: (who, app, _, file) => ofApp(who, app, "POST", "/pictures/icon", file), next: "The answer has `icon`. Write that value as `icon` in the setup. A picture that nothing uses goes after 31 days." },
  banner: { ...picture("banner"), needs: "boards", app: true, into: (who, app, _, file) => ofApp(who, app, "POST", "/pictures/banner", file), next: "The answer has `banner`. Write that value as `banner` in the setup. A picture that nothing uses goes after 31 days." },
  screenshot_wide: { ...picture("screenshot_wide"), needs: "manage", app: true, into: (who, app, _, file) => ofApp(who, app, "POST", "/profile/screenshots/wide", file), next: "The answer has its `id`. Name it in the profile of the app within an hour." },
  screenshot_tall: { ...picture("screenshot_tall"), needs: "manage", app: true, into: (who, app, _, file) => ofApp(who, app, "POST", "/profile/screenshots/tall", file), next: "The answer has its `id`. Name it in the profile of the app within an hour." },
  apple_push_key: {
    needs: "manage",
    manage: true,
    ids: apple.omit({ kind: true, key: true }),
    most: KEY_MOST,
    form: "The .p8 file of an APNs key, as Apple gave it.",
    ask: ({ key_id, team, bundles }) => `The key ${key_id} of the Apple team ${team} goes into this studio, for push to ${(bundles as string[]).join(", ")}. ${NOT_SEEN}`,
    into: (who, _app, ids, file) => ofStudio(who, "POST", "/outside-keys", { ...ids, kind: "apns", key: textOf(file) }),
    next: "The key is saved for the studio. An app uses it once its push is on.",
  },
  firebase_key: {
    needs: "manage",
    manage: true,
    most: KEY_MOST,
    form: "The JSON file of a service account, as Firebase gave it.",
    ask: () => `The key of a Firebase service account goes into this studio, for push to Android. ${NOT_SEEN}`,
    into: (who, _app, _, file) => ofStudio(who, "POST", "/outside-keys", { kind: firebase.shape.kind.value, file: textOf(file) }),
    next: "The key is saved for the studio. An app uses it once its push is on.",
  },
  google_purchases_key: {
    needs: "manage",
    manage: true,
    app: true,
    ids: google.pick({ package: true }),
    most: KEY_MOST,
    form: "The JSON file of a service account, as Google Cloud gave it.",
    ask: (ids, at) => `The key of a Google service account goes into this studio, to check purchases of ${ids.package} in ${at}. ${NOT_SEEN}`,
    into: (who, app, ids, file) => ofStudio(who, "POST", "/outside-keys", { ...ids, kind: "google_purchases", app: app.id, file: textOf(file) }),
    next: "The key is saved for this app.",
  },
  steam_key: {
    needs: "manage",
    manage: true,
    ids: z.strictObject({ steam_app: goneSteamApp.shape.app_id }),
    most: KEY_MOST,
    form: "A text file with nothing but the publisher key of Steam.",
    ask: ({ steam_app }) => `The Steam publisher key for the App ID ${steam_app} goes into this studio. It replaces the one that is there for this App ID. We try it at Steam first. ${NOT_SEEN}`,
    into: (who, _app, { steam_app }, file) => ofStudio(who, "PUT", "/steam", { app_id: steam_app, key: textOf(file) }),
    next: "The key is saved for the studio.",
  },
  play_games_secret: {
    needs: "manage",
    manage: true,
    ids: goneClient,
    most: KEY_MOST,
    form: "A text file with nothing but the client secret of Google.",
    ask: ({ client_id }) => `The secret of the Google client ${client_id} goes into this studio, for sign-in with Play Games. It replaces the one that is there for this client. ${NOT_SEEN}`,
    into: (who, _app, { client_id }, file) => ofStudio(who, "PUT", "/play-games", { client_id, secret: textOf(file) }),
    next: "The secret is saved.",
  },
  rules_module: {
    needs: "manage",
    manage: true,
    app: true,
    ids: rulesModuleSent,
    most: MODULE.bytes.code,
    form: "One JavaScript file with a default export that judges moves (guide match_rules), a function `room` that runs module rooms (guide module_rooms), or both.",
    ask: ({ older }, at) => `The module goes into ${at}. With a default export it judges each move of the matches that your own rules judge, in place of the module or the webhook that judges now. With a function \`room\` it runs module rooms. Matches that run keep their judge. ${older === "follow" ? "Module rooms that are open move to this version: pages with other rules are closed, and a match that it can't go on with ends without a result." : "Module rooms that are open keep their version."} ${NOT_SEEN}`,
    into: (who, app, { older }, file) => ofApp(who, app, "PUT", `/rules-module?older=${older}`, file),
    next: "It works for each match and each module room that begins from now on.",
  },
  webhook_secret: {
    needs: "clear",
    manage: true,
    app: true,
    ids: oneWebhook,
    ask: (_, at) => `The secret of a webhook of ${at} is added to the file .env on this computer. Whoever has it can send messages to your server that look like ours.`,
    out: (who, app, ids) => ofApp(who, app, "POST", "/webhooks/secret", ids),
    text: ({ secret }: { secret: string }) => secret,
    save: () => ({ file: ".env", name: "SCOREROOST_WEBHOOK_SECRET" }),
  },
  signing_key: {
    needs: "clear",
    manage: true,
    app: true,
    ids: oneSigningKey,
    ask: ({ version }, at) => `The signing key ${version} of ${at} is added to the file .env on this computer. Whoever has it can send scores that look like those of your game.`,
    out: (who, app, ids) => ofApp(who, app, "POST", "/signing-keys/show", ids),
    text: ({ key }: { key: string }) => key,
    save: () => ({ file: ".env", name: "SCOREROOST_SIGNING_KEY" }),
  },
  gift_codes: {
    needs: "manage",
    manage: true,
    app: true,
    ids: moreCodes.extend({ batch: ruleKey }),
    ask: ({ batch, count }, at) => `${count} new gift codes of the batch ${batch} in ${at} go into a file on this computer. Whoever has a code can use it once. We cannot show them again.`,
    out: (who, app, { batch, count }, once) => ofApp(who, app, "POST", `/gift-codes/${batch}/codes`, { count, key: once }), // The app's object makes none a second time for the same `key`.
    text: ({ codes }: { codes: string[] }) => codes.join("\n"),
    save: ({ batch }) => ({ file: `gift-codes-${batch}.txt` }),
  },
} satisfies Record<string, One>;
type What = keyof typeof LINKS;
const oneOf = (what: What): One => LINKS[what];

/* The pass. */

/** `once` is random: it names the pass in the count of those that were used. */
type Pass = { user: string; via: string; workspace: string; what: What; app: string | null; ids: Ids; until: number; once: string };
const sealOf = (text: string) => createHmac("sha256", createHmac("sha256", env.BETTER_AUTH_SECRET).update("file link 1").digest()).update(text).digest();
const passOf = (pass: Pass) => {
  const text = Buffer.from(JSON.stringify(pass)).toString("base64url");
  return `sr_ln_${text}.${sealOf(text).toString("base64url")}`;
};
/** What a header opens, or null for a pass that is not ours or over. Nothing in it is read before the seal is right. */
function passIn(header: string): Pass | null {
  const [, text, seal] = /^Bearer sr_ln_([\w-]{1,12000})\.([\w-]{43})$/i.exec(header) ?? [];
  if (!text || !timingSafeEqual(Buffer.from(seal!, "base64url"), sealOf(text))) return null;
  const pass = JSON.parse(Buffer.from(text, "base64url").toString()) as Pass;
  return pass.until > Date.now() && Object.hasOwn(LINKS, pass.what) ? pass : null;
}

/**
 * The agent that made a pass, as it stands now, or null when it could not call us any more: it was stopped, let in anew or signed out, its key ended, its person left or was stopped, or we stopped the studio or all agents.
 * worker/connection.ts asks the same of a token. Here there is none, so the approval must be older than the pass, and one of its sign-ins must still work.
 */
async function whoMade({ user, via, workspace, until }: Pass): Promise<Connection | null> {
  const db = env.DB;
  const key = AGENT_PREFIX.test(via);
  const [agents, place, frozen, { mcp }, signedIn] = await Promise.all([
    agentsIn(db, workspace, user),
    placeIn(db, user, workspace),
    isFrozen(db, user),
    settings(db),
    key ||
      db
        .prepare(
          `SELECT 1 FROM oauthRefreshToken t JOIN oauthClient c ON c.clientId = t.clientId AND ifnull(c.disabled, 0) = 0 JOIN agent_studio s ON s.user = t.userId AND s.client = t.clientId AND s.code = t.authorizationCodeId
           WHERE t.userId = ? AND t.clientId = ? AND s.workspace = ? AND t.revoked IS NULL AND t.expiresAt > ?`,
        )
        .bind(user, via, workspace, new Date().toISOString())
        .first(),
  ]);
  const agent = agents.find(({ client }) => client === via);
  if (!agent || Date.parse(agent.since) > until - LASTS || !place || place.frozen || frozen || mcp === "off" || !signedIn) return null;
  return { user, workspace, role: place.role, via, studio: place.name, state: place.state, state_until: place.state_until, write: agent.write, manage: agent.write && agent.manage, key };
}

/** Why this agent may not have this file, or null. Asked when the link is made, and again when it is used. */
const mayNot = (who: Connection, { needs, manage }: One): Reason | null => (!who.write ? "read_only" : manage && !who.manage ? "not_managing" : whyNot(who.role, needs, who.state));

/* The route. */

/** The body, up to `most` bytes. It has 30 seconds, because a body can also just never end. */
export async function bytesOf(request: Request, most: number, wait = 30_000): Promise<Uint8Array<ArrayBuffer> | "large" | "late"> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((done) => void (timer = setTimeout(done, wait, "late")));
  const stop = (why: "large" | "late") => (void reader.cancel().catch(() => {}), why);
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await Promise.race([reader.read(), late]);
      if (part === "late") return stop("late");
      if (part.done) return new Uint8Array(Buffer.concat(parts));
      size += part.value.length;
      if (size > most) return stop("large");
      parts.push(part.value);
    }
  } finally {
    clearTimeout(timer);
  }
}

const OVER = "This link is wrong, was used, or is over. It also ends when the agent that made it is stopped. Make a new one with make_link.";

/** <MCP_URL>/file. The file is the body of a PUT, and a text is the answer to a POST. Our line in the log says what it was for, and never has the pass or the file. */
export async function fileLink(c: Context<{ Bindings: Env }>) {
  if (new URL(c.req.url).host !== new URL(env.MCP_URL).host) return c.notFound();
  // A program sends no Origin. A web page always does, and none has a reason to call this.
  if (c.req.header("Origin") !== undefined) return c.json({ error: "forbidden", message: "A web page cannot use this link. Use a program, such as curl." }, 403);
  if (!(await under(env.LIMIT_OPEN, `file ${visitorOf(c.req.raw)}`))) return refuse(c, "slow_down");
  const pass = passIn(c.req.header("Authorization") ?? "");
  if (!pass) return refuse(c, "not_found", { message: OVER });
  if (!(await under(env.LIMIT_MCP, `file ${pass.user}`))) return refuse(c, "slow_down");

  const end = (result: string, answer: Response) => {
    console.log(JSON.stringify({ event: "file_link", file: pass.what, app: pass.app ?? undefined, connection: pass.via, result }));
    return answer;
  };
  const stop = (why: Reason, more: Ids = {}) => end(why, refuse(c, why, more));
  const one = oneOf(pass.what);
  const method = "into" in one ? "PUT" : "POST";
  if (c.req.method !== method) return stop("bad_request", { message: `Use ${method} for this link.` });
  // The file first, because it can take a while. Everything after it is asked in one go, just before the work.
  const file = "into" in one ? await bytesOf(c.req.raw, one.most) : null;
  if (file === "large") return stop(pass.what in KINDS || pass.what === "studio_logo" ? "picture_too_large" : "too_large");
  if (file === "late") return stop("bad_request", { message: "The file did not arrive within 30 seconds. Send it again." });

  const who = pass.until > Date.now() ? await whoMade(pass) : null;
  if (!who) return stop("not_found", { message: OVER });
  const why = mayNot(who, one);
  if (why) return stop(why);
  const app = pass.app === null ? null : await appIn(env.DB, who, pass.app);
  if (pass.app !== null && !app) return stop("no_app");
  const closed = app && shut(app);
  if (closed) return stop(closed);
  const over = (await copyFull(env.DB, D1_FULL)) ?? (app && full(app, { writes: false, stranger: false }));
  if (over) return stop("over_budget", { product: over.product, level: over.level });

  // One statement takes it, so of two at the same moment only one goes on. The count stays longer than the pass.
  const used = `file link ${pass.once}`;
  if (!(await takeOne(used, 1, pass.until + LASTS))) return stop("not_found", { message: OVER });
  // A failure in here leaves the pass used: nobody knows then how far it came.
  const { no: refused, said } = await ("into" in one ? one.into(who, app!, pass.ids, file!) : one.out(who, app!, pass.ids, pass.once)).catch(async (error: Error) => {
    if (error.message.endsWith(AWAY)) await giveBack(used); // The app is being restored, so nothing was written.
    throw error;
  });
  if (refused) {
    await giveBack(used); // Nothing was saved and nothing went out, so the same link takes a better file.
    const { error, ...more } = said;
    return stop(error as Reason, more);
  }
  if ("out" in one) return end("ok", c.text(`${one.text(said)}\n`));
  const { icon, banner, id } = said as { icon?: string; banner?: string; id?: string };
  return end("ok", c.json({ saved: pass.what, icon, banner, ...(pass.what.startsWith("screenshot_") && { id }), next: one.next }));
}

/* The tool. */

/** The command for the agent's machine. A text goes from curl into the file, past the screen. A file that this makes is for its owner only, and one that is there gets more lines. */
function commandOf(one: One, ids: Ids, address: string, header: string) {
  const curl = (rest: string) => `curl -g --fail-with-body -sS ${rest} -H '${header}' '${address}'`; // `-g`: a name with [ or { in it is a name.
  if ("into" in one) return curl('-T "FILE"');
  const { file, name } = one.save(ids);
  // The file is opened first: where it cannot be written, the link stays unused. After a failure only an error of ours is shown, which is JSON, and never half a secret.
  return `(umask 077; : >> ${file} && if text=$(${curl("-X POST")}); then printf '${name ? `\\n${name}=` : ""}%s\\n' "$text" >> ${file}; else case "$text" in '{'*) printf '%s\\n' "$text" >&2;; esac; exit 1; fi)`;
}

export function linkTools({ who, tool, inApp }: Kit) {
  const names = Object.keys(LINKS) as [What, ...What[]];
  tool(
    "make_link",
    {
      title: "Make a link for one file",
      does: "Makes a link that takes or gives one file, so that no picture, key or secret passes this chat. It works once, for 10 minutes, and the answer has the `curl` command to run on this machine. In: `logo`, `icon`, `banner`, `screenshot_wide` and `screenshot_tall` of an app, `studio_logo`, `rules_module` (with `older`), and keys of Apple, Google and Steam. The person saves a key in a file and tells you its path. Never open that file. Out: `webhook_secret`, `signing_key`, and `gift_codes`, which makes new codes. The command writes them into a file. Never print that file, and make sure that git ignores it. A logo replaces the old one at once. Without “Manage everything” only `icon`, `banner` and screenshots work.",
      input: z.strictObject({
        for: z.enum(names).describe("What the link is for."),
        app: app.optional().describe("The app's id. For all but `studio_logo`, `apple_push_key`, `firebase_key`, `steam_key` and `play_games_secret`."),
        key_id: apple.shape.key_id.optional().describe("For `apple_push_key`: the id of the key at Apple."),
        team: apple.shape.team.optional().describe("For `apple_push_key`: the id of the team at Apple."),
        bundles: apple.shape.bundles.optional().describe("For `apple_push_key`: the bundle IDs of the games."),
        package: google.shape.package.optional().describe("For `google_purchases_key`: the package of the game."),
        steam_app: goneSteamApp.shape.app_id.optional().describe("For `steam_key`: the App ID at Steam."),
        client_id: goneClient.shape.client_id.optional().describe("For `play_games_secret`: the client ID at Google."),
        id: oneWebhook.shape.id.optional().describe("For `webhook_secret`: the webhook, from get_status."),
        version: oneSigningKey.shape.version.optional().describe("For `signing_key`: which one."),
        batch: ruleKey.optional().describe("For `gift_codes`: the key of the batch."),
        count: moreCodes.shape.count.optional().describe("For `gift_codes`: how many new codes."),
        older: rulesModuleSent.shape.older.unwrap().optional().describe("For `rules_module`: what module rooms that are open do. `keep` (usual): they finish with their version. `follow`: they move to this one. Ask the person before you send `follow`."),
        person_agreed: agreed,
      }),
      needs: "boards",
      destructive: true,
      again: true,
    },
    async ({ for: what, app: id, person_agreed, ...rest }) => {
      const one = oneOf(what);
      const why = mayNot(who, one);
      if (why) return no(why);
      const wants = one.ids ?? z.strictObject({});
      const ids = wants.safeParse(rest);
      if (!ids.success || (id !== undefined) !== !!one.app) {
        const fields = [...(one.app ? ["app"] : []), ...Object.keys(wants.shape)];
        return no("bad_request", { message: `For \`${what}\` send ${fields.length ? `${fields.map((name) => `\`${name}\``).join(", ")} and nothing else` : "nothing else"}.`, ...(!ids.success && { issues: issuesOf(ids.error) }) });
      }
      const link = (at: string) => {
        const ask = one.ask && askFirst(person_agreed, one.ask(ids.data, at));
        if (ask) return ask;
        const until = Date.now() + LASTS;
        const address = `${env.MCP_URL}${PATH}`;
        const header = `Authorization: Bearer ${passOf({ user: who.user, via: who.via, workspace: who.workspace, what, app: id ?? null, ids: ids.data, until, once: randomBytes(18).toString("base64url") })}`;
        return say({
          for: what,
          method: "into" in one ? "PUT" : "POST",
          address,
          header,
          command: commandOf(one, ids.data, address, header),
          ...("into" in one ? { file: one.form, next: `Put the path of the file in the place of FILE. A file that is refused does not use up the link. ${one.next}` } : { next: "Run the command as it is. It prints nothing when it worked. If it says that the link was used and you did not use it, tell your person." }),
          until: new Date(until).toISOString(),
        });
      };
      if (!id) return link("");
      return inApp(id, async (app, object) => {
        if (app.test_of !== null && what === "logo") return no("test_app_logo");
        if (app.test_of !== null && what.startsWith("screenshot_")) return no("test_app_profile");
        if (what === "webhook_secret" && !(await object.webhooks()).webhooks.some((hook) => hook.id === ids.data.id)) return no("no_webhook");
        if (what === "signing_key" && !(await object.signingKeys()).some(({ version }) => version === ids.data.version)) return no("no_signing_key");
        if (what === "gift_codes") {
          const batch = (await object.giftCodes()).batches.find(({ key }) => key === ids.data.batch);
          if (!batch) return no("unknown_gift_codes");
          if (batch.shared) return no("bad_request", { message: "All players share the one code of this batch. Make another batch for codes that work once." });
        }
        return link(app.name);
      });
    },
  );
}
