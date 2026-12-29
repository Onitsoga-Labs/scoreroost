import { env } from "cloudflare:workers";
import { z } from "zod";
import { appsOf } from "./apps";
import { type Answer, type Kit, type Said, ofApp, ofPeople, ofStudio } from "./by-agent";
import type { Connection } from "./connection";
import type { AppInfo, LimitLine, OutsideKeyInfo, SignInWays, SteamSync, SteamUses } from "./contract";
import { STEAM_GONE_DAYS } from "./end-dates";
import { may } from "./gate";
import { limitsOfLevel, numbersFor } from "./guard";
import { OWN } from "./looks";
import { agreed, app, askFirst, no, passOn, say } from "./mcp";
import { placeIn } from "./member";
import { name } from "./pages";
import { madeForChildren } from "./profile";
import { goneSteamApp, looks, signInIds } from "./schemas";
import { idsBeside, steamAppFor } from "./sign-in-ids";

/* The settings of the studio and of its apps, for an agent. */

const IN_THE_APP = "A person does the rest in the app: they add people and set roles under People, agents and agent keys under Agents, and export keys, the export of all data, the owner and the deletion of the studio under Studio settings. A secret or a key file goes in with make_link or on a page of the app, never through this chat.";

/** A read of our pages that the gate of the tool has let through already. It is refused only when a role changed meanwhile. */
const read = async <T>(asked: Promise<Said>) => {
  const { no, said } = await asked;
  if (no) throw new Error(`refused: ${said.error}`);
  return said as T;
};

/** What stands in the studio now. Named fields only: no person, no email address and no secret. */
async function studioNow(who: Connection) {
  const place = (await placeIn(env.DB, who.user, who.workspace))!;
  const all = { name: place.name, role: place.role, apps: place.apps, in_the_app: IN_THE_APP };
  if (!may(place.role, "clear", place.state)) return all;
  const [ways, steam, stores, copies, { agents }, counts] = await Promise.all([
    read<SignInWays>(ofStudio(who, "GET", "/sign-in")),
    read<SteamUses>(ofStudio(who, "GET", "/steam")),
    read<{ keys: OutsideKeyInfo[] }>(ofStudio(who, "GET", "/outside-keys")),
    read<{ keys: unknown[] }>(ofStudio(who, "GET", "/copy-keys")),
    read<{ agents: unknown[] }>(ofPeople(who, "GET", "/agents")),
    env.DB.prepare("SELECT (SELECT count(*) FROM member WHERE workspace = ?1) AS people, (SELECT count(*) FROM member JOIN user ON user.id = member.user WHERE workspace = ?1 AND emailVerified = 0) AS never_signed_in")
      .bind(who.workspace)
      .first<{ people: number; never_signed_in: number }>(),
  ]);
  return {
    ...all,
    logo: logoName(place.logo),
    viewer_messages: !!place.viewer_messages,
    sign_in: { google: ways.google, apple: ways.apple },
    play_games: ways.play_games,
    steam: ways.steam.map((app_id) => ({ app_id, app: steam.uses.find((use) => use.app_id === app_id)?.app ?? null })),
    // Never the email address of a service account, which is beside these in the same place.
    store_keys: stores.keys.map(({ id, kind, app, ids: { key_id, team, bundles, package: named, project }, wrong }) => ({ id, kind, app, key_id, team, bundles, package: named, project, wrong })),
    ...counts!,
    agents: agents.length,
    copy_keys: copies.keys.length,
  };
}

type Level = { studio: string } | { app: string };
type Numbers = Partial<Record<LimitLine["product"], number>>;
const each = (per: LimitLine["per"]) => (per === "stored" ? "bytes" : `a ${per}`);
const ownLimits = async (of: Level) => Object.fromEntries((await limitsOfLevel(env.DB, of)).lines.filter(({ limit }) => limit !== null).map(({ product, limit, per }) => [product, `${limit} ${each(per)}`]));
/** Only the numbers that change, so that one which a person set meanwhile stays. The pages send all of them. */
const someNumbers = (level: "studio" | "app") => {
  const { keyType, valueType } = numbersFor(level);
  return z.partialRecord(keyType, valueType.nullable()).nullable().optional();
};
/** All numbers after a change, and what it does in words. Null when no number changes. */
async function limitsAfter(whose: string, of: Level, sent: z.output<ReturnType<typeof someNumbers>>) {
  if (sent === undefined) return null;
  const limits: Numbers = {};
  const changed = (await limitsOfLevel(env.DB, of)).lines.flatMap(({ product, limit, per }) => {
    const next = sent === null ? null : product in sent ? sent[product]! : limit;
    if (next !== null) limits[product] = next;
    if (next === limit) return [];
    return [next === null ? `${product} loses its own number (${limit} ${each(per)})` : `${product} ${next} ${each(per)} (${limit === null ? "it has no own number" : `now ${limit}`})`];
  });
  if (!changed.length) return null;
  return {
    limits: Object.keys(limits).length ? limits : null,
    ask: `Change the spending limits of ${whose}: ${changed.join(", ")}. When a number is reached, what it counts stops. A higher number, or none, can cost more money.`,
  };
}
const logoName = (stored: string | null) => (stored === null ? null : stored.startsWith("own:") ? OWN[Number(stored.slice(4))] : "a picture you uploaded");
/** One of our drawings by its name, or null for none. */
const drawing = z.enum(OWN as [string, ...string[]]).nullable().optional();

/** The parts of one save, in turn. When one is refused, `saved` names those that are saved already, and the rest is not tried. */
async function inTurn(parts: [part: string, save: () => Promise<Said>][]): Promise<{ saved: string[]; refused?: Answer }> {
  const saved: string[] = [];
  for (const [part, save] of parts) {
    const { no, said } = await save();
    if (no) return { saved, refused: passOn({ no, said: { ...said, ...(saved.length > 0 && { saved }) } }, Object) };
    saved.push(part);
  }
  return { saved };
}

export function settingsTools({ who, tool, inApp }: Kit) {
  tool(
    "get_studio",
    {
      title: "Show the studio",
      does: "Shows the studio of this connection: its name, the role of your person and the number of apps. For an owner or an admin also: its logo, whether viewers read what players write, the client IDs for sign-in, the Steam App IDs and which app uses each, the keys at Apple and Google without their secrets, and the number of people, of those who never signed in, of agents and of export keys. Never an email address or a secret.",
      input: z.strictObject({}),
    },
    async () => say(await studioNow(who)),
  );

  tool(
    "save_studio",
    {
      title: "Save the studio",
      does: "Changes the studio. Send only what changes. `name`: its name. `viewer_messages`: whether people with the role viewer read what players write to the developer. `logo`: one of our drawings, or `null` to take the logo away. make_link uploads a picture. `limits`: its spending limits, by product. Send only the numbers that change. `null` for a product takes its number away, and `limits: null` takes all away. get_limits shows them. `sign_in`: the client IDs of Google and Apple. A list replaces the list of that provider. Send as `was` what get_studio showed, so that nothing gets lost that a person changed since. `remove`: takes away a key at Apple or Google (`store_key`, with its id), a Steam key (`steam`, with the App ID) or a Play Games client (`play_games`, with the client ID). Scores on Steam stay: to have them removed, first call save_app with `disconnect` and `take_off`. This tool adds no secret. It asks your person before limits, client IDs or removals, and before viewers may read. When one part fails, `saved` names what is saved already.",
      input: z.strictObject({
        name: name.optional(),
        viewer_messages: z.boolean().optional(),
        logo: drawing,
        limits: someNumbers("studio"),
        sign_in: signInIds.partial().extend({ was: signInIds }).optional(),
        remove: z.array(z.strictObject({ kind: z.enum(["store_key", "steam", "play_games"]), id: z.union([z.string().max(155), z.int()]) })).min(1).max(20).optional(),
        person_agreed: agreed,
      }),
      needs: "manage",
      manage: true,
      destructive: true,
    },
    async ({ name: called, viewer_messages, logo, limits, sign_in, remove = [], person_agreed }) => {
      if (called === undefined && viewer_messages === undefined && logo === undefined && limits === undefined && !sign_in && !remove.length) return no("bad_request", { message: "Send at least one of `name`, `viewer_messages`, `logo`, `limits`, `sign_in` or `remove`." });
      const is = await studioNow(who);
      if (!("store_keys" in is)) return no("not_allowed");
      const names = new Map((await appsOf(env.DB, who)).map((one) => [one.id, one.name]));
      const asks: string[] = [];
      const parts: Parameters<typeof inTurn>[0] = [];

      if (called !== undefined) parts.push(["name", () => ofPeople(who, "PATCH", "", { name: called })]);
      if (viewer_messages !== undefined && viewer_messages !== is.viewer_messages) {
        if (viewer_messages) asks.push(`Every viewer of the studio ${is.name} can then read what players write to the developer, in all its apps.`);
        parts.push(["viewer_messages", () => ofStudio(who, "PUT", "/viewers", { messages: viewer_messages })]);
      }
      if (logo !== undefined) parts.push(["logo", () => (logo === null ? ofStudio(who, "DELETE", "/logo") : ofStudio(who, "POST", "/logo", { own: OWN.indexOf(logo) }))]);
      const after = await limitsAfter(`the studio ${is.name}`, { studio: who.workspace }, limits);
      if (after) {
        asks.push(after.ask);
        parts.push(["limits", () => ofStudio(who, "PUT", "/limits", { limits: after.limits })]);
      }
      if (sign_in) {
        // The person heard about the lists that the agent read. So a list that somebody changed since is refused, and not overwritten.
        if (idsBeside(sign_in.was, is.sign_in).length || idsBeside(is.sign_in, sign_in.was).length) return no("sign_in_ids_changed");
        const ids = { google: sign_in.google ?? is.sign_in.google, apple: sign_in.apple ?? is.sign_in.apple };
        const [added, gone] = [idsBeside(ids, is.sign_in), idsBeside(is.sign_in, ids)];
        if (added.length) asks.push(`Players of the games of ${is.name} can then sign in with these new client IDs: ${added.join(", ")}. They must belong to your own games.`);
        if (gone.length) asks.push(`New sign-ins with these client IDs stop at once: ${gone.join(", ")}. Players who are signed in stay so.`);
        if (added.length || gone.length) parts.push(["sign_in", () => ofStudio(who, "PUT", "/sign-in", { ...ids, was: is.sign_in })]);
      }
      for (const one of remove) {
        const id = String(one.id);
        const unknown = () => no("bad_request", { message: `This studio has no ${one.kind} with the id ${id}. get_studio lists what there is.` });
        if (one.kind === "store_key") {
          const key = is.store_keys.find((key) => key.id === id);
          if (!key) return unknown();
          const of = `the app ${names.get(key.app!) ?? key.app}`;
          asks.push(
            key.kind === "web_push"
              ? `Remove the keys for push in browsers of ${of}. Browsers that turned notifications on get none any more, also after new keys are made, until each one turns them on again.`
              : key.kind === "google_purchases"
                ? `Remove Google's key for purchases (${key.package}) of ${of}. Until another one is added, no purchase at Google counts and no refund is taken back, and Google gives the money back for a purchase that waits 3 days. To add it again, you need its file.`
                : `Remove the ${key.kind === "apns" ? `Apple push key ${key.key_id}` : `Firebase key of ${key.project}`}. Nothing rings through it any more, in any app of the studio. To add it again, you need its file.`,
          );
          parts.push([`remove store_key ${id}`, () => ofStudio(who, "DELETE", "/outside-keys", { id })]);
        } else if (one.kind === "steam") {
          const steam = is.steam.find(({ app_id }) => String(app_id) === id);
          if (!steam) return unknown();
          const sends = steam.app && ` The app ${names.get(steam.app) ?? steam.app} stops sending scores to Steam and forgets the SteamIDs of its players. What is on Steam stays there.`;
          asks.push(`Remove the key of Steam App ID ${id}. New sign-ins with it stop at once.${sends ?? ""} To add it again, you need the key.`);
          parts.push([`remove steam ${id}`, () => ofStudio(who, "DELETE", "/steam", { app_id: steam.app_id })]);
        } else {
          if (!is.play_games.includes(id)) return unknown();
          asks.push(`Remove the Play Games client ${id}. New sign-ins with it stop at once, and players who are signed in stay so. To add it again, you need its secret.`);
          parts.push([`remove play_games ${id}`, () => ofStudio(who, "DELETE", "/play-games", { client_id: id })]);
        }
      }

      const first = asks.length ? askFirst(person_agreed, asks.join(" ")) : null;
      if (first) return first;
      const { saved, refused } = await inTurn(parts);
      return refused ?? say({ saved, ...(await studioNow(who)), ...(limits !== undefined && { limits: await ownLimits({ studio: who.workspace }) }) });
    },
  );

  tool(
    "save_app",
    {
      title: "Save an app",
      does: "Changes one app. Send only what changes. `name`: its name. `logo`: one of our drawings, or `null` to take the logo away. make_link uploads a picture of your own. `banner`: `picture:` and the id of a banner that was uploaded for this app, or `null`. A test app shows the logo and banner of its live app. `limits`: its spending limits. Send only the numbers that change. `null` for a product takes its number away, and `limits: null` takes all away. get_limits shows them. `steam`: `connect` with an App ID for which the studio has a key (get_studio), `disconnect` (with `take_off`, Steam is first asked to remove the scores) or `send_again`. `browser_push`: makes the keys for push in browsers. Keys that are there stay. save_setup turns push on. It asks your person before limits change and before Steam is connected or disconnected. When one part fails, `saved` names what is saved already.",
      input: z.strictObject({
        app,
        name: name.optional(),
        logo: drawing,
        banner: looks.banner.optional(),
        limits: someNumbers("app"),
        steam: z.union([z.strictObject({ connect: goneSteamApp.shape.app_id }), z.strictObject({ disconnect: z.literal(true), take_off: z.boolean().optional() }), z.strictObject({ send_again: z.literal(true) })]).optional(),
        browser_push: z.literal(true).optional(),
        person_agreed: agreed,
      }),
      needs: "manage",
      manage: true,
      destructive: true,
      again: true,
    },
    async ({ app: id, name: called, logo, banner, limits, steam, browser_push, person_agreed }) => {
      if (called === undefined && logo === undefined && banner === undefined && limits === undefined && !steam && !browser_push) return no("bad_request", { message: "Send at least one of `name`, `logo`, `banner`, `limits`, `steam` or `browser_push`." });
      // Our pages say for each part what a closed or full app still lets through. Only the new keys have no page call that asks.
      return inApp(
        id,
        async (one, object) => {
          const asks: string[] = [];
          const parts: Parameters<typeof inTurn>[0] = [];
          // First: a higher number can open an app that is full, and the other parts then go through.
          const after = await limitsAfter(`the app ${one.name}`, { app: one.id }, limits);
          if (after) {
            asks.push(after.ask);
            parts.push(["limits", () => ofApp(who, one, "PUT", "/limits", { limits: after.limits })]);
          }
          const hasWebKeys = async () => (await read<{ keys: OutsideKeyInfo[] }>(ofStudio(who, "GET", "/outside-keys"))).keys.some((key) => key.kind === "web_push" && key.app === one.id);

          if (called !== undefined) {
            parts.push([
              "name",
              async () => {
                const said = await ofApp(who, one, "PATCH", "", { name: called });
                if (!said.no) one.name = called; // The answer says which app it is about.
                return said;
              },
            ]);
          }
          if (logo !== undefined) parts.push(["logo", () => (logo === null ? ofApp(who, one, "DELETE", "/logo") : ofApp(who, one, "POST", "/logo", { own: OWN.indexOf(logo) }))]);
          if (banner !== undefined) parts.push(["banner", () => (banner === null ? ofApp(who, one, "DELETE", "/banner") : ofApp(who, one, "PUT", "/banner", { banner }))]);
          if (steam && "connect" in steam) {
            if (one.test_of !== null) return no("steam_live_only");
            const now = await ofApp(who, one, "GET", "/steam");
            if (now.no) return passOn(now, Object);
            const { app_id, choices } = now.said as SteamSync;
            if (app_id !== steam.connect) {
              if (app_id !== null) return no("steam_connected");
              if (await madeForChildren(env.DB, one.id)) return no("not_for_children", { features: ["steam_sync"] });
              if (!choices.includes(steam.connect)) return no((await read<SignInWays>(ofStudio(who, "GET", "/sign-in"))).steam.includes(steam.connect) ? "steam_app_taken" : "unknown_steam_app");
              asks.push(`Connect the app ${one.name} with Steam App ID ${steam.connect}. When a player says yes in the game, everybody can see their scores and achievements on Steam, under their name there.`);
              parts.push(["steam", () => ofApp(who, one, "PUT", "/steam", { app_id: steam.connect })]);
            }
          } else if (steam && "disconnect" in steam) {
            // Not through the page call: it reads nothing for a full app, and to disconnect is still possible then.
            const app_id = await steamAppFor(env.DB, one.id);
            if (app_id === null) return no("steam_not_connected");
            const { state, linked } = await object.steam();
            if (state !== "leaving") asks.push(`Disconnect the app ${one.name} from Steam App ID ${app_id}. Players who said yes (${linked}) have to say yes again if you connect it later. ${steam.take_off ? `Steam is first asked to remove their scores, for ${STEAM_GONE_DAYS} days at most. Achievements stay there.` : "Their scores and achievements stay on Steam."}`);
            else if (!steam.take_off) asks.push(`Disconnect the app ${one.name} now. We stop asking Steam to remove its scores, and those that are still there stay.`);
            parts.push(["steam", () => ofApp(who, one, "DELETE", "/steam", { take_off: !!steam.take_off })]);
          } else if (steam) parts.push(["steam", () => ofApp(who, one, "POST", "/steam/again")]);
          if (browser_push && !(await hasWebKeys())) parts.push(["browser_push", () => ofStudio(who, "POST", "/outside-keys", { kind: "web_push", app: one.id })]);

          const first = asks.length ? askFirst(person_agreed, asks.join(" ")) : null;
          if (first) return first;
          const { saved, refused } = await inTurn(parts);
          if (refused) return refused;
          const [info, app_id, now, push] = await Promise.all([read<AppInfo>(ofApp(who, one, "GET", "")), steamAppFor(env.DB, one.id), object.steam(), hasWebKeys()]);
          return say({
            saved,
            name: info.name,
            logo: logoName(info.logo),
            banner: info.banner && `picture:${info.banner.split("/").at(-1)}`,
            steam: { app_id, state: now.state, until: now.until, players_said_yes: now.linked },
            browser_push_keys: push,
            ...(limits !== undefined && { limits: await ownLimits({ app: one.id }) }),
          });
        },
        !browser_push,
      );
    },
  );
}
