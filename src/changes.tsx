import { useSearchParams } from "react-router";
import { type Feature, NEEDS, lineOf } from "../worker/consent";
import type { ChangeLine, Changes } from "../worker/contract";
import { FIX_REASONS } from "../worker/numbers";
import { Words } from "./app";
import "./rooms.css";
import { usePaged } from "./shared";
import { useStudio } from "./shell";
import { Empty, Fold, Loaded, Page, Pick, When } from "./ui";

/* Who changed what in the open studio, in words. worker/changes.ts reads the lines. */

const KIND: Record<string, string> = { goal: "achievement or quest", segment: "player segment", wording: "wording of the AI check for", experiment: "A/B test", room: "room kind", module_room: "module room kind" };
const SETTING: Record<string, string> = { messages: "messages to players", languages: "the languages of your texts", crashes: "crash reports", game_versions: "the game versions that can play", guest_days: "the end date of inactive guests", daily_draw_size: "how many quests are drawn each day", quiet_days: "how long inactive players stay", feedback_days: "how long feedback from players stays", ledger_days: "how long the history of points and items stays", log_days: "how long events stay in the log", names: "player names", checks: "the AI checks", privacy_url: "the address of the privacy notice", unique_visitors: "whether unique visitors are counted", sign_in: "sign-in by email and the sign-in page", show_platforms: "whether players see the platforms", feedback: "feedback from players", friends: "friends", online: "online status", saves: "game saves", teams: "teams", studio_from: "the apps that may send actions", purchases: "whether purchases count", creations: "what players can build and share" };
const OUTSIDE: Record<string, string> = { apns: "push to Apple devices", fcm: "push with Firebase", web_push: "push to browsers", google_purchases: "Google Play purchases" };
const outside = (on: string | null) => {
  const [kind = "", which] = (on ?? "").split(" ");
  return `${OUTSIDE[kind] ?? "another service"}${which ? ` (${which})` : ""}`;
};
/** What an agent said its person agreed to, and is no feature of players. */
const AGREED: Record<string, string> = { near: "rooms stored near players, which can be outside the EU" };
/** A value of live config is the one thing that a save removes. */
const DID = [["Made", "+"], ["Changed", "~"], ["Turned off", "-"], ["Removed", "-value:"]] as const;

/** The things of a saved setup, as "Made the board `daily`. Changed player names." */
function setupWords(on: string) {
  const parts = on.split(" ");
  const agreed = parts.at(-1)!.startsWith("!") ? parts.pop()!.slice(1).split(",") : [];
  const more = parts.at(-1)!.startsWith("…") ? parts.pop()!.slice(1) : null;
  const said = DID.flatMap(([did, sign]) => {
    const things = parts.filter((part) => DID.findLast(([, start]) => part.startsWith(start))?.[1] === sign).map((part) => {
      const [kind, key] = part.slice(1).split(":") as [string, string?];
      return key === undefined ? (SETTING[kind] ?? kind) : `the ${KIND[kind] ?? kind} \`${key}\``;
    });
    return things.length ? [`${did} ${things.join(", ")}.`] : [];
  });
  return [...said, ...(more ? [`And ${more} more.`] : []), ...(agreed.length ? [`An agent did this and said that its person agreed: ${agreed.map((name) => (Object.hasOwn(NEEDS, name) ? lineOf(name as Feature).name : (AGREED[name] ?? name))).join(", ")}.`] : [])].join(" ");
}

const LEFT = "somebody who left";
const asked = (what: string) => () => `Asked to ${what}.`;
/** Each kind of line that `trail` can hold. test/changes.test.ts holds the names against the code that writes them. */
export const SAYS: Record<string, (on: string | null) => string> = {
  "setup.save": (on) => setupWords(on ?? ""),
  "app.create": () => "Made the app.",
  "app.test": () => "Made the test app.",
  "app.change": () => "Changed the name of the app.",
  "app.limits": () => "Changed the spending limits of the app.",
  "app.limits_off": () => "The app uses the spending limits of the studio.",
  "app.delete": () => "Deleted the app.",
  "app.steam": (on) => `Connected the app with the Steam app ${on}.`,
  "app.steam_off": () => "Disconnected the app from Steam.",
  "app.logo": () => "Changed the logo of the app.",
  "app.logo_remove": () => "Took the logo of the app away.",
  "app.banner": () => "Changed the banner of the app.",
  "app.banner_remove": () => "Took the banner of the app away.",
  "profile.save": () => "Changed the profile of the app.",
  "profile.screenshots": () => "Changed the screenshots of the app.",
  "profile.screenshot_remove": () => "Took a screenshot of the app away.",
  "listing.ask": () => "Asked for a place on the public game list.",
  "listing.remove": () => "Took the app off the public game list.",
  "board.file": (on) => `Saved the list of the board \`${on}\` as a file.`,
  "app.file": () => "Asked for a file with everything in the app.",
  "studio.file": () => "Asked for a file with everything in the studio.",
  "studio.fetch": () => "Downloaded everything in the studio with an export key.",
  "studio.viewers_on": () => "Let viewers read what players write.",
  "studio.viewers_off": () => "Viewers no longer read what players write.",
  "crash.mark": () => "Marked a crash as fixed, ignored or open.",
  "crash.delete": () => "Deleted crash reports.",
  "segment.file": (on) => `Saved the players of the player segment \`${on}\` as a file.`,
  "event.file": () => "Saved the last events as a file.",
  "counter.set": (on) => `Set the counter \`${on}\` that all players share.`,
  "key.add": (on) => `Added a secret key${on === "send" ? " for sending only" : on === "read" ? " for reading only" : ""}.`,
  "key.rotate": () => "Rotated a secret key.",
  "key.revoke": () => "Stopped a secret key.",
  "public_key.add": () => "Made a public key.",
  "public_key.change": () => "Changed the websites of a public key.",
  "public_key.revoke": () => "Stopped a public key.",
  "signing_key.add": (on) => `Made the signing key ${on}.`,
  "signing_key.show": (on) => `Looked at the signing key ${on}.`,
  "signing_key.end": (on) => `Ended the signing key ${on}.`,
  "copy.add": () => "Made an export key.",
  "copy.revoke": () => "Stopped an export key.",
  "outside.add": (on) => `Added the key for ${outside(on)}.`,
  "outside.remove": (on) => `Removed the key for ${outside(on)}.`,
  "webhook.save": () => "Set a webhook.",
  "webhook.secret": () => "Looked at the secret of a webhook.",
  "webhook.new_secret": () => "Made a new secret for a webhook.",
  "webhook.remove": () => "Removed a webhook.",
  "rules_module.save": (on) => `Uploaded your module, version ${on}.`,
  "rules_module.remove": () => "Removed your module.",
  "clock.forward": () => "Moved the clock of the test app.",
  "clock.reset": () => "Started the test app again.",
  "feedback.delete": () => "Deleted feedback from players.",
  "feedback.answer": () => "Answered feedback from a player.",
  "player.message": asked("send a message to players"),
  "news.save": () => "Saved news for players.",
  "news.publish": () => "Published news for players.",
  "push.test": asked("send a test push to a player"),
  "news.end": () => "Ended news for players, or deleted a draft.",
  "creation.keep": (on) => `Kept the creation \`${on}\`.`,
  "creation.take_down": (on) => `Took the creation \`${on?.split(" ")[0]}\` down.`,
  "creation.delete": (on) => `Deleted the creation \`${on}\`.`,
  "player.creations": asked("change whether a player can publish creations"),
  "player.points": asked("change the points of a player"),
  "player.counter": asked("change a counter of a player"),
  "player.streak": asked("change a streak of a player"),
  "player.copy": asked("save the data of a player as a file"),
  "player.delete": asked("delete a player"),
  "player.entry": asked("take a player off a board"),
  "player.fine": asked("say that an unusual score is fine"),
  "player.proof": asked("decide about a waiting score"),
  "player.rating": asked("set a player's rating back to the start"),
  "room.answer": asked("decide the result of a match"),
  "room.close": asked("close a match for nobody"),
  "tournament.cancel": asked("cancel a tournament"),
  "tournament.fix": (on) => {
    const why = FIX_REASONS[on?.split(" ")[0] as keyof typeof FIX_REASONS];
    return `Asked to correct who won a match of a tournament.${why ? ` Reason: ${why}.` : ""}`;
  },
  "tournament.remove": asked("take a player out of a tournament"),
  "player.hide": asked("change where a player is hidden"),
  "player.restrict": asked("change whether a player is only kept"),
  "player.new_device": asked("make a code for a player's new device"),
  "player.end_secrets": asked("sign a player out of the game on every device"),
  "names.check": () => "Checked the names that are here.",
  "player.name": asked("decide about the name of a player"),
  "player.keep_name": asked("keep a name for one player, or let everybody use it again"),
  "player.feedback": asked("change whether a player can send feedback"),
  "team.name": asked("decide about the name of a team"),
  "player.save": asked("delete a game save of a player"),
  "player.links": asked("end the invite links of a player"),
  "player.groups": asked("take a player out of their groups"),
  "saves.delete": () => "Deleted all game saves.",
  "player.goal": asked("take an achievement or a quest from a player"),
  "player.goal_give": asked("give a player an achievement or a quest"),
  "player.remove_made": asked("remove guests that a game made"),
  "player.item": asked("give a player an item, or take one"),
  "gift_code.save": (on) => `Made or changed the gift codes \`${on}\`.`,
  "gift_code.make": (on) => `Made more codes of the gift codes \`${on}\`.`,
  "gift_code.delete": (on) => `Deleted the gift codes \`${on}\`.`,
  "workspace.create": () => "Made the studio.",
  "workspace.rename": () => "Gave the studio another name.",
  "workspace.logo": () => "Changed the logo of the studio.",
  "workspace.logo_remove": () => "Took the logo of the studio away.",
  "workspace.no_owner": () => "Left the studio without an owner.",
  "studio.sign_in": (on) => {
    const did = (on ?? "").split(" ").filter(Boolean).map((one) => (one.startsWith("…") ? `${one.slice(1)} more` : `${one[0] === "+" ? "added" : "took away"} ${one.startsWith("steam:", 1) ? "the Steam app " : ""}${one.slice(one.indexOf(":") + 1)}`));
    return `Changed the ids for sign-in inside games: ${did.join(", ")}.`;
  },
  "studio.limits": () => "Changed the spending limits of the studio.",
  "studio.limits_off": () => "The studio uses the spending limits of the whole copy.",
  "studio.delete": () => "Started to delete the studio.",
  "member.add": (on) => `Added ${on ?? LEFT}.`,
  "member.owner": (on) => `Made ${on ?? LEFT} the owner.`,
  "member.admin": (on) => `Made ${on ?? LEFT} an admin.`,
  "member.member": (on) => `Made ${on ?? LEFT} a member.`,
  "member.viewer": (on) => `Made ${on ?? LEFT} a viewer.`,
  "member.offer": (on) => `Offered the studio to ${on ?? LEFT}.`,
  "member.remove": (on) => `Removed ${on ?? "a person"}.`,
  "member.leave": () => "Left the studio.",
  "handover.stop": () => "Stopped the handover of the studio.",
  "agent.allow": () => "Let the agent in.",
  "agent.key": (on) => `Made ${on ? `the agent key ${on}` : "an agent key"}.`,
  "agent.stop": (on) => `Stopped ${on ? `the agent ${on}` : "an agent"}.`,
};
/** A line that is newer than this page still shows, by its own name. */
export const wordsOf = ({ what, on }: Pick<ChangeLine, "what" | "on">) => (Object.hasOwn(SAYS, what) ? SAYS[what]!(on) : what);

/** How many things one save of a setup changed. A long one is counted, and opens to its words. What an agent's person agreed to is never folded away. */
export const manyOf = ({ what, on }: Pick<ChangeLine, "what" | "on">) =>
  what !== "setup.save" || !on || on.includes("!") ? 0 : on.split(" ").reduce((sum, part) => sum + (part.startsWith("…") ? Number(part.slice(1)) : 1), 0);

function What({ line }: { line: ChangeLine }) {
  const many = manyOf(line);
  const words = (
    <span className="long">
      <Words>{wordsOf(line)}</Words>
    </span>
  );
  return many > 6 ? <Fold title={`${many} changes in one save`}>{words}</Fold> : words;
}

/** Who did it. The name of an agent is what it calls itself. */
function Who({ line: { by, who, you, agent } }: { line: ChangeLine }) {
  if (by === "scoreroost") return <>ScoreRoost</>;
  if (by === "key") return <>{who ? <>The key <b className="long">{who}</b></> : "A key that is gone"}</>;
  const person = you ? "You" : who ? <span className="mono long">{who}</span> : "Somebody who left";
  return by === "agent" ? <><b className="long">{agent || "An agent"}</b><br /><span className="quiet small">for {you ? "you" : person}</span></> : <>{person}</>;
}

export function ChangesPage() {
  const { studio, where } = useStudio();
  const at = `/api/people/${encodeURIComponent(studio!.id)}/changes`;
  const [query, setQuery] = useSearchParams();
  const app = query.get("app") ?? "";
  if (!studio!.may.clear)
    return (
      <Page title="Changes" about={where}>
        <Empty sign="audit" title="For the owner and the admins">
          <p className="quiet">Ask one of them who changed something.</p>
        </Empty>
      </Page>
    );
  return (
    <Page title="Changes" about={`Who changed apps, keys and people in the last 12 months.${where ? ` ${where}` : ""}`}>
      <List key={`${at} ${app}`} at={at} app={app} onApp={(id) => setQuery(id ? { app: id } : {}, { replace: true })} />
    </Page>
  );
}

function List({ at, app, onApp }: { at: string; app: string; onApp: (id: string) => void }) {
  const path = (before?: string) => `${at}?${new URLSearchParams({ ...(app && { app }), ...(before && { before }) })}`;
  const pages = usePaged<Changes, ChangeLine, HTMLTableSectionElement>(path, ({ lines }) => lines, ({ id }) => id);
  return (
    <Loaded from={pages.first} height="24rem">
      {(data) => {
        const lines = pages.list(data);
        const gone = app && !data.apps.some(({ id }) => id === app);
        return (
          <>
            {(data.apps.length > 1 || app) && (
              <Pick label="App" value={app} onChange={onApp} options={[{ value: "", label: "All" }, ...data.apps.map(({ id, name }) => ({ value: id, label: name })), ...(gone ? [{ value: app, label: "An app that is gone" }] : [])]} />
            )}
            {lines.length ? (
              <table className="table">
                <caption className="sr">Changes, the newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Who</th>
                    <th scope="col">What</th>
                    <th scope="col">App</th>
                  </tr>
                </thead>
                <tbody ref={pages.rows}>
                  {lines.map((line) => (
                    <tr key={line.id}>
                      <td data-name="When"><When time={line.time} /></td>
                      <td data-name="Who"><div><Who line={line} /></div></td>
                      <td data-name="What"><What line={line} /></td>
                      <td data-name="App">{line.app ? <span className="long">{line.app.name ?? "an app that is gone"}</span> : <span className="quiet">the studio</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty sign="audit" title={app ? "No change to this app" : "No change yet"}>
                <p className="quiet">A change to a board, a reward, a key or a person shows here, with who made it.</p>
              </Empty>
            )}
            {pages.foot(data)}
          </>
        );
      }}
    </Loaded>
  );
}
