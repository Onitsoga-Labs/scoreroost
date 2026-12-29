import { COPY, FULL, OF_GAMES, ON_BILL, PRODUCTS, type Plan, type Product, dayOf, dollars, usualOf } from "../worker/guard-words";
import { TIMES } from "../worker/end-dates";
import { MESSAGE_LIMITS } from "../worker/messages";
import { CRASHES, CREATIONS, GROUPS, MODULE, MODULE_ROOMS, ROOMS, ROWS, RULES, SAVES_ROOM } from "../worker/numbers";
import * as s from "../worker/schemas";
import { count, inside } from "./features";
import type { Page } from "./layout";

const SHOWN: Product[] = ["worker_requests", "requests", "busy", "rows_read", "rows_written", "stored", "d1_read", "d1_written", "d1_stored", "r2_a", "r2_b", "r2_stored", "neurons", "mails"];
const PER = { day: "a day", month: "a month", stored: "in all" };
const amount = (product: Product, plan: Plan) => {
  const of = PRODUCTS[product];
  return `${of.per[plan] === "stored" ? `${of[plan] / 1e9} GB` : count(of[plan])} ${PER[of.per[plan]]}`;
};
const price = (product: Product) => {
  const { price, unit } = PRODUCTS[product];
  return `$${price < 0.1 ? price : price.toFixed(2)} for ${unit === 1e9 ? "each GB and month" : count(unit)}`;
};

/** The one limit that starts above what Cloudflare includes. Each of these calls is a request of the Worker too. */
const CALLS = usualOf("requests", "paid");
const more = (product: Product) => `$${dollars(product, "paid", CALLS).toFixed(2)}`;

const BATCH = inside(s.eventBatch, "events").maxItems;
/** The first day of a month of 30 days with nothing used. `today` over `base` is how far a busy day of a monthly limit can go. */
const share = (product: Product, plan: Plan) => dayOf(usualOf(product, plan), PRODUCTS[product].per[plan], usualOf(product, plan), { days: 30, after: 29 });
const busiest = share("rows_written", "paid").today / share("rows_written", "paid").base;

/** What a copy with its first limits and one studio takes on an even day, which on the paid plan is a 30th of the month. The shares are those of worker/guard.ts and worker/app-object/made.ts. */
export function allows(plan: Plan) {
  const server = (product: Product) => (share(product, plan).base * FULL) / 100;
  const games = (product: Product) => (share(product, plan).base * COPY.strangers) / 100;
  /** Events from your server that write `rows` each, one in each call. */
  const events = (rows: number) => Math.floor(Math.min(server("rows_written") / (rows + ROWS.later), server("requests")));
  return {
    best: events(ROWS.best),
    three: events(ROWS.three),
    // Each new guest is at least one call.
    guests: Math.floor(Math.min((games("rows_written") * OF_GAMES.players) / 100 / OF_GAMES.rows, games("requests"))),
    // A round is two calls: the run code and the score.
    rounds: Math.floor(Math.min((games("rows_written") * OF_GAMES.scores) / 100 / (ROWS.run + ROWS.best), games("requests") / 2)),
    calls: Math.floor(games("requests")),
  };
}

const WRITES: [string, number][] = [
  ["A score that doesn't beat the player's best", ROWS.kept],
  ["A new best on one board", ROWS.best],
  ["A player's first score", ROWS.first],
  ["A new best on an all-time, a daily and a weekly board, with an action for a streak, points and an achievement", ROWS.three],
  ["A new guest in a game without a server", OF_GAMES.rows],
  ["A run code for such a game", ROWS.run],
];
const DAYS: [string, keyof ReturnType<typeof allows>][] = [
  ["Scores from your server that are a new best", "best"],
  ["Events with three boards and an action", "three"],
  ["New guests in games without a server", "guests"],
  ["Rounds in such games with a new best, each a run code and a score", "rounds"],
  ["Calls from games and visitors to your apps' databases", "calls"],
];

/** What Cloudflare can bill the person who runs a copy, and what stops it. The numbers are those of the limits: worker/guard-words.ts. */
export const cost: Page = {
  path: "/docs/cost",
  nav: "What it can cost",
  title: "What a copy can cost on Cloudflare | ScoreRoost docs",
  description: "What Cloudflare can bill you for a copy of ScoreRoost, what your spending limits stop, and how to set Cloudflare's own spending limit.",
  body: (
    <>
      <h1>What it can cost</h1>
      <p>Your copy runs in your Cloudflare account, and Cloudflare bills you for what it uses. Your copy counts that use and stops at limits that you can change. This page says what those limits stop and what they can't.</p>

      <h2 id="limits">The limits of your copy</h2>
      <p>A new copy starts with the amounts that Cloudflare gives for free or includes in the paid Workers plan, except for one limit on the paid plan. Tell your copy on its admin page which plan you have. There you can also raise a limit, lower it or turn it off.</p>
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Free plan</th>
            <th>Paid plan</th>
            <th>After that</th>
          </tr>
        </thead>
        <tbody>
          {SHOWN.map((product) => (
            <tr key={product}>
              <td>{ON_BILL[product]}</td>
              <td>{product === "mails" ? "only to addresses that you verified" : amount(product, "free")}</td>
              <td>{amount(product, "paid")}</td>
              <td>{price(product)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        We read these amounts and prices on 24 December 2026. <a href="https://developers.cloudflare.com/workers/platform/pricing/">Cloudflare's price list</a> has the current ones. The paid plan itself and the CPU time of Workers cost extra, and your copy doesn't count CPU time.
      </p>
      <p>
        <b>On the paid plan, one limit starts higher.</b> Your copy allows {count(CALLS)} requests a month to your apps' databases, because the included {count(PRODUCTS.requests.paid)} would stop a busy game early. If your games use all of them, Cloudflare bills {more("requests")} for those requests. Each one is also at least one Worker request, which can add {more("worker_requests")} or more, because a public read can count as two. To stay within what the plan includes, set that limit to {count(PRODUCTS.requests.paid)}.
      </p>
      <p>
        <b>Some boards write more than others.</b> A score on a board for <a href="/docs/boards#last-24-hours">the last 24 hours or 7 days</a> writes rows twice: when it arrives and when it drops off the list. Dropping off can cost as much as arriving, or more if players keep sending scores that aren't their best.
      </p>
      <p>
        <b>Other apps in your account share the free amounts.</b> Your copy only counts its own use. If something else runs in the account, give your copy a smaller limit. <a href="/docs/limits#day">Spending limits</a> explains how a limit works for a studio or one app.
      </p>

      <h2 id="rows">What a score writes</h2>
      <p>Rows written are what a busy game uses up first. Here's what one call writes, on boards that keep each player's best score.</p>
      <table>
        <thead>
          <tr>
            <th>What happens</th>
            <th>Rows written</th>
          </tr>
        </thead>
        <tbody>
          {WRITES.map(([what, rows]) => (
            <tr key={what}>
              <td>{what}</td>
              <td>{rows}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        About a week later your copy deletes the event's key, which writes {ROWS.later} more row. Your own boards and rewards change these numbers. After 100 scores in a month, your copy uses your game's average to say how many scores a limit allows.
      </p>
      <p>
        <b>A very large board shouldn't use a Unix time as its score,</b> or as its tie-break. Send the seconds since the period started instead. Unix times all begin with the same digits, so one rank can read half of the board, and those rows count toward your limit for rows read.
      </p>
      <p>
        <b>Rankings inside a <a href="/docs/social#groups">group</a> read two rows for each player in it, or three when it has <code>forget_days</code>.</b> For one app they can use up to {GROUPS.reads.most}% of the rows your copy may read in a day, so raise that limit if your groups are large and busy.
      </p>

      <h3 id="matches">What a match on your rules uses</h3>
      <p>
        When <a href="/docs/match-rules">your server judges the moves</a>, your copy sends it one request for each move, one at the start and one when a turn runs out. If one fails, a second request checks that your server is there, and the question is sent again. The time your copy waits for the response counts as running time, so a server that takes a second for each move adds a second each time. It waits up to {RULES.seconds.usual} seconds, or {RULES.seconds.days} in a match over days.
      </p>
      <p>
        With <a href="/docs/match-rules#module">a module inside your copy</a>, nothing goes to a server of yours, and Cloudflare bills the module to you. It needs the Workers Paid plan. On 28 December 2026, <a href="https://developers.cloudflare.com/dynamic-workers/pricing/">Cloudflare's price page for Dynamic Workers</a> said:
      </p>
      <ul className="points">
        <li>Each version of a module counts once for each day it runs. 1,000 of these a month are included, then each costs $0.002.</li>
        <li>Each question to a module is a request, at $0.30 for each million past what your plan includes.</li>
        <li>The CPU time to load and run it costs $0.02 for each million milliseconds past what your plan includes.</li>
      </ul>
      <p>
        No limit of your copy counts any of this. Each running match also stores its own copy of the module, up to {MODULE.bytes.code / 1_048_576} MB, until it ends. A spending limit stops new matches, and never ends or pauses a match that a module judges, not even one over days. A player who loses the connection can still come back, as long as their player token is valid.
      </p>

      <h3 id="module-rooms">What a module room uses</h3>
      <p>
        A <a href="/docs/module-rooms">module room</a> asks your module once for each message, join, leave and timer. The time the module takes counts as running time, and a state that didn't change is written again only now and then, with the count of the messages. A <code>ping</code> doesn't wake the room. Each try to hand a result to your server is one request from your copy.
      </p>
      <p>
        One room has at most {count(MODULE_ROOMS.events)} events and lives for {MODULE_ROOMS.days} days. Module rooms have a share of the day of their own, {MODULE_ROOMS.share}% of its rows and of its requests, counted apart from live rooms. When it's used up, or the whole app has used most of its rows, no new room opens until midnight UTC, and a room that runs goes on. What Cloudflare charges for running your module isn't counted by any limit of your copy.
      </p>

      <h2 id="a-day">What a day allows</h2>
      <p>This is what a new copy with one studio takes. Each line is for a day with only that kind of traffic, and the lines for your server count the extra row from a week later.</p>
      <table>
        <thead>
          <tr>
            <th>In one day</th>
            <th>Free plan</th>
            <th>Paid plan</th>
          </tr>
        </thead>
        <tbody>
          {DAYS.map(([what, key]) => (
            <tr key={key}>
              <td>{what}</td>
              <td>{count(allows("free")[key])}</td>
              <td>{count(allows("paid")[key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        You can raise every limit. On the paid plan, what goes past the included amount costs what the first table says. Scores from your server reach the limit for rows first. Batches don't change how many rows a score writes. On the Free plan the amounts are Cloudflare's own, so you need the paid plan to get more.
      </p>
      <ul className="points">
        <li>
          <b>The paid plan counts by the month.</b> Its column is a 30th of the month. Your server can use up to {busiest} times as much on a busy day, if the month has enough left. Games and visitors can't.
        </li>
        <li>
          <b>Games without a server open through the day.</b> A quarter of the new guests and rounds is open at midnight UTC, and the rest opens hour by hour.
        </li>
        <li>
          <b>The last line is shared.</b> New guests, rounds and reads from games all use it, so a game reaches one of these amounts sooner when it has all three.
        </li>
      </ul>

      <h2 id="apps">One app or several</h2>
      <p>
        Each app has its own database, and it takes one call at a time. At a heavy peak a call can get <code>busy</code>, with status 503, and you send it again. <a href="/docs/results#peak">Batches</a> are the first thing to try, because {BATCH} events then arrive in one call.
      </p>
      <p>
        If that isn't enough, give a busy mode an app of its own. A new season doesn't need one, because a board with the period <code>season</code> starts a new list by itself. Before you split, know what you give up:
      </p>
      <ul className="points">
        <li>No board ranks players across two apps.</li>
        <li>Streaks, points, achievements, friends, saves and names belong to one app. A new app starts them all from zero.</li>
        <li>Your server has a key for each app, and sends each score to the right one.</li>
        <li>You don't get more per day, because all apps of a copy share its limits.</li>
      </ul>
      <p>
        An app's database also has a largest size at Cloudflare: 10 GB on the paid plan and 1 GB on the Free plan, as of 24 December 2026. These can take the most room:
      </p>
      <ul className="points">
        <li>
          <b>The history of points and items,</b> in a game with many players and many earning actions. Each line stays up to {TIMES.ledger_days.most} days. Set <code>ledger_days</code> lower then.
        </li>
        <li>
          <b>Messages to players.</b> Each player has a copy of their own, up to {MESSAGE_LIMITS.inbox} each, for <code>inbox_days</code>. News takes little room, because everyone reads the same one.
        </li>
        <li>
          <b>What players build.</b> All levels together get {CREATIONS.room_mb.usual} MB, and you can set {CREATIONS.room_mb.least} to {CREATIONS.room_mb.most} MB with <code>room_mb</code>. What players liked, played and reported comes on top, up to {count(CREATIONS.all_marks)} marks, and so do up to {count(CREATIONS.entries)} scores on levels.
        </li>
        <li>
          <b>Game saves.</b> They get {SAVES_ROOM.usual} MB, and their <code>room_mb</code> takes the same numbers.
        </li>
      </ul>
      <p>
        Crash reports stay small: an app keeps up to {CRASHES.groups} different crashes, with up to {CRASHES.samples} full reports of each. A <a href="/docs/rooms">live match</a> has a small database of its own. Its moves are deleted {ROOMS.record.hours} hours after the end, or after up to {ROOMS.record.days} days if your server decides the result.
      </p>

      <h2 id="stops">What stops at a limit</h2>
      <p>Every limit but the one for Worker requests stops a little early. Calls from games and visitors stop before those from your own server, and its reads can stop before its scores.</p>
      <ul className="points">
        <li>
          <b>Stored files in R2:</b> new pictures are refused first. If the storage still fills up, the games with the largest backups lose their oldest ones. The newest 7 of each game stay, and you can choose another number or turn this off. If that isn't enough, the largest games get no new backup and you get an email.
        </li>
        <li>
          <b>Reads from R2:</b> games and pages show the default pictures.
        </li>
        <li>
          <b>Writes to R2:</b> new pictures are refused. Backups go on, because a night without a backup is worse than a few more writes.
        </li>
        <li>
          <b>The main database (D1):</b> without writes or room, your team and its agents can't change settings. Scores still count. Without reads, only the export of a whole studio is refused.
        </li>
        <li>
          <b>Workers AI:</b> only the <a href="/docs/checks">AI checks</a> use it, and only the ones you turned on. New names then wait until there's room again, or until midnight UTC. If you turned on <a href="/docs/names#unseen"><code>unseen</code></a>, names from your server appear and are checked later. Messages arrive without a mark, uploads go through unchecked, and <code>POST /v1/check</code> is refused.
        </li>
        <li>
          <b>Emails:</b> codes for people who never signed in, and the email that says you added someone, stop first. After that, people who signed in before can still get one code an hour, and emails to you keep going out. Neither counts toward the limit. If your games send <a href="/docs/player-accounts#email">sign-in codes to players</a>, those can use up to half of the month's emails and never the rest. Strangers can use up the part for new players.
        </li>
        <li>
          <b>Requests, rows read and running time of the apps' databases:</b> reads stop first, so boards, ranks and progress can't be loaded while scores from your server still count. After that, scores are refused too. Without running time, webhooks also wait until midnight UTC. You can change where reads stop, or let them go on for as long as scores.
        </li>
      </ul>

      <h2 id="mails">Emails about limits</h2>
      <p>Once you have <a href="/docs/your-own-copy#email">set up email</a>, your copy emails you when a limit is close and when one is reached. The email says what stopped, until when, and what still works. Without email, look at the owner's page, <code>/ops</code>, from time to time.</p>
      <ul className="points">
        <li>Limits that are reached at the same moment come in one email. You get up to 10 emails about limits a day, and what is left out goes into the next one.</li>
        <li>The owner of a studio gets up to 3 a day: about the limits of their studio and its apps, and when the whole copy is full. They see the limit you set for their studio, but never the numbers of the whole copy.</li>
        <li>These emails go to your sign-in address, or to another address after you typed the code from its test email. You can choose limits that send you none.</li>
        <li>They don't count toward the limit for emails. If Cloudflare's own limit is reached first, your copy may not be able to send one.</li>
      </ul>

      <h2 id="not">What your copy can't stop</h2>
      <ul className="points">
        <li>
          <b>A refused request still costs a request.</b> Your copy has to run to say no, so a flood of requests adds to the bill even when all of them are refused. That is why the limit for Worker requests only sends a warning. On the Free plan, a game that keeps asking for a refused board can use up all {count(PRODUCTS.worker_requests.free)} Worker requests of the day, and then no score gets through either. Let it wait as long as <code>Retry-After</code> says.
        </li>
        <li>
          <b>Reads of the main database go on.</b> Your copy looks up the key of each call there, and a wrong key costs a read too. At the limit for these reads it refuses only the export of a whole studio.
        </li>
        <li>
          <b>Calls that take something away go on.</b> Deleting or hiding a player works at every limit, and each such call costs one. If a secret key leaks, stop it on the page of the app.
        </li>
        <li>
          <b>Your own server has its own bill.</b> <a href="/docs/webhooks">Webhooks</a> and the questions of <a href="/docs/match-rules">matches that your server judges</a> are requests to it. No limit of your copy counts what they cost there, so set one with your host.
        </li>
        <li>
          <b>A module of yours has its own lines on the bill.</b> No limit of your copy counts what <a href="/docs/cost#matches">a module that judges matches</a> costs, and a match it judges plays on at a limit.
        </li>
        <li>
          <b>Workers Logs has no limit.</b> Your copy writes its errors and a few other lines into Cloudflare's log. On the paid plan, Cloudflare can bill you for what goes past the amount that it includes.
        </li>
        <li>
          <b>A restore writes a whole backup again.</b> Only the person who runs the copy can start one. Its rows can cost money, and they don't count toward a limit.
        </li>
        <li>
          <b>Some of the use is an estimate.</b> Your copy measures some of its requests and multiplies. The amounts on your Cloudflare bill are the ones that count.
        </li>
        <li>
          <b>The daily jobs go on.</b> Backups and deletions that a player asked for don't stop when a limit for calls is reached.
        </li>
      </ul>

      <h2 id="cloudflare">Cloudflare's own spending limit</h2>
      <p>
        On the paid plan, Cloudflare can stop your copy at an amount that you set. In the Cloudflare dashboard, open Billing, then Spend Management. There is one limit for Workers and one for Durable Objects, the name on your bill for the databases of your apps. Set both.
      </p>
      <ul className="points">
        <li>
          <b>It stops every Worker in the account,</b> and not only your copy. Visitors get error 1103 until the next billing period, or until you raise the limit or turn it off.
        </li>
        <li>
          <b>A flood can trigger it.</b> Somebody who sends enough requests can take everything in the account offline that way.
        </li>
        <li>
          <b>It isn't an exact maximum.</b> Cloudflare needs time to count and to stop, so the bill can end up higher.
        </li>
        <li>
          <b>It doesn't cover D1, R2 or email.</b> The limits of your copy do, except for reads of the main database.
        </li>
      </ul>
      <p>
        If your copy is alone in the account, about $5 for each of the two is a good start. If other products run there too, use Cloudflare's email alerts without the limit. <a href="https://developers.cloudflare.com/billing/manage/spend-management/">Cloudflare's guide</a> shows both.
      </p>

      <h2 id="free">On the Free plan</h2>
      <p>
        Cloudflare refuses what goes past a daily amount and doesn't bill you for it. Everything in the account that uses that product then stops until midnight UTC. R2 is different: Cloudflare bills what goes past its free amount on both plans.
      </p>
      <p>Except for Worker requests, reads of the main database and the log, your copy stops before that point, so that you can still delete a player. On the Free plan it can only email addresses that you verified in Cloudflare. We haven't tested yet whether all of it fits into the CPU time that the Free plan gives each request.</p>
    </>
  ),
};
