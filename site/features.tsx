import { Fragment, type ReactNode } from "react";
import type { z } from "zod";
import { MOST_WEBHOOKS } from "../worker/app-object/outbox";
import { currencyInWords, goalInWords, guestInWords, streakInWords } from "../worker/app-object/setup";
import { childrenInWords, forAdults } from "../worker/children";
import { ABOUT, type Feature, needLine } from "../worker/consent";
import { ICONS } from "../worker/icons";
import { MOST_SCREENSHOTS, PLATFORMS, PLAY_MODES, PRICES, SHOTS, STATUSES } from "../worker/listing-words";
import { DEFAULT_ICONS, MOST_PICTURES } from "../worker/looks";
import { CARD_DAYS, DELETED_DAYS } from "../worker/end-dates";
import { FRAME_SETTINGS, type GUIDE, WEBHOOK_KINDS } from "../worker/guide";
import type { Reason } from "../worker/reasons";
import { STORES_CHANGE, STORE_RULES, type StoreRule } from "../worker/store-rules";
import { REPO } from "../worker/website";
import { ALL_CALLS, FIELDS, EXAMPLE_NOW, EXAMPLE_SETUP, LIMITS, APP } from "../worker/reference";
import { DAILY_DRAW, MODULE_ROOMS, UNUSUAL } from "../worker/numbers";
import * as s from "../worker/schemas";
import { Code, Json, type Page, T, sample } from "./layout";
import { terminal } from "./pages";
import { Fields, jsonOf } from "./reference";

/*
 * The pages about what an app can have besides boards. Their code is the code of the guide that agents read, and the tests run it.
 * Every number comes from LIMITS or a schema, and every sentence about a rule from the code that writes it in the app.
 */

export const count = (n: number) => n.toLocaleString("en-US");
/** What a schema says about one of its fields. */
export const inside = (schema: z.ZodType, name: string) => jsonOf(schema).properties![name] as { maxItems: number; maxLength: number; minimum: number; maximum: number; default: number };
export const call = (id: string) => ALL_CALLS.find((call) => call.id === id)!;
export const Ref = ({ id, children }: { id: string; children: ReactNode }) => <a href={`/docs/reference#${id}`}>{children}</a>;
export const Err = ({ of }: { of: Reason }) => (
  <a href={`/docs/errors#${of}`}>
    <code>{of}</code>
  </a>
);

/** A block of the guide that is not JavaScript, as it stands there. */
const block = (topic: keyof typeof GUIDE, language: "json" | "html") => sample(topic, 0, language);

/** Who ScoreRoost is for, on the page of a feature that an app made for children cannot have. */
export const ForAdults = ({ of }: { of: Feature }) => (
  <p>
    {forAdults(of)} Here's <a href="/docs/privacy#children">everything it can't use</a>.
  </p>
);
/** What the app stores say about a feature. */
export const Stores = ({ of }: { of: StoreRule }) => (
  <p>
    {STORE_RULES[of].says} {STORES_CHANGE}{" "}
    {STORE_RULES[of].from.map(({ name, url }, i) => (
      <Fragment key={url}>
        {i > 0 && " and "}
        <a href={url}>{name}</a>
      </Fragment>
    ))}
    .
  </p>
);
export const Rule = ({ children }: { children: string }) => (
  <p className="says">
    <T>{children}</T>
  </p>
);

/** The two lists that each page ends with. */
export function Ending({ cost, cannot }: { cost: ReactNode[]; cannot: ReactNode[] }) {
  return (
    <>
      <h2 id="cost">Calls and limits</h2>
      <ul className="points">
        {cost.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {cannot.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </>
  );
}

export const Check = () => (
  <p>
    Do a dry run first with <code>"check": true</code>. Nothing is saved, and <code>reads</code> in the response explains the setup in plain words. A coding agent that's <a href="/docs/mcp">connected to your copy's MCP server</a> can check and save it for you.
  </p>
);

export const fields = (schema: z.ZodType, list: string) => <Fields call={call("save-setup")} schema={schema} before={`${list}.`} />;

/* ---- Streaks ---- */

const streaks: Page = {
  path: "/docs/streaks",
  nav: "Streaks",
  title: "Add daily or weekly streaks | ScoreRoost docs",
  description: "Count the days or weeks in a row that a player shows up, with freezes, days off and a webhook that warns you before a streak breaks.",
  body: (
    <>
      <h1>Add daily or weekly streaks</h1>
      <p>A streak counts how many days or weeks in a row a player has done something, such as finishing the daily puzzle. Set it up once, then send an event each time they do it.</p>
      <p>
        A game without a server can send the action itself if you set <code>unchecked</code> on the streak. Players can fake that, so it can't give anything of value: see <a href="/docs/no-server#streaks">streaks without a server</a>.
      </p>

      <h2 id="set-up">Set up a streak</h2>
      <Json what="In the body of POST /v1/setup">{{ streaks: EXAMPLE_SETUP.streaks }}</Json>
      <Check />
      <Rule>{streakInWords(s.streak.parse(EXAMPLE_SETUP.streaks[0]))}</Rule>
      {fields(s.streak, "streaks")}

      <h2 id="send">Send the action</h2>
      <p>Send an event when the player finishes the thing that keeps the streak going. An event can carry actions, scores or both.</p>
      <Code what="Your server, in JavaScript">{sample("streaks", 0)}</Code>
      <p>
        The response has <code>streaks</code>. In each one, <code>run</code> is the current streak, <code>best</code> is the player's longest and <code>freezes</code> is how many they have left. The <code>state</code> is <code>done_today</code> when the current day or week already counts, <code>open</code> when it doesn't count yet, and <code>broken</code> when the streak has ended.
      </p>

      <h2 id="read">Show the streak to the player</h2>
      <Code what="Your server, in JavaScript">{sample("streaks", 1)}</Code>
      <p>
        If you haven't sent any events for a player yet, you get <Err of="no_player" />. A web page can read its own player's streak with a <a href="/docs/player-tokens">player token</a>.
      </p>

      <h2 id="day">Time zones and late nights</h2>
      <p>
        Send <code>utc_offset</code> with each event and each read, so the day ends at the player's own midnight. It's the player's offset from UTC in minutes, such as <code>-300</code>. Without it, days follow UTC.
      </p>
      <p>
        <code>day_starts</code> is for night owls. Set it to 120, and a puzzle finished at 1 a.m. still counts for the day before.
      </p>

      <h2 id="freezes">Freezes</h2>
      <p>When a player misses a day, a freeze is used automatically. It saves the streak, but the missed day doesn't add to it. You can also give a freeze as the reward for an <a href="/docs/goals">achievement</a>.</p>
      <p>A player who misses more days than they have freezes starts over. If the event was only late, it still fills in its day for up to 7 days, unless your server has set the streak since.</p>

      <h2 id="days-off">Days off</h2>
      <p>
        Use <code>days_off</code> for weekdays when nobody has to play: <code>[6, 7]</code> is Saturday and Sunday. Skipping a day off doesn't use a freeze or end the streak, and playing on one still counts. The warning comes for the next day
        that isn't off. Days off apply to every player, so you can't pause the streak of just one.
      </p>

      <h2 id="repair">Restore a streak or give freezes</h2>
      <p>
        If a player loses a streak because of an outage on your side, your server can fix it with <Ref id="change-streak">one call</Ref>. The call sets the streak to what it was at the end of yesterday. It can also give freezes, up to the streak's maximum, but those only cover days the player misses later. If the player has
        already played today, today is added on top. Events from before today no longer change a streak that you've set.
      </p>

      <h2 id="warning">Warn players before a streak breaks</h2>
      <p>
        Set <code>warn_before</code>, and you get a <code>streak.at_risk</code> <a href="/docs/webhooks">webhook</a> that lists players who could lose their streak and haven't played yet. The app can also send the reminder itself: write a <a href="/docs/messages#templates">text</a> for <code>streak.ends</code>. It goes to the inbox in your game, and it can also <a href="/docs/push">ring by push</a>.
      </p>
      <p>
        You get one warning for each day that needs an action. If a freeze covers a missed day, the next day gets its own warning. When the streak ends, the warnings end too. A player whose data is restricted isn't in the list, and there's no warning while the streak is off.
      </p>

      <Ending
        cost={[
          <>
            The action is part of the event, so streaks take no extra call. The rows it writes count toward your <a href="/docs/limits#day">spending limits</a>.
          </>,
          <>
            <Ref id="get-progress">Reading a streak</Ref> doesn't count toward the limit.
          </>,
          "Restoring a streak or giving freezes counts as one event.",
          `An app can have up to ${inside(s.setup, "streaks").maxItems} streaks.`,
        ]}
        cannot={[
          <>It doesn't store a time zone, except for a warning. For that it stores when the player's day ends, by the last <code>utc_offset</code> that counted, until the streak ends. After an import that's UTC until the first event.</>,
          "Players can't choose when a freeze is used.",
          <>Players can't set the length of their streak. Only your server can. With <code>unchecked</code>, they can fake the action that counts.</>,
          <>
            Once players have a streak, its rules are fixed. You can still change its <code>title</code>, <code>description</code>, <code>icon</code>, <code>banner</code>, <code>unchecked</code> and <code>off</code>. For other rules, turn it off and create one with a new key.
          </>,
        ]}
      />
    </>
  ),
};

/* ---- Currencies and XP ---- */

const points: Page = {
  path: "/docs/points",
  nav: "Currencies and XP",
  title: "In-game currencies, XP and levels | ScoreRoost docs",
  description: "Give players coins to earn and spend, or XP with levels. Set daily caps, run a double XP weekend, and see the reason for each change.",
  body: (
    <>
      <h1>Add in-game currencies, XP and levels</h1>
      <p>
        A currency is either coins that your server can spend, or XP that takes a player up through levels. Give it <code>levels</code> and it's XP. Leave them out and it's coins. A player can have both, because each one is a currency of its own.
      </p>

      <h2 id="set-up">Set up coins and XP</h2>
      <Json what="In the body of POST /v1/setup">{{ currencies: EXAMPLE_SETUP.currencies }}</Json>
      <Check />
      {EXAMPLE_SETUP.currencies.map((one) => (
        <Rule key={one.key}>{currencyInWords(s.currency.parse(one))}</Rule>
      ))}
      {fields(s.currency, "currencies")}

      <h2 id="earn">Earn points from actions</h2>
      <p>
        Send <code>actions</code> with an event, the same way as for a <a href="/docs/streaks#send">streak</a>. The <code>points</code> in the response show the <code>amount</code> that the player got, their new <code>balance</code> and their <code>level</code>.
      </p>
      <p>
        An <code>earn</code> rule with a negative <code>each</code> takes points away, for example when a player loses a match.
      </p>

      <h2 id="spend">Add or spend from your server</h2>
      <Code what="Your server, in JavaScript">{sample("points", 0)}</Code>
      <p>
        Wait for the response before you hand over the item. If the request times out, send it again with the same <code>Idempotency-Key</code>, and the player pays only once. The response to a repeat is only{" "}
        <code>{'{ "duplicate": true }'}</code>, so read the balance from <Ref id="get-progress">the player's progress</Ref>.
      </p>
      <p>
        A player's events and purchases share the same set of keys, so start each key with what it's for, such as <code>shop:81</code> and <code>result:81</code>. If you reuse a key for something else, you get <code>duplicate</code> and no coins are taken.
      </p>
      <p>
        A balance never goes below 0. If the player can't afford something, you get <Err of="not_enough" /> and nothing is taken. The key isn't used up, so the same order can try again later.
      </p>
      <p>
        For a penalty, send <code>to_zero: true</code>. A player who has less than the amount then ends up at 0, and you don't get an error.
      </p>
      <p>
        You can take XP away too, and the player's level drops with it. When they climb back, you don't get a second <code>level.up</code> webhook for a level that they already had.
      </p>

      <h2 id="start">Give new players some coins</h2>
      <p>A balance starts at 0. To start players off with something, create an achievement with a single step. It pays out once.</p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("points", 1, "json")) as object}</Json>
      <p>
        For this one, your server sends the action <code>app_opened</code> when a player opens the game.
      </p>

      <h2 id="boost">Run a double XP weekend</h2>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("points", 2, "json")) as object}</Json>
      <p>
        Saving replaces the whole currency, so include its <code>levels</code> and <code>earn</code> along with the <code>boost</code>. The boost applies to events whose <code>occurred_at</code> is inside its dates, and it ends on its own.
      </p>
      <p>
        Only points earned from actions are multiplied. Penalties stay the same, and so does everything that achievements, quests, rules and your server give. <code>day_cap</code> still applies to the boosted amount.
      </p>

      <h2 id="most">Cap a balance</h2>
      <p>
        Set <code>most</code>, and players stop gaining points once they reach it. A balance that's already higher isn't cut.
      </p>

      <h2 id="read">Show balances and history</h2>
      <p>
        <Ref id="get-progress">The player's progress</Ref> has every balance and level. To know when somebody levels up, add a <a href="/docs/webhooks">webhook</a> for <code>level.up</code>.
      </p>
      <p>
        When a player asks where their coins went, look at <Ref id="list-points">the points history</Ref>. It lists the changes to a balance, newest first, each with its reason.
      </p>

      <Ending
        cost={[
          "Points from actions take no extra call.",
          <>
            Each <Ref id="add-points">call that adds or spends points</Ref> counts as one event.
          </>,
          `An app can have up to ${inside(s.setup, "currencies").maxItems} currencies.`,
        ]}
        cannot={[
          "It takes no payments, and players can't send points to each other.",
          "You don't get a webhook when a player's level drops.",
          <>
            Adding points doesn't create a player. Send an event for them first, or you get <Err of="no_player" />.
          </>,
          <>
            Once players have a currency, its <code>levels</code> are fixed. You can still change its <code>title</code>, <code>description</code>, <code>icon</code>, <code>banner</code>, <code>off</code>, <code>earn</code>, <code>boost</code> and <code>most</code>.
          </>,
        ]}
      />
    </>
  ),
};

/* ---- Achievements and quests: `goals` in the API ---- */

const GOALS = (JSON.parse(block("goals", "json")) as { goals: z.input<typeof s.goal>[] }).goals;
/** It needs nothing else in the setup, so that it works when somebody copies it. The test sends it to a new app. */
export const FIRST_GOAL = { goals: [{ key: "first-puzzle", title: "First puzzle", steps: [{ on: "puzzle_done", count: 1 }] }] } satisfies z.input<typeof s.setup>;
const ITS_STREAKS = [s.streak.parse(EXAMPLE_SETUP.streaks[0])];

const goals: Page = {
  path: "/docs/goals",
  nav: "Achievements & quests",
  title: "Achievements, badges and quests | ScoreRoost docs",
  description: "Add achievements with levels, daily and weekly quests, secret badges, and shared achievements that all your players work on together.",
  body: (
    <>
      <h1>Add achievements, badges and quests</h1>
      <p>
        Give players a badge for something they've done, and coins or XP with it if you like. An achievement is earned once, or level by level. A quest resets each day, week or month, or runs between two dates. In the API, they're all called{" "}
        <code>goals</code>.
      </p>
      <p>
        An achievement or a quest can also be shared, so that a team or all your players work on it together. Both count the actions that your server sends. A game without a server can send them itself for <a href="/docs/no-server#streaks">achievements with <code>unchecked</code></a>, but those can't give rewards.
      </p>

      <h2 id="set-up">Set up achievements and quests</h2>
      <p>The smallest achievement needs one action and a count. This one is earned with the first puzzle:</p>
      <Code what="Terminal">{terminal({ method: "POST", url: `${APP}/v1/setup`, headers: ["Authorization: Bearer $SCOREROOST_KEY", "Content-Type: application/json"], body: FIRST_GOAL })}</Code>
      <Check />
      <p>
        Here are bigger ones: levels, a quest for one weekend, a shared achievement and a daily quest. They give a freeze for the <a href="/docs/streaks">daily streak</a> and pay in the <a href="/docs/points">coins</a> from those pages, so set those up first.
      </p>
      <Json what="In the body of POST /v1/setup">{{ goals: GOALS }}</Json>
      {GOALS.map((one) => (
        <Rule key={one.key}>{goalInWords(s.goal.parse(one), ITS_STREAKS)}</Rule>
      ))}
      {fields(s.goal, "goals")}

      <h2 id="badges">Badges</h2>
      <p>
        Every achievement and quest has a badge. Pick one of our <a href="/docs/looks#drawings">built-in drawings</a> with <code>icon</code>, or upload your own picture in your copy. If you do neither, players see a medal.
      </p>
      <p>
        In the <a href="/docs/embed#progress">progress embed</a>, the ring around a badge has one arc for each level, and an arc lights up when the player gets that level. A badge they haven't earned yet is gray, with a lock and their count so far.
      </p>

      <h2 id="progress">Send actions and read progress</h2>
      <p>
        Send <code>actions</code> with an event, the same way as for a <a href="/docs/streaks#send">streak</a>. <code>goals</code> in the response lists what the player reached with this event, so you can celebrate it right away.
      </p>
      <p>
        <Ref id="get-progress">The player's progress</Ref> has every achievement and quest with its steps and level. It also has <code>rare</code>, the number of players who have it. That call needs a secret key. A web page reads its own player's progress with a <a href="/docs/player-tokens#progress">player token</a>.
      </p>
      <p>
        To get a <a href="/docs/webhooks">webhook</a> each time a player reaches one, add <code>goal.done</code>.
      </p>

      <h2 id="quests">Daily and weekly quests</h2>
      <p>
        Set <code>resets</code>, and a quest starts from 0 each day, week or month, in UTC. Weeks start on Monday. Each time a player finishes it, it pays out and sends <code>goal.done</code> again.
      </p>
      <p>
        An action counts for the day, week or month of its <code>occurred_at</code>. Once a player has moved on to a new one, late actions from an earlier one no longer count for this quest.
      </p>
      <p>
        A shared quest can't have <code>resets</code>, and nothing can wait for a resetting quest with <code>after</code>. <code>rare</code> counts each player once per level, however often they repeat the quest.
      </p>

      <h2 id="daily-draw">Quests that change each day</h2>
      <p>
        Write a list of daily quests, set <code>daily_draw</code> on each, and every player gets the same few each day. <code>daily_draw_size</code> says how many, from {DAILY_DRAW.least} to {DAILY_DRAW.most}. It's {DAILY_DRAW.usual} if you don't set it. With fewer quests in the list, all of them are on.
      </p>
      <Json what="In the body of POST /v1/setup">
        {{
          daily_draw_size: 2,
          goals: [
            { key: "three-puzzles", title: "Finish 3 puzzles", steps: [{ on: "puzzle_done", count: 3 }], resets: "day", daily_draw: true },
            { key: "no-hints", title: "Win without a hint", steps: [{ on: "clean_win", count: 1 }], resets: "day", daily_draw: true },
            { key: "early-bird", title: "Play before breakfast", steps: [{ on: "early_game", count: 1 }], resets: "day", daily_draw: true },
          ],
        }}
      </Json>
      <p>
        The draw changes at 00:00 UTC. An action only counts for a quest that's drawn on the day of its <code>occurred_at</code>. In <Ref id="get-progress">the player's progress</Ref> and <Ref id="public-catalog">the public list</Ref>, each of these quests has <code>drawn</code> and{" "}
        <code>next_draw_at</code>, so your game can show today's quests and a countdown.
      </p>
      <p>
        If you add, remove or turn off a quest, today's draw changes by one quest at most, and players keep what they reached. The draw isn't a secret: anyone who knows the keys of your quests can work out tomorrow's. A quest can be drawn for a player who can't start it yet because of <code>after</code>, so leave <code>after</code> out here.
      </p>

      <h2 id="by-hand">Give an achievement by hand</h2>
      <p>
        Your server can give an achievement for something that you don't send as an action, such as winning a contest, or to make up for a bug. In your copy, there's also a button for it on the player's page.
      </p>
      <Code what="Your server, in JavaScript">{sample("goals", 0)}</Code>
      <p>
        <Ref id="give-goal">The call</Ref> gives the player every level up to <code>level</code> that they don't have yet. Each one pays out and sends <code>goal.done</code>, as if they had earned it.
      </p>
      <dl className="fields">
        <div>
          <dt>Given twice</dt>
          <dd>Levels that the player already has aren't given or paid again.</dd>
        </div>
        <div>
          <dt>
            With <code>resets</code>
          </dt>
          <dd>It counts for the current day, week or month, and then the quest resets as usual.</dd>
        </div>
        <div>
          <dt>
            <code>starts</code>, <code>ends</code> and <code>after</code>
          </dt>
          <dd>You can give it anyway. Achievements and quests that wait for this one can then start.</dd>
        </div>
        <div>
          <dt>Secret</dt>
          <dd>The player can see it from then on.</dd>
        </div>
        <div>
          <dt>Turned off, or shared</dt>
          <dd>You can't give it, and the response says why.</dd>
        </div>
      </dl>

      <h2 id="undo">Take an achievement back</h2>
      <Code what="Your server, in JavaScript">{sample("goals", 1)}</Code>
      <p>
        Use <Ref id="remove-goal">this call</Ref> after a bug or when a player cheated. It removes their count and level, but not the coins, XP or freezes that they got for it. They can earn it again, and then it pays out again.
      </p>

      <Ending
        cost={["Actions are part of the event, so achievements and quests take no extra call.", `An app can have up to ${inside(s.setup, "goals").maxItems} achievements and quests.`]}
        cannot={[
          "Achievements and quests count actions. They can't look at a player's score.",
          <>
            Events count in the order in which they arrive, which matters when you use <code>after</code>.
          </>,
          "You can't give a shared achievement or quest to one player, or take it from one.",
          "When a shared achievement or quest is reached, each player who took part is paid at their next event with actions.",
          <>
            Once a player has made progress on an achievement or a quest, only <code>title</code>, <code>description</code>, <code>icon</code>, <code>banner</code>, <code>unchecked</code>, <code>daily_draw</code>, <code>steam</code> and <code>off</code> can change.
          </>,
        ]}
      />
    </>
  ),
};

/* ---- Icons, banners and the catalog ---- */

const looks: Page = {
  path: "/docs/looks",
  nav: "Icons and banners",
  title: "Icons and banners for boards and badges | ScoreRoost docs",
  description: "Give your leaderboards, badges, streaks and currencies an icon and a banner, and read them all in one call to build a menu for your games.",
  body: (
    <>
      <h1>Add icons and banners to boards and badges</h1>
      <p>Leaderboards, achievements, streaks, currencies, counters and leagues can each have a short description, an icon and a banner. Your game gets them in the same reads as the scores and progress.</p>

      <h2 id="set-up">Set an icon and a banner</h2>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("looks", 0, "json"))}</Json>
      <dl className="fields">
        {(["description", "icon", "banner"] as const).map((name) => (
          <div key={name}>
            <dt>
              <code>{name}</code>
            </dt>
            <dd>
              <T>{FIELDS[name]!}</T>
            </dd>
          </div>
        ))}
      </dl>
      <p>To use your own picture, open the board or reward in your copy and upload it there. A coding agent can <a href="/docs/mcp#files">upload one from your computer</a>. The picture belongs to that app, and its test app can show it too. Rules don't have an icon, because players never see them.</p>

      <h2 id="drawings">Our drawings</h2>
      <p>
        These are the names you can use. The drawings are from Phosphor Icons: {ICONS.map((name, i) => <Fragment key={name}>{i > 0 && ", "}<code>{name}</code></Fragment>)}.
      </p>
      <p>
        If you don't choose an icon, {Object.entries(DEFAULT_ICONS).map(([kind, name], i, all) => <Fragment key={kind}>{i > 0 && (i === all.length - 1 ? " and " : ", ")}a {kind === "goal" ? "badge" : kind} shows <code>{name}</code></Fragment>)}.
      </p>

      <h2 id="read">Show them in your game</h2>
      <p>
        In every response, <code>icon</code> and <code>banner</code> are full URLs that any page or app can load. Our drawings are SVGs in your copy, such as <code>/icons/flame.svg</code>, and their URLs don't change. An uploaded icon is a PNG or a WebP, and a banner is a 1200 by 400 JPEG.
      </p>
      <p>Our drawings are black. To color one on a web page, use it as a CSS mask. Unity needs a package to show SVGs.</p>
      <p>
        The <a href="/docs/embed">leaderboard embed</a> shows the board's icon and banner once you set them. If you don't use the script that sets the height, make the iframe 126 pixels taller for the banner.
      </p>

      <h2 id="catalog">Build one menu for several games</h2>
      <p>
        <Ref id="catalog">One call</Ref> lists everything that's set up in an app. Add <code>apps=all</code>, and it also lists your other games that name this app in their <a href="/docs/studio">studio_from</a>. That setting also lets this app send actions to them.
      </p>
      <Code what="Your server, in JavaScript">{sample("looks", 0)}</Code>
      <Code what="Your web page">{sample("looks", 1)}</Code>
      <p>
        A page without a server can read <Ref id="public-catalog">the public list</Ref> with a public key. That list covers one app, and only what's public in it.
      </p>

      <Ending
        cost={["Showing a picture writes nothing to your database.", `An app and its test app can have up to ${MOST_PICTURES} uploaded icons and banners together.`]}
        cannot={[
          "You can't upload SVG files.",
          "League tiers and XP levels don't have their own icons.",
          "From your other games you only see what's public, and nothing once a game stops naming your app.",
          "Webhooks don't include icons.",
        ]}
      />
    </>
  ),
};

/* ---- The profile of an app ---- */

const PROFILE_FACTS: [field: string, words: Record<string, string>][] = [["status", STATUSES], ["play_modes", PLAY_MODES], ["price", PRICES], ["platforms", PLATFORMS]];
const profile: Page = {
  path: "/docs/profile",
  nav: "App profile",
  title: "App profile with screenshots | ScoreRoost docs",
  description: "Keep your game's type, categories, platforms, languages, store links and up to 8 screenshots in one place, and read them in one call.",
  body: (
    <>
      <h1>Describe your app with a profile and screenshots</h1>
      <p>A profile keeps the facts about your game or app in one place, in the same format for every app you have. It's private to your studio. Each app can have one, except test apps.</p>

      <h2 id="write">Write the profile</h2>
      <p>In your copy, open the app, then Settings and Profile. An owner or admin of the studio can change it. Only the type and the name are required.</p>
      <p>
        Your server can also <Ref id="save-profile">save the text</Ref>, and <a href="/docs/mcp">your coding agent</a> can write it from the text in your game. Saving replaces all the text, so <Ref id="get-profile">read the profile</Ref> first.
      </p>
      <Json what="In the body of PUT /v1/profile">{JSON.parse(sample("app_profile", 0, "json"))}</Json>

      <h2 id="fields">Fields with fixed values</h2>
      <p>These fields only accept the values listed here, so every profile describes the same thing in the same way.</p>
      <dl className="fields">
        {PROFILE_FACTS.map(([field, words]) => (
          <div key={field}>
            <dt>
              <code>{field}</code>
            </dt>
            <dd>
              {Object.entries(words).map(([code, label], i) => (
                <Fragment key={code}>
                  {i > 0 && ", "}
                  <code>{code}</code> ({label})
                </Fragment>
              ))}
              .
            </dd>
          </div>
        ))}
      </dl>
      <p>
        The <Ref id="save-profile">API reference</Ref> also lists the categories and languages. You can't put a web address, email address or phone number in the text. There are separate fields for your website and for each store link.
      </p>

      <h2 id="screenshots">Screenshots</h2>
      <p>
        Add up to {MOST_SCREENSHOTS} screenshots in your copy. Your browser resizes each one to fit {SHOTS.wide.width} by {SHOTS.wide.height} pixels if it's wide, or {SHOTS.tall.width} by {SHOTS.tall.height} if it's tall, without cropping it. It also removes the location and camera details before the upload.
      </p>
      <p>Describe each screenshot in a few words for people who can't see it. You can change the order with two buttons, which work from the keyboard too. The app's logo and banner are in its settings.</p>

      <Ending
        cost={[`An app can have up to ${MOST_SCREENSHOTS} screenshots, on top of its icons and banners.`]}
        cannot={[
          "You can't add SVG files or videos.",
          "You can't upload or reorder screenshots through the API. A coding agent can do both over MCP.",
          `“Made for children” is a setting of the profile. ${childrenInWords()}`,
          <>
            Your copy's nightly backup includes the text but not the image files. A <a href="/docs/your-data">studio export</a> includes both.
          </>,
        ]}
      />
    </>
  ),
};

/* ---- Embed and cards ---- */

const embed: Page = {
  path: "/docs/embed",
  nav: "Embed and share",
  title: "Embed a leaderboard on your site | ScoreRoost docs",
  description: "Add a public leaderboard to your page with an iframe, show players their own streaks and badges, and give them a score card to share.",
  body: (
    <>
      <h1>Embed a leaderboard on your website</h1>
      <p>Paste an iframe into your page to show a public leaderboard. You can also embed a player's own progress, link to a leaderboard page, or give players a score card to share.</p>

      <h2 id="embed">Add the leaderboard to your page</h2>
      <p>
        The leaderboard has to be public, and your public key has to allow your website. <a href="/docs/reading#web">Reading from a web page</a> explains how to set up both.
      </p>
      <Code what="Your web page">{block("web", "html")}</Code>
      <p>
        The script makes each iframe as tall as its content. The embed sends your page nothing but its height, and only if your website is on the key. Without the script, the iframe keeps the height that you give it, and longer content scrolls.
      </p>

      <h2 id="settings">Embed settings</h2>
      <p>
        Add settings to the iframe's URL. In your copy, the board's Share page has a preview that changes with the settings, and the code to paste.
      </p>
      <dl className="fields">
        {FRAME_SETTINGS.map(([names, frame, about]) => (
          <div key={names}>
            <dt>
              <code>{names}</code>
            </dt>
            <dd>
              <T>{`${frame === "Both" ? "" : `${frame} only. `}${about}`}</T>
            </dd>
          </div>
        ))}
      </dl>

      <h3>What you can customize</h3>
      <ul>
        <li>You can change the colors, light or dark look, font and corners, add your logo, and choose which parts to show.</li>
        <li>If your text or accent color would be unreadable on the background, the embed uses one that's readable.</li>
        <li>You can't add your own CSS, or load fonts and pictures from other sites. For a different layout, <a href="/docs/reading#web">read the leaderboard</a> and draw it yourself.</li>
        <li>The name ScoreRoost is shown at the bottom{REPO ? <>, unless <a href="/docs/license">a license</a> removes it</> : ""}.</li>
      </ul>

      <h3>In a phone app</h3>
      <p>
        Open the embed's URL directly in a web view, and you don't need to list a website on the key. If you put the iframe inside a page of your app, that page's origin has to be on the key, and it has to start with <code>https://</code> or be <code>http://localhost</code>. It doesn't work inside a page that's loaded from a file or from a custom scheme such as <code>capacitor://</code>.
      </p>

      <h3>What visitors see</h3>
      <p>By default, players appear under a made-up name such as “Quiet Heron 42”. Turn <a href="/docs/names">player names</a> on to show nicknames that your server sends or that players choose in the game. Where two players share one, a number tells them apart. Visitors can then report a name. A board with <code>unchecked</code> tells visitors that its scores aren't checked.</p>
      <p>
        Add <code>teams=1</code> to rank teams instead of players, on a board that counts for <a href="/docs/teams">teams</a>.
      </p>
      <p>The embed refreshes every 30 seconds while it's on screen. After an hour without a change, it stops.</p>

      <h3>What it leaves in the browser</h3>
      <p>{ABOUT.browser}</p>

      <h2 id="page">Share a leaderboard page</h2>
      <p>
        If you don't have a website, use a page that your copy makes for the board. Turn on “A page with a link” in the settings of a public board, or save the board with <code>page: true</code>. A studio owner or admin can do this. Then send the link to your players.
      </p>
      <Code what="The link">{`${APP}/b/YOUR_APP_ID/daily`}</Code>
      <p>
        The link is on the board's Share page in your copy. You can also build it yourself: <code>YOUR_APP_ID</code> is <code>app</code> in the response of <Ref id="catalog">GET /v1/catalog</Ref>.
      </p>
      <p>
        The page shows the top 20, the dates, and your app's name and logo. It doesn't need a public key. To link to a past day, week or season, add its first day, such as <code>?period=2026-12-21</code>.
      </p>
      <p>
        Players appear under the same names as in the embed. The page asks search engines not to list it, but anyone with the link can open it and pass it on. If you turn the setting off, the link stops working within seconds.
      </p>

      <h2 id="progress">Embed a player's own progress</h2>
      <p>
        A second embed shows one player's streaks, levels and badges. Put their <a href="/docs/player-tokens">player token</a> after <code>#</code> in the URL. Without one, visitors only see a short message.
      </p>
      <Code what="Your web page">{sample("web", 1, "html")}</Code>
      <p>
        Choose what appears with <code>show</code>. The other options are in the <a href="#settings">embed settings</a>, and the script from the leaderboard embed sets this one's height too. To try it before you have a token, add <code>sample=1</code> and you get made-up progress.
      </p>

      <h2 id="card">Give players a score card to share</h2>
      <Code what="Your server, in JavaScript">{sample("web", 4)}</Code>
      <p>
        A score card is a page with the player's place, score, board and made-up name at the time you created it. Anyone with the link can see it, even if the board is private. You can't make cards for a board with <code>unchecked</code>.
      </p>
      <p>
        The page is deleted after {CARD_DAYS} days, or when you delete the player. It has a button that saves the card as a picture, which players can post anywhere.
      </p>

      <Ending
        cost={[
          "The embed reads with your public key, so your server only makes a call for a player token or a card.",
          `Each app can have ${count(LIMITS.publicReadsAMinute)} reads without a player token a minute, and ${count(LIMITS.playerCallsAMinute)} with one. Repeating the same read within a few seconds doesn't count.`,
          `Each visitor without a player token can make ${LIMITS.visitorReadsAMinute} reads a minute.`,
          `Each player with a player token can make ${LIMITS.playerReadsAMinute} reads a minute.`,
          "Reads and score cards don't count as events.",
        ]}
        cannot={[
          "The embed never shows profile pictures, and it shows nicknames only when you turn names on.",
          "A link to a score card has no preview picture in chats and social posts.",
          "A score card doesn't update when the leaderboard changes.",
        ]}
      />
    </>
  ),
};

/* ---- Webhooks ---- */

const MESSAGE = {
  id: Date.parse(EXAMPLE_NOW),
  type: "goal.done",
  created_at: EXAMPLE_NOW,
  data: { goal: "ten-puzzles", title: "Ten puzzles", level: 1, player: "u_1001", occurred_at: EXAMPLE_NOW },
};

const webhooks: Page = {
  path: "/docs/webhooks",
  nav: "Webhooks",
  title: "Webhooks with signatures and retries | ScoreRoost docs",
  description: "Get notified when a leaderboard closes, a streak is about to break or a player levels up. Includes code to verify the signature.",
  body: (
    <>
      <h1>Receive and verify webhooks</h1>
      <p>Get a request on your server when a daily leaderboard closes, a streak is about to break, or a player earns an achievement. These are the types of webhook you can choose from.</p>
      <dl className="fields">
        {s.WEBHOOK_EVENTS.map((kind) => (
          <div key={kind}>
            <dt>
              <code>{kind}</code>
            </dt>
            <dd>
              <T>{`${WEBHOOK_KINDS[kind].when}. ${kind === "room.move" ? "The body" : "\`data\`"} has ${WEBHOOK_KINDS[kind].data}.`}</T>
            </dd>
          </div>
        ))}
      </dl>
      <Json what="The body of a message">{MESSAGE}</Json>
      <p>
        <code>player</code> is the player ID that you sent. Webhooks work in a test app too.
      </p>
      <p>
        <code>room.move</code> is different. It asks your server about a move in a match, and your response decides what happens. It isn't retried like a message either. <a href="/docs/match-rules">Judge each move on your server</a> has the format and a handler for it.
      </p>
      <p>
        <code>room.result</code> is sent by a <a href="/docs/module-rooms">module room</a> itself. It tries for {MODULE_ROOMS.owed} days, and the list of messages doesn't have it. <a href="/docs/module-rooms#results">The rooms page</a> has a handler for it.
      </p>

      <h2 id="check">Verify the signature</h2>
      <p>
        The signature proves that the request came from your copy. Each request has the header <code>ScoreRoost-Signature: t=&lt;seconds&gt;,v1=&lt;hex&gt;</code>. The <code>v1</code> value is the HMAC-SHA256 of <code>&lt;t&gt;.&lt;body&gt;</code> with your secret.
      </p>
      <ul className="points">
        <li>Verify the raw body, before you parse it.</li>
        <li>Compare the signatures in constant time.</li>
        <li>
          Reject a request if <code>t</code> is more than 5 minutes away from your clock.
        </li>
        <li>
          Handle each <code>id</code> only once, because a message can arrive twice.
        </li>
      </ul>
      <h3>A Cloudflare Worker</h3>
      <Code what="Your Worker">{sample("webhooks", 0)}</Code>
      <h3>Node 18 or newer</h3>
      <Code what="Your server">{sample("webhooks", 1)}</Code>
      <h3>Python</h3>
      <p>
        This is only the check itself. <code>body</code> is the raw request body, in bytes.
      </p>
      <Code what="Python">{sample("webhooks", 0, "text")}</Code>
      <h3>Test values for your own code</h3>
      <p>If you write the check in another language, it should give this <code>v1</code> for these values. The time is in the past, so skip the 5-minute check for this test.</p>
      <ul className="points">
        <li>
          Secret: <code>sr_wh_example</code>
        </li>
        <li>
          <code>t</code>: <code>1797964260</code>
        </li>
        <li>
          Body: <code>{'{"id":1797964260000,"type":"test"}'}</code>
        </li>
        <li>
          <code>v1</code>: <code>a965d44a4bb327b7f0a822bfa6d04ff4bee92e2a69dd2741b566d0bb203147cd</code>
        </li>
      </ul>

      <h2 id="add">Add the webhook</h2>
      <p>
        In your copy, open your app and add the webhook on the Keys and webhooks page. You can also add it <Ref id="save-webhook">through the API</Ref> or with your coding agent. The URL needs https and a domain name.
      </p>
      <p>
        Then press “Send a test” on that page, or <Ref id="test-webhook">send a test through the API</Ref>. Your server gets a signed message of type <code>test</code> without a player in it. The page shows whether it arrived and what your server returned.
      </p>
      <p>
        The secret is on the same page, behind “Show the secret”. You can also <Ref id="list-webhooks">read it through the API</Ref>. No MCP tool shows it to your agent.
      </p>

      <h2 id="delivery">Retries and new secrets</h2>
      <p>
        Return a status from 200 to 299 within 10 seconds. Anything else counts as a failure, including a redirect. ScoreRoost then tries again after 1, 5 and 30 minutes, and after 2, 6 and 24 hours.
      </p>
      <p>
        After a failure, a webhook gets one message a minute until one arrives, and the others wait. Your other webhooks aren't held up.
      </p>
      <p>
        If nothing gets through for 3 days, the webhook is turned off. You can see that on the same page and turn it back on there. Once your server is fixed, you can <Ref id="send-again">send a message again</Ref>.
      </p>
      <p>
        When you <Ref id="new-webhook-secret">create a new secret</Ref>, messages are signed with both the old and the new one for 24 hours. That gives you time to switch without losing a message.
      </p>

      <Ending
        cost={[
          "The messages don't count as events.",
          "Sending a test, or sending a message again, counts as one event.",
          `An app can have up to ${MOST_WEBHOOKS} webhooks.`,
        ]}
        cannot={[
          "The URL can't be on a local network, and it can't be an IP address or use a custom port.",
          "You can't filter by board or player. You get every message of the types you choose.",
          "Messages can arrive out of order.",
          <>
            You only get <code>period.closed</code> if there's at least one player on the list. Importing old scores doesn't send it.
          </>,
          <>
            You get <code>period.closed</code> once, but a score from before the end still counts if you send it up to 7 days late. If your server can be late, set{" "}
            <code>closes_after</code>, or read the board again before you give out prizes.
          </>,
        ]}
      />
    </>
  ),
};

/* ---- The test app ---- */

const testApp: Page = {
  path: "/docs/test-app",
  nav: "Test app and clock",
  title: "Test app with a clock you can move | ScoreRoost docs",
  description: "Test streaks, seasons and quests without waiting. A test app copies your live setup without the players, and you can move its clock forward.",
  body: (
    <>
      <h1>Test streaks and seasons without waiting</h1>
      <p>A test app is a copy of your live setup without any players, and you can move its clock forward. Use it to see how a streak breaks, a season ends or a quest resets, without touching your real leaderboards.</p>
      <p>Create one in your copy, in the app's settings, or ask your coding agent to do it. It has its own keys, so create a secret key in the test app too.</p>

      <h2 id="clock">Move the clock forward</h2>
      <Code what="Your test script, in JavaScript">{sample("test_app", 0)}</Code>
      <p>If a day or week ends in the time you skip, its boards close, streak warnings go out and your webhooks get called. In your copy, the test app has buttons for this too.</p>
      <p>
        To see weeks of play by made-up players, use the <a href="/docs/simulator">economy simulator</a>.
      </p>

      <h2 id="reset">Reset the test app</h2>
      <Code what="Your test script, in JavaScript">{sample("test_app", 1)}</Code>
      <p>A reset deletes every player in the test app and sets the clock back to the real time. Your boards, rewards, webhooks and keys are kept.</p>

      <Ending
        cost={[
          "A test app can use only a part of what your copy may use in a day. The owner of the copy sets how much. Moving the clock doesn't give you more.",
          "Moving or resetting the clock doesn't count as an event.",
          "Each live app can have one test app. It doesn't count toward your studio's number of apps.",
        ]}
        cannot={[
          <>
            The clock only moves forward, up to 400 days in total. If you try it on a live app, you get <Err of="not_a_test_app" />.
          </>,
          <>
            The setup is copied once. If you change the live app later, save the change in both, which the <a href="/docs/setup-file">GitHub workflow for a setup file</a> does for you.
          </>,
          "Webhooks aren't copied from the live app.",
          <>
            Unique visitors and the list in <code>studio_from</code> aren't copied either. To try them, set them in the test app. There, <code>studio_from</code> can only name other test apps.
          </>,
          "Webhook retries wait in real time, even if you move the clock.",
        ]}
      />
    </>
  ),
};

/* ---- Guests and new devices ---- */

export const EXAMPLE_GUEST_DAYS = 90; // What a new app has: worker/app-object/schema.ts.
const GUEST_DAYS = (jsonOf(s.setup).properties as Record<string, { minimum: number; maximum: number }>).guest_days!;

const guests: Page = {
  path: "/docs/guests",
  nav: "Guests and new devices",
  title: "Guest players and new devices | ScoreRoost docs",
  description: "Let people play before they sign up, then keep their scores when they do. Move players to a new device with a code or a passkey.",
  body: (
    <>
      <h1>Let people play before they sign up</h1>
      <p>Players can start as guests and keep their scores, streaks and points when they create an account in your game. This page also shows how to move a player to a new device, with a code or a passkey.</p>

      <h2 id="guests">Add a guest and merge them later</h2>
      <p>
        A guest is a player who doesn't have an account in your game yet. Create a random ID for them on your server, and send <code>"guest": true</code> with their first event. If your game has no server, <a href="/docs/no-server">it creates guests in a different way</a>.
      </p>
      <Code what="Your server, in JavaScript">{sample("guests", 0)}</Code>
      <p>
        When the guest signs in, <Ref id="merge-guest">merge them into their player</Ref>. Their board entries, streaks, points, achievements, quests, counters and league tiers move over, and so do their purchases, items, inbox, groups and invite links, their game saves, shared levels, messages to you, friends, followers and blocks, and their look if it's newer. On a ladder, the rating with more games stays. The player keeps their own public name, or gets the guest's if they have none. A no to player segments stays a no.
      </p>
      <Code what="Your server, in JavaScript">{sample("guests", 1)}</Code>
      <ul className="points">
        <li>Take both IDs from your server's own session, never from the request. Otherwise anyone who knows a guest's ID could take over everything that guest has.</li>
        <li>After a merge, use the player's ID for everything you send.</li>
        <li>
          If both have points, totals or counts, you get <Err of="both_have_totals" />. Send <code>add: true</code> to add them together, or <code>keep</code> with <code>"player"</code> or <code>"guest"</code> to keep one side.
        </li>
        <li>
          If both have a game save in the same slot, you get <Err of="both_have_saves" />. Ask the player which one to keep, then send <code>saves</code> with <code>"player"</code> or <code>"guest"</code>.
        </li>
        <li>
          On a board that keeps one score per player, the board's own rule decides which one counts. Streaks are joined, and in a league the player keeps the higher tier.
        </li>
        <li>
          To merge a player who isn't marked as a guest, you need <code>any: true</code>. Only use it when the person in this browser has just signed in to both accounts. A wrong ID removes a real player for good, and swapping the two IDs is an easy mistake.
        </li>
        <li>
          With <code>any: true</code>, passkeys move to the remaining player too. If the two have more than {LIMITS.passkeys} together, you get <Err of="too_many_passkeys" />.
        </li>
        <li>
          If the guest keeps the same ID when they create an account, you don't need a merge. Send <code>"guest": false</code> once.
        </li>
        <li>
          {guestInWords(EXAMPLE_GUEST_DAYS)} You can set <code>guest_days</code> from {GUEST_DAYS.minimum} to {GUEST_DAYS.maximum}.
        </li>
      </ul>

      <h2 id="signed-in">See who signed in</h2>
      <p>
        The Players page shows each player as signed in or not, and you can filter the list by it. ScoreRoost knows this for <a href="/docs/sign-in">its own sign-in</a>. If players sign in at your own server, send <code>signed_in_with</code>, or they show as not signed in.
      </p>
      <Json what="POST /v1/players/u_1001/merge">{{ guest: "guest_7f3c", signed_in_with: "play_games" }}</Json>
      <ul className="points">
        <li>For a player you don't merge, <Ref id="set-look">send it with this call</Ref>. It is one of <T>{s.way.options.map((one) => `\`${one}\``).join(", ")}</T>. <code>other</code> is a login of your own, and <code>null</code> takes it back.</li>
        <li>It only changes what your lists show. It signs nobody in.</li>
        <li>After a merge, a search by the guest's ID finds the player who signed in.</li>
        <li><T>{needLine("signed_in_with")}</T> In an app made for children, it isn't stored.</li>
      </ul>

      <h2 id="opened">Count players before their first score</h2>
      <p>
        Without this, a player shows up with their first event. Send <code>opened: true</code> when they open the game, and they are on the Players page and count as active that day.
      </p>
      <Json what="PUT /v1/players/guest_7f3c">{{ opened: true, guest: true, occurred_at: "2026-12-22T18:05:00Z", platform: "android", store: "google_play" }}</Json>
      <ul className="points">
        <li>Send <code>guest: true</code> with it while the player has no account in your game. Then you can merge them when they sign in.</li>
        <li>You can send it at every start. The second one of a day changes nothing, unless it names something new.</li>
        <li>It moves no streak, achievement or board.</li>
        <li>From then on, today is the player's last day. If you use <code>player.days_away</code>, send it after the first event of the day.</li>
        <li><T>{needLine("opened")}</T> In an app made for children, you get <Err of="not_for_children" />.</li>
      </ul>

      <h2 id="move">Move a player to a new device with a code</h2>
      <p>This works for a game without accounts. Create a code when the player asks for one on the old device, and show it to them.</p>
      <Code what="Your server, in JavaScript">{sample("guests", 2)}</Code>
      <p>The player types the code on the new device, and your server finds out which player they are.</p>
      <Code what="Your server, in JavaScript">{sample("guests", 3)}</Code>
      <ul className="points">
        <li>
          A <code>move</code> code is for switching devices right now. It has 8 characters and works for 10 minutes.
        </li>
        <li>
          A <code>recovery</code> code is for the player to write down. It has 26 characters and doesn't expire. Create a new one after it's been used.
        </li>
        <li>Anyone with a code can take over that player, so only show it to the player.</li>
      </ul>

      <h2 id="passkeys">Keep the scores with a passkey</h2>
      <p>
        With a passkey, a guest can keep their scores and sign in again on a new device, and you don't have to ask for an email or password. They confirm with their fingerprint, face or screen lock.
      </p>
      <p>
        The browser part runs on your own page and domain. Always take the player from your server's session. If the request could name a player, anyone could add their own passkey to somebody else's scores.
      </p>
      <p>
        First, your server <Ref id="passkey-options">asks for the passkey options</Ref>. Hard-code <code>site</code>, your page's origin, on your server.
      </p>
      <Code what="Your server, in JavaScript">{sample("profiles", 0)}</Code>
      <p>Then your page creates the passkey.</p>
      <Code what="Your web page">{sample("profiles", 1)}</Code>
      <p>
        Your server <Ref id="save-passkey">saves it</Ref>. The player is no longer a guest, and they keep everything.
      </p>
      <Code what="Your server, in JavaScript">{sample("profiles", 2)}</Code>

      <h3 id="sign-in">Sign in on a new device</h3>
      <p>
        Your server <Ref id="passkey-sign-in-options">asks for sign-in options</Ref>, without a player this time. Anyone can press this button, so limit how often each visitor can do it.
      </p>
      <Code what="Your server, in JavaScript">{sample("profiles", 3)}</Code>
      <p>Your page asks the player to pick their passkey.</p>
      <Code what="Your web page">{sample("profiles", 4)}</Code>
      <p>
        Your server <Ref id="use-passkey">checks the passkey</Ref> and finds out who the player is. Check the <code>Origin</code> header, and only accept this request from your own page. Otherwise another site could sign your player in to a stranger's
        account, and the merge would move their scores there.
      </p>
      <Code what="Your server, in JavaScript">{sample("profiles", 5)}</Code>
      <p>If somebody already played as a guest on the new device, merge that guest into the player. If the merge fails, keep the guest's ID so that you can try again.</p>
      <Code what="Your server, in JavaScript">{sample("profiles", 6)}</Code>

      <h3 id="lost">Remove the passkey of a lost device</h3>
      <p>
        Let players who are signed in <Ref id="remove-passkey">remove the passkey</Ref> of a device that they lost.
      </p>
      <Code what="Your server, in JavaScript">{sample("profiles", 7)}</Code>
      <ul className="points">
        <li>
          A player who loses every device with the passkey needs a <code>recovery</code> code to get back in. Offer them one when you save the passkey.
        </li>
        <li>
          The browser shows <code>user.name</code> in its list of passkeys. Your page can set it to a nickname, and ScoreRoost never sees it.
        </li>
        <li>
          <code>parseCreationOptionsFromJSON</code>, <code>parseRequestOptionsFromJSON</code> and <code>toJSON</code> have worked in current browsers since March 2025. Only show the passkey buttons if{" "}
          <code>window.PublicKeyCredential?.parseCreationOptionsFromJSON</code> exists, and let everyone else keep playing as a guest.
        </li>
        <li>A player can have up to {LIMITS.passkeys} passkeys. The options work once and expire after 10 minutes.</li>
      </ul>

      <Ending
        cost={[
          "Marking a player as a guest is part of the event, so it takes no extra call.",
          "A merge is one call and counts as one event.",
          `Creating and using codes doesn't count toward the limit. An app can try ${LIMITS.moveTriesAMinute} codes a minute.`,
          `Passkey calls don't count as events. An app can check ${count(LIMITS.publicReadsAMinute)} sign-ins a minute, and ask for sign-in options just as often.`,
        ]}
        cannot={[
          "ScoreRoost doesn't keep players signed in. Your game handles its own sessions.",
          "Passkeys only work on web pages. ScoreRoost doesn't accept passkeys from a native phone app yet.",
          "If you restore a backup, passkeys that you removed after that backup work again.",
          "You can't undo a merge.",
          `Your copy keeps a code made from both IDs for ${DELETED_DAYS} days. If you restore a backup from before a merge in that time, the merge runs again. If the app lost all its data, send the merge again.`,
          "Someone can start over as a new guest as often as they like. If new players get free points, only merge a guest into a player who's new to your game, or those points add up with every merge.",
          "An app export doesn't include codes. After you restore one, create new codes.",
        ]}
      />
    </>
  ),
};

/* ---- Anti-cheat: `fair_play` in the guide ---- */

const fair: Page = {
  path: "/docs/fair-play",
  nav: "Anti-cheat",
  title: "Stop fake scores on a leaderboard | ScoreRoost docs",
  description: "Reject impossible scores, rounds that end too fast and scores that climb too quickly. Hide a cheater from everyone but themselves.",
  body: (
    <>
      <h1>Stop fake scores on your leaderboard</h1>
      <p>
        Reject impossible scores, rounds that end too fast and scores that climb too quickly. These anti-cheat settings are off until you turn them on, and you choose them for each leaderboard.
      </p>
      <p>
        They can't spot a fake score that looks plausible. If you have a server, check each result there before you send it. If <a href="/docs/no-server">your game sends its own scores</a>, its leaderboards need these limits, and there are <a href="#game">two more checks</a> for them.
      </p>

      <h2 id="limits-of-a-board">Set limits on a leaderboard</h2>
      <Json what="In the body of POST /v1/setup">{JSON.parse(block("fair_play", "json"))}</Json>
      <ul className="points">
        <li>
          <a href="/docs/boards#least">
            <code>least</code>
          </a>{" "}
          and <code>most</code> are the lowest and highest score you accept. Anything outside them gets <Err of="out_of_range" />.
        </li>
        <li>
          <a href="/docs/boards#run_code">
            <code>run_code</code>
          </a>{" "}
          requires a code that was created when the round started, so ScoreRoost knows how long the round took.
        </li>
        <li>
          <code>least_seconds</code> rejects a round that was too short, and <code>most_each_second</code> rejects a score that climbed too fast. Both need <code>run_code</code>, and the score gets <Err of="too_fast" />.
        </li>
      </ul>

      <h2 id="runs">Time each round with a run code</h2>
      <p>Ask for a run code when the player starts a round, and keep it on your server.</p>
      <Code what="Your server, in JavaScript">{sample("fair_play", 0)}</Code>
      <p>When the round ends, send the code with the score.</p>
      <Code what="Your server, in JavaScript">{sample("fair_play", 1)}</Code>

      <h2 id="game">Check scores that the game sends itself</h2>
      <p>
        When your game has <a href="/docs/no-server">no server of its own</a>, you can turn on two more checks for a leaderboard. They work alone or together.
      </p>
      <ul className="points">
        <li>
          With <a href="/docs/no-server#signed">signed scores</a>, the game signs each score with a key that's built into it. That stops edited requests. Someone who takes the game apart can still find the key.
        </li>
        <li>
          With <a href="/docs/no-server#proofs">a check by your server</a>, a score waits until your server has looked at a recording of the round and said yes. The check is as good as the one you write.
        </li>
      </ul>

      <h2 id="unusual">Mark unusual scores for review</h2>
      <p>A fake score can stay inside your limits and still be far better than everyone else's. Turn on <code>unusual</code> for a leaderboard, and ScoreRoost marks a score like that so you can look at it.</p>
      <Json what="In the body of POST /v1/setup">{{ boards: [{ key: "arcade", unusual: UNUSUAL.usual, title: "Arcade", mode: "best" }] }}</Json>
      <p>
        The number, from {UNUSUAL.least} to {UNUSUAL.most}, says how many times further out than usual a score has to be. A lower number marks more scores. Your server also gets <code>"unusual": true</code> in the response to the event. The response to a game never has it.
      </p>
      <p>
        In your copy, the leaderboard's page lists the marked scores. An owner or an admin can say a score is fine, remove it or hide the player. Your server can <Ref id="list-unusual">read the same list</Ref>.
      </p>
      <p>A mark isn't proof, because a great player can get one too. The score still counts unless you remove it. Say in your privacy notice that you look for unusual scores.</p>

      <h2 id="hide">Hide a player who cheats</h2>
      <p>
        <Ref id="hide-player">Hide a player</Ref> from public leaderboards, the embed and new score cards. You can also hide them from everyone but themselves, so they still see their own scores. You can undo it at any time. If you <a href="/docs/steam#gone">send their scores to Steam</a>, they can notice it there, because your copy asks Steam to remove them.
      </p>
      <Code what="Your server, in JavaScript">{sample("fair_play", 2)}</Code>

      <h2 id="hide-myself">Let players hide themselves</h2>
      <p>
        Some players don't want to be on a public leaderboard. Give them a switch for it: <Ref id="guest-hidden">the game sends their choice</Ref>, and public boards, the embed and leagues leave them out. They still see their own place and can win prizes. With a game server, send the call above with <code>"by_player": true</code>.
      </p>
      <p>Their choice and yours are kept apart. You can't undo theirs, and they can't undo yours.</p>
      <Code what="Your game, in JavaScript">{sample("fair_play", 3)}</Code>

      <Ending
        cost={["A run code takes one extra call for each round.", "Run codes and hiding a player don't count as events.", "A run code works once, for one player and one board, and expires after 24 hours."]}
        cannot={[
          "A modified game can still send a fake score that stays inside your limits.",
          "ScoreRoost never hides or bans a player on its own. That's your decision.",
          "Unusual scores can only be marked once a leaderboard has enough scores to compare with. If many players cheat, their scores start to look normal and don't get a mark.",
          forAdults("unusual_scores"),
          `A score card that was made before you hid a player still works, for up to ${CARD_DAYS} days after it was made. So does the card of a player who went inactive.`,
          "If you delete a hidden player and they come back, they're visible again, because hiding is deleted with the rest of their data.",
          "Imported scores aren't checked against these limits, and a new limit doesn't remove old entries.",
        ]}
      />
    </>
  ),
};

export const features = { streaks, points, goals, looks, profile, embed, webhooks, testApp, guests, fair };
