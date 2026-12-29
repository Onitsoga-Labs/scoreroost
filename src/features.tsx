import { Link } from "react-router";
import { type Feature, lineOf, onIn } from "../worker/consent";
import type { AppInfo, Rewards } from "../worker/contract";
import { useApp } from "./app";
import type { Thing } from "./signs";
import { Go, Part, Signed, State } from "./ui";

/*
 * Everything that an app can do for players, and where it is turned on. The view "All features" draws it, and the view "Privacy" takes its links from it.
 * A new feature gets its line here, once: test/features.test.ts fails for one that a setup turns on and that has none.
 */

type Setup = Rewards & { boards: AppInfo["boards"] };
type Line = {
  name: string;
  about: string;
  sign: Thing;
  of: Feature[]; // Its lines in worker/consent.ts. The first one says whether an app for children can have it.
  to: string; // After `/app/:app/`. After `studio/`, it is a page of the studio.
  on?: (setup: Setup) => boolean; // Without it, only the link stands.
  needs?: (setup: Setup) => string | false; // What has to be there first.
};

const line = (name: string, sign: Thing, to: string, of: Feature[], about: string, more: Pick<Line, "on" | "needs"> = {}): Line => ({ name, sign, to, of, about, ...more });
/** On as worker/consent.ts reads the setup. */
const by = (of: Feature) => ({ on: (setup: Setup) => onIn(setup).includes(of) });
const someOn = (list: { off: boolean }[]) => list.some(({ off }) => !off);
const needsFriends = ({ friends }: Setup) => !friends && "Needs friends first.";

export const GROUPS: [title: string, lines: Line[]][] = [
  [
    "Together",
    [
      line("Friends", "friends", "settings/players#friends", ["friends"], "Players add friends and compare scores on a board of just their friends.", by("friends")),
      line("Online status", "online", "settings/players#online", ["online"], "Friends see who of them is online.", { ...by("online"), needs: needsFriends }),
      line("Teams", "team", "settings/players#teams", [], "Your server puts players into teams, and boards can count for a team.", { on: ({ teams }) => !!teams }),
      line("Invites to play", "invite", "settings/social#invites", ["play_invites"], "A player invites a friend to play, and your game sends the room's code.", { ...by("play_invites"), needs: needsFriends }),
      line("Recent players", "players", "settings/social#recent", ["recent_players"], "Players see who they played with, and can ask them to be friends.", { ...by("recent_players"), needs: needsFriends }),
      line("Invite links", "invite", "settings/social#invite-links", ["invite_links"], "A player shares a link, and its page opens your game.", by("invite_links")),
      line("Groups on boards", "players", "settings/social#groups", ["groups", "open_groups"], "Players compare scores inside a group, such as their city or school.", by("groups")),
      line("Player cards", "card", "settings/social#cards", ["player_cards", "player_card_numbers"], "A player opens another one and sees their name, look and what you pick.", by("player_cards")),
      line("Actions between your games", "app", "settings/players#studio", ["studio"], "What a player does in one of your games can count in another.", by("studio")),
    ],
  ],
  [
    "Leaderboards",
    [
      line("Public boards and leagues", "board", "boards", ["boards"], "Anyone can see the names and scores on them.", by("boards")),
      line("Without a server", "browser", "boards", ["guest"], "Your game sends scores and actions itself, where you allow it.", by("guest")),
      line("Marks on unusual scores", "unusual", "boards", ["unusual_scores"], "A score far better than usual gets a mark, and a person looks.", by("unusual_scores")),
      line("Score checks by your server", "waiting", "boards", ["score_proofs"], "A score waits until your server or a person says yes to it.", by("score_proofs")),
    ],
  ],
  [
    "Playing",
    [
      line("Rooms", "room", "rooms/+kinds", ["rooms", "matchmaking", "stand_ins"], "Players meet in a match, with a code or with strangers.", { on: ({ rooms }) => someOn(rooms) }),
      line("Ladders", "ladder", "rooms/+ladders", [], "Players get a rating from their matches.", { on: ({ ladders }) => someOn(ladders) }),
      line("Module rooms", "rulesModule", "rooms/+module", ["module_rooms"], "One function in your module runs a whole match.", { ...by("module_rooms"), needs: () => "Needs a module, a webhook and Workers Paid." }),
      line("Tournaments", "tournament", "tournaments", ["tournaments"], "Score contests, brackets or Swiss rounds, with prizes.", by("tournaments")),
      line("Game saves", "export", "settings/players#saves", ["saves"], "Progress is kept, so a player can go on with a new phone.", { on: ({ saves }) => !!saves?.from }),
      line("Creations", "creation", "creations/+settings", ["creations"], "Players share what they build, such as levels.", by("creations")),
    ],
  ],
  [
    "Talking",
    [
      line("Feedback from players", "feedback", "settings/players#feedback", ["feedback"], "Players send you bugs and ideas from inside your game.", by("feedback")),
      line("Messages", "message", "messages", ["inbox"], "You write to players, and they read it inside your game.", by("inbox")),
      line("Push", "push", "push", ["push", "news_push"], "Messages can ring on phones and in browsers.", { ...by("push"), needs: ({ messages }) => !messages && "Needs messages first." }),
    ],
  ],
  [
    "Accounts and names",
    [
      line("Public names", "player", "settings/names", ["names"], "Players show a nickname on boards.", by("names")),
      line("Code by email", "email", "settings/accounts#email-codes", ["email_codes"], "Players sign in with a code that comes by email.", by("email_codes")),
      line("Sign-in page", "signInPage", "settings/accounts#sign-in-page", ["sign_in_page"], "A page of your copy where players sign in and delete their account.", by("sign_in_page")),
      line("Sign-in inside your game", "signIn", "studio/settings/sign-in", ["sign_in", "game_center"], "Google, Apple and others. You set it once for all apps of the studio."),
    ],
  ],
  [
    "Money and items",
    [
      line("Purchases", "purchase", "purchases/+settings", ["purchases"], "Your game sells through Apple or Google, and each purchase is checked.", by("purchases")),
      line("Items", "item", "items", ["items", "worn_items", "gift_codes"], "Players own things, such as a hat, from rewards, gift codes or your server.", by("items")),
    ],
  ],
  [
    "Health and numbers",
    [
      line("Crash reports", "crash", "crashes", ["crashes"], "Your game reports crashes and errors, and a report names no player.", by("crashes")),
      line("Oldest game version", "version", "settings/versions", [], "Players on a version that is too old are told to update.", { on: ({ game_versions }) => !!game_versions }),
      line("Unique visitors", "stats", "settings/players#visitors", ["unique_visitors"], "Count how many different people open your web game.", by("unique_visitors")),
      line("Players see the platforms", "stats", "settings/players#platforms", ["platforms"], "Your game can show which platforms others play on.", by("platforms")),
      line("Player segments", "players", "players/segments", ["segments"], "Groups of players by what they do, for rules and live config.", by("segments")),
      line("A/B tests", "test", "config/+tests", ["experiments"], "Try other values of live config, and see which does better.", by("experiments")),
      line("AI checks", "check", "settings/checks", ["name_checks", "name_country", "feedback_checks", "sent_checks"], "An AI model looks at names, feedback, texts or pictures.", { on: ({ checks }) => checks.names || checks.feedback || checks.calls }),
      line("Steam", "steam", "settings/steam", ["steam_sync"], "Send scores and achievements to Steam too."),
    ],
  ],
];

/** What the privacy list names and no line above turns on. */
const ELSEWHERE: Partial<Record<Feature, string>> = { webhooks: "keys/webhooks" };
/** Where a feature of worker/consent.ts is turned on, as `to` of a line. */
export const placeOf = (feature: Feature) => GROUPS.flatMap(([, lines]) => lines).find(({ of }) => of.includes(feature))?.to ?? ELSEWHERE[feature];
export const addressOf = (to: string, app: { id: string; workspace: { id: string } }) => (to.startsWith("studio/") ? `/app/s/${encodeURIComponent(app.workspace.id)}/${to.slice("studio/".length)}` : `/app/${app.id}/${to}`);

export function Features({ setup }: { setup: Rewards }) {
  const { app } = useApp();
  const all = { ...setup, boards: app.boards };
  return (
    <>
      <p className="quiet">Everything this app can do for players, and where you turn it on. It holds for this app only.</p>
      {app.for_children && <p className="quiet">This app is made for children, so what is not for them stays off. <Link to={`/app/${app.id}/settings/privacy#children`} state={{ view: true }}>Change the answer</Link></p>}
      {GROUPS.map(([title, lines]) => (
        <Part key={title} title={title}>
          <ul className="holds beside">{lines.map((one) => <Row key={one.name} one={one} setup={all} />)}</ul>
        </Part>
      ))}
    </>
  );
}

function Row({ one: { name, about, sign, of, to, on, needs }, setup }: { one: Line; setup: Setup }) {
  const { app } = useApp();
  const is = !!on?.(setup);
  const closed = !is && !!app.for_children && !!of[0] && !!lineOf(of[0]).children;
  const first = closed ? "Not for an app made for children." : !is && needs?.(setup);
  return (
    <li>
      <div className="stack tight">
        <h3><Signed of={sign}>{name}</Signed></h3>
        <p className="quiet small">{about}</p>
        {first && <p className="quiet small">{first}</p>}
      </div>
      <div className="row">
        {on && <State is={is ? "good" : "none"}>{is ? "on" : "off"}</State>}
        <Go to={addressOf(to, app)} kind="plain">Open<span className="sr"> {name}</span></Go>
      </div>
    </li>
  );
}
