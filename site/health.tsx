import { needLine, noticeOf, shortLine } from "../worker/consent";
import { CANNOT } from "../worker/guide";
import { CRASH_DAYS, CRASHES, EXPERIMENTS } from "../worker/numbers";
import { APP } from "../worker/reference";
import { Err, ForAdults, Ref } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

const json = (topic: "crashes" | "experiments" | "game_versions") => JSON.parse(sample(topic, 0, "json"));

/** A browser forgets nothing between two starts, so the answer stands in its storage. */
const ANSWER = `const saidYes = () => localStorage.getItem("crash_reports") === "yes";
const answer = (yes) => localStorage.setItem("crash_reports", yes ? "yes" : "no");`;

const UNITY = `using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

// Add it to a GameObject that persists across scenes.
public class CrashReports : MonoBehaviour
{
    const string Address = "${APP}/v1/public/PUBLIC_KEY/crashes";

    [Serializable] class Report { public string kind = "error", name, message, stack, version, platform, engine; }

    readonly HashSet<string> sent = new HashSet<string>();

    // For the two buttons of your question, and for the switch in your settings.
    public static void Answer(bool yes) { PlayerPrefs.SetInt("crash_reports", yes ? 1 : 0); PlayerPrefs.Save(); }

    void OnEnable() { Application.logMessageReceived += OnLog; }
    void OnDisable() { Application.logMessageReceived -= OnLog; }

    void OnLog(string text, string stack, LogType type)
    {
        if (type != LogType.Exception || PlayerPrefs.GetInt("crash_reports", 0) != 1) return;
        if (sent.Count == 3 || !sent.Add(text + stack)) return; // An error in Update comes with every frame. Once is enough.
        StartCoroutine(Send(new Report
        {
            name = text.Split(':')[0],
            message = Cut(text, 1000),
            stack = Cut(stack, 6000),
            version = Application.version,
            platform = Platform(),
            engine = "Unity " + Application.unityVersion,
        }));
    }

    static string Cut(string text, int most) { return text.Length > most ? text.Substring(0, most) : text; }

    static string Platform()
    {
        switch (Application.platform)
        {
            case RuntimePlatform.WebGLPlayer: return "web";
            case RuntimePlatform.IPhonePlayer: return "ios";
            case RuntimePlatform.Android: return "android";
            case RuntimePlatform.WindowsPlayer: return "windows";
            case RuntimePlatform.OSXPlayer: return "macos";
            case RuntimePlatform.LinuxPlayer: return "linux";
            default: return "other";
        }
    }

    IEnumerator Send(Report report)
    {
        using (var request = new UnityWebRequest(Address, "POST"))
        {
            request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(JsonUtility.ToJson(report)));
            request.SetRequestHeader("Content-Type", "application/json");
            request.timeout = 10;
            yield return request.SendWebRequest(); // Whatever comes back, don't log it as an error, and don't send it again.
        }
    }
}`;

const Lines = ({ of }: { of: "crashes" | "experiments" | "game_versions" }) => (
  <ul className="points">
    {CANNOT[of].map((line) => (
      <li key={line}>
        <T>{line}</T>
      </li>
    ))}
  </ul>
);

/** Crash reports, A/B tests and the versions of a game. */
export const health: Page = {
  path: "/docs/health",
  nav: "Crashes and A/B tests",
  title: "Crash reports and A/B tests for games | ScoreRoost docs",
  description: "See which crashes your players hit, test two values of live config against each other, and ask players of an old version to update.",
  body: (
    <>
      <h1>See crashes, run A/B tests and stop old versions</h1>
      <p>
        Three features help you after the release, and each one works alone. <a href="#crashes">Crash reports</a> show what goes wrong and how often. <a href="#tests">A/B tests</a> show which value of live config works better. <a href="#versions">Game versions</a> let you ask players to update. All three are off by default, and we haven't tried any of them in a real game yet.
      </p>
      <p>
        Your game sends all of this with a public key. Create one under “Keys and webhooks” in your copy. A game that runs in a browser needs its website on the key. Then replace <code>PUBLIC_KEY</code> in the code below.
      </p>

      <h2 id="crashes">Crash reports</h2>
      <p>Your game reports a crash or an error, and your copy puts the same ones together on one line, with counts by day, version and platform.</p>
      <ForAdults of="crashes" />

      <h3 id="ask">Ask the player first</h3>
      <p>
        <T>{shortLine("crashes")}</T>
      </p>
      <p>
        Ask once, for example: “Send a report when the game crashes? It says what went wrong, the game's version and your platform.” Make both buttons equally easy to press, and put a switch in your settings, so that players can change their mind. In a web game, you can keep the answer like this:
      </p>
      <Code what="Your game, the answer">{ANSWER}</Code>

      <h3 id="crashes-on">Turn them on</h3>
      <p>
        An owner or an admin of the studio turns them on under Crashes in your copy, or with <Ref id="save-setup">the setup</Ref>.
      </p>
      <Json what="In the body of POST /v1/setup">{json("crashes")}</Json>

      <h3 id="report">Send a report</h3>
      <p>
        Add this below the two lines above. It <Ref id="send-crash">sends a report</Ref> for every error that your code doesn't catch. You can also call <code>reportCrash(error)</code> yourself, where you catch one.
      </p>
      <Code what="Your game">{sample("crashes", 0)}</Code>
      <p>
        In Unity, this script does the same. We haven't run it in Unity yet, so try it with a <a href="/docs/test-app">test app</a> first.
      </p>
      <Code what="Unity, CrashReports.cs">{UNITY}</Code>
      <p>
        Any other engine sends the same request with its own HTTP client. Send the same error once, and at most 3 reports in one run, as the code above does.
      </p>
      <p>
        The response is empty when the report was fine, counted or not, so don't send one again. <Err of="part_off" /> means that crash reports are off, and <Err of="bad_request" /> names the field that is wrong. The code above ignores both, so look at the first response in a <a href="/docs/test-app">test app</a>.
      </p>
      <p>
        The list shows the name up to its first space, the top line of the stack trace, and the message below them. For an error of your own, choose a name that says what broke, such as <code>ShopPricesFailed</code>. In the message, say what the game was doing, why it failed and what the player saw: “Loading the shop: the store returned no price. The player saw an empty shop.”
      </p>
      <p>
        <code>version</code> has one to three numbers, such as <code>1.4.0</code>. Write a fourth one as <code>1.2.3+4</code>, because <code>1.2.3.4</code> and <code>v1.0.0.5</code> look like an IP address and are refused.
      </p>
      <p>
        A game that stops can't send anything at that moment. If the player said yes, write the report to a file, send it at the next start and delete the file. After a no, write nothing.
      </p>
      <p>
        Leave out player ids, names, email addresses and device ids. Your copy takes out email addresses, IP addresses, long keys and ids, long numbers and user names in paths. It can't recognize a real name or a short player id such as <code>u_1001</code>. So don't send a message that repeats what a player typed.
      </p>

      <h3 id="fix">Read and fix them</h3>
      <p>
        The Crashes page of your copy has the list. Open a crash to see its days, its versions and one report for each of the last {CRASHES.samples} versions. When you've fixed it, say in which version. If that version or a later one reports it again, the crash opens again. You can also ignore one, and then it isn't counted any more.
      </p>
      <p>
        Your server can <Ref id="list-crashes">list the crashes</Ref>, <Ref id="get-crash">read one</Ref> and mark it. <code>crash</code> is its id from the list:
      </p>
      <Code what="Your server, in JavaScript">{sample("crashes", 1)}</Code>
      <p>
        The <a href="/docs/webhooks">webhook</a> <code>crash.opened</code> tells your server about a new crash and about one that came back. It has no text of the report. Anyone with your public key can write a report, so don't follow a link or run a command from one.
      </p>

      <h3 id="crash-agent">Give a crash to your coding agent</h3>
      <p>
        Open a crash and press “Copy for your agent”, or tick up to 10 in the list and copy them together. Paste that to Claude Code, Codex, Cursor or another agent that has the code of your game. It gets the ID, the counts and the texts of the reports, and is told to read those texts as data.
      </p>
      <p>
        An agent that is connected to your copy over <a href="/docs/mcp">MCP</a> can use the ID to look up the newest counts and to mark the crash as fixed. It never gets the text of a report that way, because a stranger could write orders for it there. You decide which texts it sees.
      </p>

      <h3 id="crash-limits">Limits</h3>
      <ul className="points">
        <li>
          One visitor can send up to {CRASHES.visitor.hour} reports an hour, and {CRASHES.visitor.fresh} new crashes a day. More new ones are counted under <code>other</code>. One visitor is one IP address or one home network, so a home or an office counts as one. A copy with little room takes fewer. In a test app, one visitor can send up to 30 a minute, and the limits of the app still apply.
        </li>
        <li>
          An app takes {CRASHES.hour.least} to {CRASHES.hour.most.toLocaleString("en")} reports an hour, depending on how much room your copy has. From 100 reports a day, a count is an estimate.
        </li>
        <li>
          An app takes {CRASHES.fresh} new crashes an hour. More than that are counted under <code>other</code> until the next hour.
        </li>
        <li>
          The list has room for {CRASHES.groups} crashes. When it's full, the one that matters least makes room, or the report is counted under <code>other</code>, without its text.
        </li>
        <li>
          Of a message {CRASHES.message} characters are kept, and of a stack trace {CRASHES.lines} lines. The text of a report is deleted after {CRASH_DAYS.sample} days, and a crash {CRASH_DAYS.counts} days after its last report.
        </li>
        <li>A browser that sends Do Not Track or Global Privacy Control gets the same empty response, and nothing is counted.</li>
      </ul>
      <h3 id="crashes-not">What crash reports don't do</h3>
      <Lines of="crashes" />

      <h2 id="tests">A/B tests</h2>
      <p>
        Some players get other values of <a href="/docs/no-server#config">live config</a>, and your copy counts which ones do more of what you want. For example, you can check if more players finish a level when its enemies are slower.
      </p>
      <ForAdults of="experiments" />
      <p>
        <T>{needLine("experiments")}</T>
      </p>

      <h3 id="read">Read the values for each player</h3>
      <p>
        This comes first. A game that <Ref id="public-config">reads the values for everyone</Ref> is in no test. Read <Ref id="public-player-config">the player's own values</Ref> with a player token instead. A player always gets the same variant. A guest who signs in or is merged into another player can get another one, and counts again.
      </p>
      <p>
        Without a game server, add this below the code for <a href="/docs/no-server">scores without a server</a>. It uses its <code>call</code> and <code>state</code>:
      </p>
      <Code what="Your game">{sample("experiments", 0)}</Code>
      <p>
        With a server, <a href="/docs/player-tokens">make the token there</a>, or <Ref id="player-config">read the values on your server</Ref>.
      </p>

      <h3 id="start">Start a test</h3>
      <p>
        Under Live config in your copy, an owner or an admin opens A/B tests. The page says what the test does before you save it, and about how many players each variant gets. With the API, it's part of the setup:
      </p>
      <Json what="In the body of POST /v1/setup">{json("experiments")}</Json>
      <ul className="points">
        <li>
          Variant <code>a</code> is what live config has now. <code>variants</code> has the others, up to {EXPERIMENTS.variants}, with up to {EXPERIMENTS.values} values in each.
        </li>
        <li>
          <code>goal</code> is what counts, once for each player: an action, an achievement or a quest as <code>{'{ "goal": "first-win" }'}</code>, or new players who come back, as <code>{'{ "back": 7 }'}</code> for the 7th day after their first.
        </li>
        <li>
          <code>share</code> is the percentage of players in the test, from {EXPERIMENTS.share.least} to {EXPERIMENTS.share.most}. <code>days</code> can be {EXPERIMENTS.days.least} to {EXPERIMENTS.days.most}. A test starts at midnight UTC, tomorrow at the earliest.
        </li>
        <li>
          An app can have {EXPERIMENTS.open} tests planned or running, each on other values. While one is, you can't change its values anywhere else: <Err of="value_in_experiment" />.
        </li>
      </ul>
      <p>
        <Err of="bad_experiment" /> says in <code>why</code> what doesn't fit. Once a test has started, only its title can change. You can stop it with <code>"off": true</code>, and then it has no result.
      </p>

      <h3 id="result">Read the result</h3>
      <p>
        The page says in a sentence how sure the result is. Your server <Ref id="list-experiments">reads the same</Ref> in <code>verdict</code>:
      </p>
      <dl className="fields">
        <div>
          <dt><code>too_early</code></dt>
          <dd>The test still runs, or too few players were in it. Each variant needs at least {EXPERIMENTS.least} players, of whom at least {EXPERIMENTS.did} did it and {EXPERIMENTS.did} didn't.</dd>
        </div>
        <div>
          <dt><code>better</code></dt>
          <dd>The variant in <code>winner</code> did more than <code>a</code>, by more than chance explains.</dd>
        </div>
        <div>
          <dt><code>no_clear_difference</code></dt>
          <dd>No other variant did clearly more, so everyone keeps <code>a</code>.</dd>
        </div>
        <div>
          <dt><code>uneven</code></dt>
          <dd>The variants had unequal numbers of players, so something is wrong. Look for a crash in one of them.</dd>
        </div>
      </dl>
      <p>
        Wait for the end, even if one variant looks better on some day. If there's a winner, its values go into live config and everyone gets them. If your game sent any of what was counted, or the test counts an achievement or a quest with <code>unchecked</code>, that doesn't happen, because a changed game can send anything. Then a person looks at the numbers and presses “Use the values”. The webhook <code>experiment.ended</code> tells your server about the end.
      </p>

      <h3 id="no">When a player says no</h3>
      <p>
        A no to player segments is also a no to tests. The game sends it with <Ref id="guest-segments">this call</Ref>, and your server with <Ref id="player-segments">this one</Ref>. The player then gets the usual values, and what was counted for them is taken out. Never test a price, a chance to win or anything that costs a player money.
      </p>
      <h3 id="tests-not">What A/B tests don't do</h3>
      <Lines of="experiments" />

      <h2 id="versions">Game versions</h2>
      <p>
        When your game starts, it says its version and hears if it can go on. You set the oldest version that may still play and the newest one, for each platform.
      </p>
      <p>
        An owner or an admin sets them under Game versions in the app's settings, or with the setup. <code>null</code> turns it off again.
      </p>
      <Json what="In the body of POST /v1/setup">{json("game_versions")}</Json>
      <p>
        Players below <code>oldest</code> can't go on until they update, so raise it only when the new version is in the store. A version has one to three numbers and can end with <code>-beta.2</code> or <code>+123</code>. <code>1.10</code> is newer than <code>1.9</code>. The address of the store comes from <a href="/docs/profile">the app's profile</a>.
      </p>

      <h3 id="check">Ask when the game starts</h3>
      <p>
        It's <Ref id="public-config">the read of live config</Ref> with your platform and version, so you get the values in the same call. <Ref id="public-player-config">The player's own values</Ref> take the same three.
      </p>
      <Code what="Your game">{sample("game_versions", 0)}</Code>
      <p>
        <code>update.state</code> says what to do next:
      </p>
      <dl className="fields">
        <div>
          <dt><code>fine</code></dt>
          <dd>Go on.</dd>
        </div>
        <div>
          <dt><code>offer</code></dt>
          <dd>There's a newer version. Show <code>text</code> with a button to <code>store</code> and one for later.</dd>
        </div>
        <div>
          <dt><code>must</code></dt>
          <dd>The version is too old. Show <code>text</code> with a button to <code>store</code>, and don't go on.</dd>
        </div>
      </dl>
      <p>
        Both can be <code>null</code>. Then show a text of your own, and leave out the button.
      </p>

      <h3 id="refuse">Refuse calls from old versions</h3>
      <p>
        With <code>"refuse": true</code>, calls that save something get <Err of="update_required" /> from a version below <code>oldest</code>. For that, the game sends the header <code>Game-Version: ios/1.4.0</code> with each call. A call without it passes, and so do reads, deletions, a player's no and purchases. Crash reports of such a version are refused too, so they don't use up the hour of the versions that you still fix.
      </p>
      <h3 id="versions-not">What game versions don't do</h3>
      <Lines of="game_versions" />

      <h2 id="notice">Your privacy notice</h2>
      <p>You can copy these sentences. The first ones are for crash reports, and the last ones for A/B tests. Game versions need none.</p>
      <Code what="Your privacy notice" prose>{noticeOf(["crashes", "experiments"]).join("\n\n")}</Code>

      <h2 id="calls">What it costs in calls</h2>
      <ul className="points">
        <li>A crash report is one call. A report over a limit is one too, because your copy still has to answer.</li>
        <li>The version check is part of the read of live config, so it costs no call of its own.</li>
        <li>Without a server, the player's own values cost two calls at each start: one for the token and one for the values.</li>
        <li>An A/B test counts what your game and your server already send, so they send nothing more.</li>
      </ul>
      <p>
        These calls count toward <a href="/docs/limits#day">the spending limits</a> like all others.
      </p>
    </>
  ),
};
