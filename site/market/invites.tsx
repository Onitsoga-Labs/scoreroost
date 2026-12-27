import { nth } from "../../worker/app-object/format";
import { forAdults } from "../../worker/children";
import { LINK_WORDS } from "../../worker/link-words";
import { PLATFORMS } from "../../worker/listing-words";
import { GROUPS, INVITES, INVITE_LINKS, PLAYER_CARDS, RECENT } from "../../worker/numbers";
import { EXAMPLE_NOW } from "../../worker/reference";
import { call, count } from "../features";
import { nameOf } from "../home/people";
import { Sign, T } from "../layout";
import { pretty } from "../pages";
import { Badge } from "./art";
import { BEGIN, CARD, CITIES, GROUPED, HIGH, IN, INVITED, LINKS, PEOPLE, SHOWN, SPOTS, type State, YOU, saysOf, stateOf } from "./came-by-link";
import { outline } from "./eggs";
import { End, Opening, Sample, type Show } from "./frame";
import { Untried } from "./untried";

/** A call of the reference with its example: the request, what is sent, and the response. */
const asked = (id: string) => {
  const { method, path, example } = call(id);
  const params = (example.params ?? {}) as Record<string, string>;
  return `${method} ${path.replace(/:(\w+)/g, (_, name) => params[name]!)}\n\n${pretty(example.body)}\n\n${pretty(example.answer)}`;
};
const CODE = (call("create-invite-link").example.answer as { code: string }).code;
const FRIEND = call("use-invite-link").example.params!.id as string;
export const WELCOME = { player: FRIEND, occurred_at: EXAMPLE_NOW, actions: [{ name: LINKS.currencies[0]!.earn[1]!.on }] };

/* The page that the friend sees, with the words of the real one: worker/link-page.ts. */
const GAME = "Nightjar";
const words = (word: keyof typeof LINK_WORDS, platform = "") => LINK_WORDS[word].replace("{game}", GAME).replace("{platform}", platform);
const STORES = [PLATFORMS.ios, PLATFORMS.android];
const WEB = new URL(LINKS.invite_links.web).host;

const EggAt = ({ x, y = "100%", blue }: { x: string; y?: string; blue?: boolean }) => (
  <svg x={x} y={y} overflow="visible">
    <path d={outline(blue ? HIGH.you : HIGH.them)} fill={blue ? "url(#egg-light)" : "url(#shell-light)"} />
  </svg>
);

const Hanging = () => (
  <figure className="hang">
    <svg className="line-of" width="100%" height="100%" overflow="visible" aria-hidden="true">
      {/* A light egg and a heavy page: the wire is straight between what pulls at it. */}
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible">
        <path className="string" d="M0 0 L12 28 L54 100 L100 0" />
      </svg>
      <EggAt x="12%" y="28%" blue />
    </svg>
    <div
      className="leaf"
      role="img"
      aria-label={`The page behind an invite link. It says: ${words("invites")}. It has buttons to open the game, to play in the browser and for two app stores, and the code ${CODE} to type in the game.`}
    >
      <svg className="threads" width="100%" height="100%" aria-hidden="true">
        <line x1="50%" y1="0" x2="8%" y2="100%" />
        <line x1="50%" y1="0" x2="92%" y2="100%" />
      </svg>
      <div className="paper">
        <p className="game">
          <i>{GAME[0]}</i> <b>{GAME}</b>
        </p>
        <p className="asks">{words("invites")}</p>
        <p className="press first">{words("open")}</p>
        <p className="press">
          {words("web")} <small>{WEB}</small>
        </p>
        <p className="stores">
          {STORES.map((store) => (
            <span key={store} className="press">
              {words("store", store)}
            </span>
          ))}
        </p>
        <p className="code">
          <b>{CODE}</b> {words("how")}
        </p>
      </div>
    </div>
    <figcaption>Your friend's side of the link. The page never shows who sent it.</figcaption>
  </figure>
);

const STATES: Record<State, [sign: "waiting" | "done" | "stop", says: string]> = {
  waiting: ["waiting", "Waiting for the tutorial"],
  counted: ["done", `Counted. You got ${LINKS.currencies[0]!.earn[0]!.each} coins`],
  old: ["stop", "Not a new player"],
  full: ["stop", "Not counted. The limit is reached"],
};
const says = saysOf(BEGIN);

const RULES: [title: string, says: string][] = [
  ["They're new", `They first played less than ${INVITE_LINKS.new_hours} hours before sending the code.`],
  ["They did what you asked", `After the code, your server sends the action you picked, or confirms the player with one call. There are ${INVITE_LINKS.wait_days} days for that. The same action sent by the game doesn't count, because a modified game could fake it.`],
  ["One inviter per new player", "If they type two codes, they count for the first inviter, unless that player has already reached the limit."],
  ["You set the limit", `${INVITE_LINKS.most.usual} players can count for each inviter unless you choose another number, up to ${INVITE_LINKS.most.most}.`],
];

const WAYS: [title: string, says: string][] = [
  ["The game is installed", "“Open the game” goes to an address that you choose, with the code in it."],
  ["They come from Google Play", "The code is in the store link, and your game can read it after the install. Do that only after the player taps “I have an invite”, because it reads something from their device."],
  ["They come from the App Store", "The App Store link doesn't carry the code, so your friend types it. It has eight characters, and small letters or spaces are fine."],
  ["They play in the browser", "The link opens your web game with the code in its address."],
];

const TO_PLAY: [title: string, says: string][] = [
  ["How the friend finds out", `Your game reads a list of open invites and shows them. For a player's first ${INVITES.sent} new invites a day, your server also gets an \`invite.sent\` webhook, in case you want to tell the friend another way.`],
  ["If the friend says no", "The sender isn't told. It looks like an invite nobody answered."],
  ["Asking the same friend again", `Another room for the same friend within ${INVITES.same} minutes replaces the first one, without a new push.`],
  ["If a player doesn't want invites", "They can turn them off. Blocking someone ends the invites between the two."],
];

const LACKS = [
  "Players can't invite strangers to play. A play invite goes to a friend, so friends have to be on.",
  "Without a server, no invite is counted. A link can still open your game and carry data that you add, such as a room code.",
  "Opening a link doesn't make two people friends. Your game can offer that afterwards.",
  "ScoreRoost can't tell if someone makes a second account for the reward, or deletes theirs and starts again. A low limit helps, and so does an action that takes some effort.",
  "There's no ranking of one group against another, such as Porto against Braga.",
  "It can't say what the app stores allow. Neither Apple nor Google names rewards for inviting a friend, and both forbid them for ratings and reviews. Read their rules before you use them in a mobile game.",
];

export const invites: Show = {
  path: "/invites",
  title: "Invite friends and referral rewards for games | ScoreRoost",
  description: "Players share an invite link, and each new player who joins counts once. Add play invites, city or school leaderboards and player cards.",
  sky: "moss",
  files: ["invites.css", "invites.js"],
  body: (
    <>
      <Opening
        title="Reward players when a friend joins through their link"
        lead="A player shares a link, a friend installs your game and types the code. Once that friend finishes your tutorial, ScoreRoost counts the invite, and you can reward both players."
        more={["/docs/social#links", "Invite link docs"]}
        beside={<Hanging />}
      >
        <div className="wrap not-yet">
          <Untried of="invites" />
        </div>
      </Opening>

      <section className="part wrap">
        <div className="head">
          <h2>Only new players count, and only once</h2>
          <p>Anyone can post a link in public, so opening it isn't enough. A referral counts when the friend is new and has done something you chose, such as finishing the tutorial.</p>
        </div>

        <div className="came" id="came">
          <p className="says">
            <b id="big">{says.big}</b> <span id="small">{says.small}</span>
          </p>
          <p className="note" hidden>
            You're the blue one. All four typed your code. Pick who finishes the tutorial.
          </p>
          <div className="lane up">
            <svg className="still" width="100%" height="100%" overflow="visible" aria-hidden="true">
              <line x1="0" x2="100%" y1="100%" y2="100%" />
              <EggAt x={`${YOU}%`} blue />
              {SPOTS.map((x, i) => (i < BEGIN.length ? <EggAt key={x} x={`${x}%`} /> : <svg key={x} x={`${x}%`} y="100%" overflow="visible"><path className="ring" d={outline(HIGH.them)} /></svg>))}
            </svg>
          </div>
          <p className="wire-of">Counted for you</p>
          <p className="wire-of low" id="typed">
            Typed your code
          </p>
          <ol className="four" aria-labelledby="typed">
            {PEOPLE.map((person) => {
              const now = stateOf(BEGIN, person);
              const came = BEGIN.includes(person.id);
              return (
                <li key={person.id} data-who={person.id}>
                  <div className="lane">
                    <svg className="still" width="100%" height="100%" overflow="visible" aria-hidden="true">
                      <line x1="0" x2="100%" y1="100%" y2="100%" />
                      {came ? <rect x={IN - 1} y="100%" width="2" height="10" transform="translate(0 -5)" /> : <EggAt x={`${IN}`} />}
                    </svg>
                  </div>
                  <div className="who">
                    <h3>{person.name}</h3>
                    <p>{person.says}</p>
                    {(Object.keys(STATES) as State[]).map((state) => (
                      <p key={state} className="is" data-is={state} hidden={state !== now}>
                        <Sign of={STATES[state][0]} />
                        {STATES[state][1]}
                      </p>
                    ))}
                    <button className="button" type="button" hidden aria-label={`${came ? "Send it again" : "Send tutorial_done"} for: ${person.name}`}>
                      {came ? "Send it again" : "Send tutorial_done"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="over" hidden>
            <button className="button" type="button" id="over">
              Start over
            </button>
          </p>
          <p className="sr" id="said" role="status" />
        </div>

        <dl className="lines rules">
          {RULES.map(([title, says]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{says}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="part wrap">
        <div className="head">
          <h2>Set the reward for both players</h2>
          <p>
            Pick the action that confirms a referral and the action the inviter gets for it. Give that action <a href="/currencies">coins or XP</a>, or progress on an <a href="/achievements">achievement</a>, as you would for any other. For the new player, your server sends an action of its own once the referral is confirmed.
          </p>
        </div>
        <div className="pair">
          <Sample what="In the body of POST /v1/setup">{pretty(LINKS).replace('"on": "tutorial_done"', '**"on": "tutorial_done"**').replace('"counts_as": "friend_joined"', '**"counts_as": "friend_joined"**')}</Sample>
          <div>
            <Sample what="A player makes a link">{asked("create-invite-link")}</Sample>
            <Sample what="The friend typed the code">{asked("use-invite-link").replace('"referral": true', '**"referral": true**')}</Sample>
          </div>
        </div>
        <div className="pair">
          <div className="notes">
            <p>
              Send an event for the new player before the code, such as <code>signed_up</code>, because ScoreRoost has to know them first. After the tutorial, send <code>tutorial_done</code>. That's what counts them and pays the inviter.
            </p>
            <p>
              If a call times out, send it again. Each reward is still paid once. Don't send the welcome if you get <code>no_referral</code>, because no invite counts for that player, or if <code>confirmed</code> is <code>false</code>, for example because the inviter has reached the limit.
            </p>
            <p>
              You also get a <code>referral.done</code> <a href="/docs/webhooks">webhook</a> with the inviter and how many players they've brought.
            </p>
          </div>
          <Sample what="They finished the tutorial, so your server rewards them too">
            {`${asked("confirm-referral").replace('"confirmed": true', '**"confirmed": true**')}\n\nPOST /v1/events\nIdempotency-Key: welcome-${FRIEND}\n\n${pretty(WELCOME)}`}
          </Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>What happens when the friend doesn't have the game yet</h2>
            <p>
              The link opens a page on your own copy with your game's name, its logo and the store links from <a href="/docs/profile">your app's profile</a>. The page has no script and no cookie, and ScoreRoost doesn't try to recognize the phone later. That's why there's a code.
            </p>
            <p>
              A player can have {INVITE_LINKS.open} links open and make {INVITE_LINKS.made} in 24 hours. A link works for {INVITE_LINKS.days.usual} days unless you choose another number, up to {INVITE_LINKS.days.most}, and the player can take it back.
            </p>
            <p className="untried">We haven't tried the page with a real store yet, or read a code after an install from Google Play.</p>
          </div>
          <dl className="ways">
            {WAYS.map(([title, says]) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{says}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Let players ask a friend to play right now</h2>
            <p>
              This is a separate feature for <a href="/docs/friends">friends</a> who already have your game. The invite carries your room code and ends after {INVITES.minutes.usual} minutes, or another time you choose, up to {INVITES.minutes.most / 1440} days. Your game reads the list and shows a Join button.
            </p>
          </div>
          <div>
            <dl className="lines">
              {TO_PLAY.map(([title, says]) => (
                <div key={title}>
                  <dt>{title}</dt>
                  <dd>
                    <T>{says}</T>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="codes">
              <Sample what="In the body of POST /v1/setup">{INVITED}</Sample>
              <Sample what="Invite a friend to a room">{asked("invite-to-play")}</Sample>
            </div>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="top">
          <h2>A leaderboard for every city, school or club</h2>
          <p>
            Name up to {GROUPS.kinds} kinds of <a href="/docs/social#groups">group</a>. Your leaderboards can then rank players inside each one, and you don't send anything extra with a score.
          </p>
        </div>
        <table className="team">
          <caption>The weekly board, by city</caption>
          <thead>
            <tr>
              <th scope="col">City</th>
              <th scope="col">Players with a score</th>
              <th scope="col">What the game shows</th>
            </tr>
          </thead>
          <tbody>
            {CITIES.map(({ name, players, place }) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>
                  <b>Players with a score</b>
                  {players}
                </td>
                <td>
                  <b>What the game shows</b>
                  {place ? `You're ${nth(place)}` : players >= GROUPED.groups[0]!.least ? "A ranking, without you in it" : `No ranking yet. It needs ${GROUPED.groups[0]!.least} players`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="cases">
          <div>
            <h3>The player picks</h3>
            <p>
              Good for a city. You give a list, and the player chooses from it up to {GROUPS.changes} times a day. A player can pick another city and see its ranking, so don't treat this kind as private. With <code>open</code> on, anyone can read these rankings, so say that in your game before players choose.
            </p>
          </div>
          <div>
            <h3>Your server sets it</h3>
            <p>Use this for a school or a class. Nobody can move themselves into another one. With <code>open</code> off, your game can only read the ranking of the player's own group.</p>
          </div>
        </div>
        <div className="pair">
          <div className="notes">
            <p>ScoreRoost never works out a city from an IP address. A player can leave a group or say no to all of them, and you can have it forgotten {GROUPS.forget.least} to {GROUPS.forget.most} days after they last chose it.</p>
            <p>The ranking shows where players are now, so when someone changes city, their scores come along. The others in a group see a player's name and score.</p>
          </div>
          <Sample what="In the body of POST /v1/setup">{GROUPED}</Sample>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Show who they're playing with</h2>
            <p>
              When a player taps a name, your game can show a small profile with a level, a few achievements and a streak. You choose the fields for the whole game, up to {PLAYER_CARDS.goals} achievements and {PLAYER_CARDS.numbers} numbers. One call returns the <a href="/docs/social#cards">cards</a> for everyone on the screen, up to {PLAYER_CARDS.game} from a game.
            </p>
            <p>
              Your game can also list the last {RECENT.players.usual} people someone played with, for {RECENT.days.usual} days unless you change that, so they can send a friend request after a good match. Your server says who played together, and a match in a live room is added by itself when it ends with a result. Friends have to be on, with requests allowed. Players can take themselves off that list. Someone who hides from public leaderboards has no card and isn't on it.
            </p>
          </div>
          <div>
            <div className="card">
              <p className="name-of">{nameOf(3)}</p>
              <p>Level {SHOWN.level}</p>
              <ul aria-label="Achievements">
                {SHOWN.goals.map(([title, art]) => (
                  <li key={title}>
                    <Badge of={art} />
                    {title}
                  </li>
                ))}
              </ul>
              <p className="numbers">
                <span>{SHOWN.days}-day streak</span> <span>{SHOWN.wins} wins</span>
              </p>
            </div>
            <Sample what="In the body of POST /v1/setup">{CARD}</Sample>
          </div>
        </div>
      </section>

      <section className="part wrap">
        <div className="split">
          <div>
            <h2>Before you turn on invites and groups</h2>
            <p>Say in your privacy notice that you keep who joined through whose link, which group a player is in and who they played with, and what others see on a player's card. If your links lead to Google Play, Google gets the link's code.</p>
            <p>
              Players can say no to groups and to the list of recent players, hide their card, and take back a link they shared. Your game needs a switch or a button for each. Who already joined with a link is kept for {INVITE_LINKS.wait_days} days after they joined. The docs have <a href="/docs/privacy#list">the sentences for your notice</a>.
            </p>
          </div>
          <ul className="lacks">
            {LACKS.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>
              A group of more than {count(GROUPS.members)} players has no ranking. Use a leaderboard's <a href="/docs/boards">segment</a> for those.
            </li>
            <li>
              {forAdults("some")} Of what's on this page, it can only have player cards, without the numbers. Here's <a href="/docs/privacy#children">everything it can't use</a>.
            </li>
          </ul>
        </div>
      </section>

      <End title="Give your players a link to share" says="Pick what a new player has to do, set the reward, and add a Share button to your game. All of it is off until you turn it on." next={["/leaderboards", "/achievements", "/currencies"]} />
    </>
  ),
};
