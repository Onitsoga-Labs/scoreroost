import { forAdults } from "../worker/children";
import { APP, LIMITS } from "../worker/reference";
import { Err, Ref } from "./features";
import { Code, type Page, pretty } from "./layout";

/* Whole games without a server, one page for each engine, over plain HTTP. test/recipes.test.ts runs the web game as it stands, and sends every request of the other two. */

const API = `${APP}/v1/public/PUBLIC_KEY`;
const saveBoards = (boards: object[]) => `curl ${APP}/v1/boards \\\n  -H "Authorization: Bearer $SCOREROOST_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '${pretty({ boards })}'`;

const open = { public: true, unchecked: true, run_code: true, least_seconds: 10 };
const best = { key: "best", title: "Best score", mode: "best", most: 100000, ...open };
/** The boards of each page. */
export const BOARDS = {
  web: [best, { key: "daily", title: "Today", mode: "best", period: "day", most: 100000, ...open }],
  unity: [best],
  godot: [
    { key: "fastest", title: "Fastest time", mode: "best", order: "low", least: 1000, most: 360000, shown: { as: "time", decimals: 2 }, ...open },
    { key: "runs", title: "Runs", mode: "total", least: 1, most: 1, ...open },
  ],
};

const Before = () => (
  <>
    <p>
      Because the game sends its own scores, <a href="/docs/no-server">players can fake them</a> within the limits you set on the board. {forAdults("guest")}
    </p>
    <p>
      The game stores the player's id and a secret on their device, so mention that in <a href="/docs/no-server#notice">your privacy notice</a>.
    </p>
  </>
);

/* ---- The web ---- */

export const WEB_SCORES = `const API = "${API}";
const DAY = 86_400_000;
const dayOf = (time) => new Date(time).toISOString().slice(0, 10); // Days are in UTC, as on the board.

let memory; // Used only when the browser refuses to store it. Lasts until the page closes.
let runs; // The run codes for the current round.
let pass; // The player token, for the player's own rank.
let pause = 0; // When the server asks us to wait, nothing is sent before this time.

// What this browser stores: { player, secret, waiting, past }. Read it every time, because another tab can change it.
function state() {
  try {
    return memory ?? JSON.parse(localStorage.getItem("scoreroost") ?? "{}");
  } catch {
    return {};
  }
}

function keep(next) {
  try {
    localStorage.setItem("scoreroost", JSON.stringify(next));
    memory = undefined;
  } catch {
    memory = next;
  }
}

async function call(method, path, { body, secret, key } = {}) {
  if (method === "POST" && Date.now() < pause) return { error: "pause" };
  try {
    const res = await fetch(API + path, {
      method,
      headers: {
        ...(body && { "Content-Type": "application/json" }),
        ...(secret && { Authorization: "Bearer " + secret }),
        ...(key && { "Idempotency-Key": key }),
      },
      body: body && JSON.stringify(body),
    });
    const said = await res.json();
    // Reads have their own rate limit, so a blocked read never delays a score.
    if (method !== "GET" && res.headers.get("Retry-After")) pause = Date.now() + 1000 * res.headers.get("Retry-After");
    // The guest no longer exists, so the secret is useless. Offer join() again.
    if (said.error === "bad_player_secret" && secret === state().secret) keep({});
    return said;
  } catch {
    return { error: "offline" };
  }
}

// Call this from the button. A second click waits for the first, so only one player is created.
let joining;
export function join() {
  joining ??= (async () => {
    if (!joined()) {
      const { player, secret } = await call("POST", "/players", { body: {} });
      if (secret) keep({ player, secret });
    }
    return joined();
  })().finally(() => (joining = undefined));
  return joining;
}
export const joined = () => Boolean(state().secret);

// Sends the scores that are still waiting, oldest first. Sending the same key again is safe: it counts once.
export async function send() {
  let said;
  for (const { key, day, score, runs } of state().waiting ?? []) {
    const scores = [{ board: "best", score, run: runs.best }];
    // A score counts on the day it arrives, so keep yesterday's score off today's board.
    if (day === dayOf(Date.now())) scores.push({ board: "daily", score, run: runs.daily });
    said = await call("POST", "/events", { body: { scores }, secret: state().secret, key });
    // This response is final, so stop retrying.
    const done = said.scores || said.duplicate || ["unknown_board", "bad_request", "signature_missing", "signature_wrong", "proof_missing", "proof_too_large"].includes(said.error);
    if (!done) break;
    keep({ ...state(), waiting: state().waiting?.filter((one) => one.key !== key) });
  }
  return said;
}

// Call this when a round starts. You don't have to wait for the codes before play begins.
export async function startRound() {
  runs = undefined;
  await send();
  // A new code cancels the old one, and a waiting score still needs its old code.
  const { secret, waiting } = state();
  if (!secret || waiting?.length) return;
  const [best, daily] = await Promise.all(["best", "daily"].map((board) => call("POST", "/runs", { body: { board }, secret })));
  if (best.run && daily.run) runs = { best: best.run, daily: daily.run };
}

// Call this when the round ends, with a whole number. Undefined means the round had no codes, so it doesn't count.
export async function finishRound(score) {
  if (!runs || !joined()) return;
  // Save it before sending, so closing the page doesn't lose the score.
  keep({ ...state(), waiting: [...(state().waiting ?? []), { key: crypto.randomUUID(), day: dayOf(Date.now()), score, runs }] });
  runs = undefined;
  return send();
}

// The player's own line on a board. Null means they have none, undefined means the request failed. \`period\` is a day on the "daily" board.
export async function myLine(board, period) {
  const { secret } = state();
  if (!secret) return;
  if (pass?.secret !== secret || Date.now() > pass.ends) {
    const { token, expires_at } = await call("POST", "/player-tokens", { body: {}, secret });
    if (!token) return;
    pass = { secret, token, ends: Date.parse(expires_at) - 60_000 };
  }
  const { list } = await call("GET", "/boards/" + board + "/view" + (period ? "?period=" + period : ""), { secret: pass.token });
  return list && (list.find((line) => line.me) ?? null);
}

// The top 10, with the player's own line marked.
export async function top(board) {
  const [{ list = [] }, mine] = await Promise.all([call("GET", "/boards/" + board + "/top?limit=10"), myLine(board)]);
  return list.map(({ place, handle, label, score }) => ({ place, name: label, score, me: handle === mine?.handle }));
}

// Days in a row, up to 30. A day that isn't over yet doesn't break them.
export async function daysInARow() {
  const today = dayOf(Date.now());
  let { secret, past } = state(); // past: the count up to yesterday, which can't change during the day.
  if (past?.today !== today) {
    let days = 0;
    let line;
    while (days < 29 && (line = await myLine("daily", dayOf(Date.now() - (days + 1) * DAY)))) days++;
    if (line === undefined) return; // The request failed. Try again later.
    past = { today, days };
    if (state().secret === secret) keep({ ...state(), past });
  }
  return past.days + ((await myLine("daily")) ? 1 : 0);
}

// For the "Remove my scores" button. True once the player is gone.
export async function leave() {
  if (joined()) {
    const said = await call("DELETE", "/player", { secret: state().secret });
    if (said.deleted) keep({});
  }
  return !joined();
}

send(); // Send anything still waiting from last time.
`;

export const WEB_PAGE = `<button id="join">Join the leaderboard</button>
<p>This game remembers you on this device until you remove your scores.</p>
<button id="leave">Remove my scores</button>
<ul id="top"></ul>
<p id="mine"></p>
<script type="module" src="game.js"></script>
`;

export const WEB_GAME = `import { daysInARow, finishRound, join, joined, leave, myLine, startRound, top } from "./scores.js";

const at = (id) => document.getElementById(id);

async function show() {
  at("join").hidden = joined();
  at("leave").hidden = !joined();
  const lines = (await top("best")).map(({ place, name, score, me }) => {
    const line = document.createElement("li");
    line.textContent = place + ". " + name + ": " + score + (me ? " (you)" : ""); // Set it as text, never as HTML.
    return line;
  });
  at("top").replaceChildren(...lines);
  const mine = await myLine("best");
  const badge = mine?.score >= 1000 ? " You earned the 1,000-point badge." : "";
  const days = mine && (await daysInARow());
  at("mine").textContent = mine ? "You're #" + mine.place + "." + badge + (days ? " Days in a row: " + days + "." : "") : "";
}

at("join").onclick = async () => {
  await join();
  await show();
};
at("leave").onclick = async () => {
  await leave();
  await show();
};

// Call these two from your game.
export const roundStarts = () => startRound();
export async function roundEnds(score) {
  const said = await finishRound(score);
  await show();
  return said;
}

show();
`;

const web: Page = {
  path: "/docs/web-game",
  nav: "A web game",
  title: "Add a leaderboard to an HTML5 game | ScoreRoost docs",
  description: "Add an online leaderboard to a browser game with plain JavaScript: a top 10, a daily board and a badge. No game server and no package to install.",
  body: (
    <>
      <h1>Add an online leaderboard to your HTML5 game</h1>
      <p>
        Copy this JavaScript into your browser game to get an online leaderboard: a top 10, the player's own rank, a daily board, a badge and a count of days in a row. You don't need a game server or a package.
      </p>
      <p>There are three steps: create the boards, create a public key, and add the code. If the connection drops during a round, the browser saves the score and sends it later. It has to arrive within 24 hours of the start of the round.</p>
      <Before />

      <h2 id="boards">Create two leaderboards</h2>
      <p>
        First <a href="/docs">create an app and a secret key</a>, and put the key in <code>SCOREROOST_KEY</code> as shown there. Then run this once in your terminal. Set <code>most</code> to the best score a person could really get, and <code>least_seconds</code> to a bit less than your shortest round. Anything outside those limits is refused.
      </p>
      <Code what="Your terminal">{saveBoards(BOARDS.web)}</Code>

      <h2 id="key">Create a public key</h2>
      <p>
        Create it under “Keys and webhooks” in your copy, or ask your coding agent to. Add your website to it, such as <code>https://game.example</code>, plus <code>http://localhost</code> with your port for local testing. Only the public key goes into the game, never the secret key.
      </p>

      <h2 id="code">Add the code</h2>
      <p>Save this as scores.js and put your public key in the first line:</p>
      <Code what="Your game, scores.js">{WEB_SCORES}</Code>
      <p>The page needs two buttons, a list and a line:</p>
      <Code what="Your page">{WEB_PAGE}</Code>
      <p>Save this as game.js. Your game calls its last two functions when a round starts and ends:</p>
      <Code what="Your game, game.js">{WEB_GAME}</Code>

      <h2 id="works">How it works</h2>
      <ol className="steps">
        <li>
          <p>
            The button creates the player with <Ref id="start-guest">one call</Ref>. Until someone presses it, there's no player.
          </p>
        </li>
        <li>
          <p>
            When a round starts, the game asks for <Ref id="guest-run">a run code</Ref> for each board. When it ends, it sends <Ref id="guest-scores">both scores in one request</Ref>.
          </p>
        </li>
        <li>
          <p>
            Show the <code>label</code> of each line. It is the player's public name or a made-up one, the same that <a href="/docs/embed">the embedded leaderboard</a> shows.
          </p>
        </li>
        <li>
          <p>
            To read the player's own rank, the code gets <Ref id="guest-token">a player token</Ref> and reuses it for up to 60 minutes.
          </p>
        </li>
      </ol>
      <p>
        Players can <a href="/docs/names#choose">choose a public name</a> in the game. Points need a server or a small cloud function: see <a href="/docs/no-server#function">names and rewards with one small function</a>.
      </p>

      <h2 id="traps">Common problems</h2>
      <ul className="points">
        <li>
          If your website isn't on the public key, every call from a browser fails with <Err of="origin_not_allowed" />. The same call works from Node, because Node sends no <code>Origin</code> header.
        </li>
        <li>Create the player from a button, as the code does. If you create one on every first visit, you store players who never play.</li>
        <li>The top 10 can be a few seconds behind, so a new or removed score may take a while to show. The player's own rank is always up to date.</li>
        <li>If you save a nickname in the browser, only that browser shows it.</li>
        <li>A score counts on the day it arrives, whenever it was played. Days start at midnight UTC.</li>
        <li>
          Counting days in a row takes one read per day, and a player gets {LIMITS.playerReadsAMinute} reads a minute. That's why the code reads past days only once a day and saves the count in the browser.
        </li>
        <li>
          <code>duplicate: true</code> means this key was already used. Read the board to see whether the score counted.
        </li>
        <li>
          A score can be <code>refused</code> even though the status is 200. Its <code>reason</code> says why, such as <Err of="too_fast" />.
        </li>
        <li>
          If you also offer <a href="/docs/sign-in">Google or Apple sign-in</a>, send any waiting score before the player signs in, and keep the guest's secret. After <Err of="bad_player_secret" />, a player whose id starts with <code>pl_</code> has to sign in again.
        </li>
      </ul>
    </>
  ),
};

/* ---- Unity ---- */

export const UNITY = String.raw`using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

public class Scores : MonoBehaviour
{
    const string Api = "API_ADDRESS";
    const string Kept = "scoreroost";

    // JsonUtility uses these field names as they are, so they match the API.
    [Serializable] class Round { public string board; }
    [Serializable] class Score { public string board; public long score; public string run; }
    [Serializable] class Sent { public List<Score> scores = new List<Score>(); }
    [Serializable] class Begin { public string provider; }
    [Serializable] class Entry { public string provider; public string nonce; public string token; }
    [Serializable] class GuestEntry { public string provider; public string nonce; public string token; public string guest; }
    [Serializable] public class Result { public string board; public string result; public string reason; }
    [Serializable] public class Line
    {
        public int place; public string handle; public string label; public long score; public bool me;
    }
    [Serializable] public class Answer
    {
        public string error; public string player; public string secret; public string run; public string token; public string nonce;
        public bool duplicate; public bool deleted; public List<Result> scores; public int place; public int of; public List<Line> list;
    }
    // What this device stores. key and body hold a score that hasn't been sent yet.
    [Serializable] class State { public string player = ""; public string secret = ""; public string guest = ""; public string key = ""; public string body = ""; }

    State state = new State();
    string run = "";
    string pass = "";
    double passEnds;
    double pause;
    bool joining;

    public bool Joined => state.secret != "";
    // True while a score is waiting to be sent.
    public bool Waiting => state.body != "";

    void Awake()
    {
        state = JsonUtility.FromJson<State>(PlayerPrefs.GetString(Kept, "{}"));
        StartCoroutine(Send(null));
    }

    void Keep()
    {
        PlayerPrefs.SetString(Kept, JsonUtility.ToJson(state));
        PlayerPrefs.Save();
    }

    static Answer Read(string text)
    {
        try { return JsonUtility.FromJson<Answer>(text) ?? new Answer { error = "offline" }; }
        catch (ArgumentException) { return new Answer { error = "offline" }; }
    }

    IEnumerator Call(string method, string path, string body, string secret, string key, Action<Answer> then)
    {
        if (method == "POST" && Time.realtimeSinceStartupAsDouble < pause) { then(new Answer { error = "pause" }); yield break; }
        using (var request = new UnityWebRequest(Api + path, method))
        {
            if (body != null)
            {
                request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                request.SetRequestHeader("Content-Type", "application/json");
            }
            request.downloadHandler = new DownloadHandlerBuffer();
            if (secret != null) request.SetRequestHeader("Authorization", "Bearer " + secret);
            if (key != null) request.SetRequestHeader("Idempotency-Key", key);
            request.timeout = 10;
            yield return request.SendWebRequest();

            // An error has status 4xx, and its body says why. Only these two mean that no response arrived.
            bool none = request.result == UnityWebRequest.Result.ConnectionError || request.result == UnityWebRequest.Result.DataProcessingError;
            var said = none ? new Answer { error = "offline" } : Read(request.downloadHandler.text);
            // Reads have their own rate limit, so a blocked read never delays a score.
            if (method != "GET" && int.TryParse(request.GetResponseHeader("Retry-After"), out var seconds)) pause = Time.realtimeSinceStartupAsDouble + seconds;
            if (said.error == "bad_player_secret" && secret == state.secret)
            {
                // A guest no longer exists. A signed-in player can sign in again, and their account is still there.
                if (state.player.StartsWith("pl_")) state.secret = "";
                else state = new State();
                Keep();
            }
            then(said);
        }
    }

    // For your "Join the leaderboard" button. The player is created here, not before.
    // Write under the button: "This game remembers you on this device until you remove your scores."
    public IEnumerator Join(Action<bool> then)
    {
        if (joining) yield break; // Ignore a second press, so only one player is created.
        joining = true;
        if (!Joined)
        {
            Answer said = null;
            yield return Call("POST", "/players", "{}", null, null, answer => said = answer);
            if (!string.IsNullOrEmpty(said.secret))
            {
                state = new State { player = said.player, secret = said.secret, guest = state.guest };
                pass = "";
                Keep();
            }
        }
        joining = false;
        then(Joined);
    }

    // Sends the waiting score, if there is one. Sending the same key again is safe: it counts once.
    public IEnumerator Send(Action<Answer> then)
    {
        if (state.body == "" || !Joined) yield break;
        string key = state.key;
        Answer said = null;
        yield return Call("POST", "/events", state.body, state.secret, key, answer => said = answer);
        // This response is final, so stop retrying.
        bool done = (said.scores != null && said.scores.Count > 0) || said.duplicate || Array.IndexOf(new[] { "unknown_board", "bad_request", "signature_missing", "signature_wrong", "proof_missing", "proof_too_large" }, said.error) >= 0;
        if (done && state.key == key)
        {
            state.key = "";
            state.body = "";
            Keep();
        }
        then?.Invoke(said);
    }

    // Call this when a round starts. You don't have to wait for the code before play begins.
    public IEnumerator StartRound()
    {
        run = "";
        yield return Send(null);
        // A new code cancels the old one, and a waiting score still needs its old code.
        if (!Joined || state.body != "") yield break;
        yield return Call("POST", "/runs", JsonUtility.ToJson(new Round { board = "best" }), state.secret, null, said => run = said.run ?? "");
    }

    // False means this round has no code, so it doesn't count.
    public bool HasRun => run != "";

    // Call this when the round ends, with the score.
    public IEnumerator FinishRound(long score, Action<Answer> then)
    {
        if (!HasRun) yield break;
        var sent = new Sent();
        sent.scores.Add(new Score { board = "best", score = score, run = run });
        // Save it before sending, so closing the game doesn't lose the score.
        state.key = Guid.NewGuid().ToString();
        state.body = JsonUtility.ToJson(sent);
        run = "";
        Keep();
        yield return Send(then);
    }

    // The top 10.
    public IEnumerator Top(Action<Answer> then)
    {
        yield return Call("GET", "/boards/best/top?limit=10", null, null, null, then);
    }

    // The player's own rank, with the lines around it. A place of 0 means they have no rank yet.
    public IEnumerator MyPlace(Action<Answer> then)
    {
        if (!Joined) yield break;
        if (pass == "" || Time.realtimeSinceStartupAsDouble > passEnds)
        {
            Answer said = null;
            yield return Call("POST", "/player-tokens", "{}", state.secret, null, answer => said = answer);
            if (string.IsNullOrEmpty(said.token)) { then(said); yield break; }
            pass = said.token;
            passEnds = Time.realtimeSinceStartupAsDouble + 59 * 60;
        }
        yield return Call("GET", "/boards/best/view", null, pass, null, then);
    }

    // For your "Remove my scores" button. True once the player is gone. False means try again, or sign in first.
    public IEnumerator Leave(Action<bool> then)
    {
        Answer said = null;
        if (state.guest != "")
        {
            yield return Call("DELETE", "/player", null, state.guest, null, answer => said = answer);
            if (!said.deleted && said.error != "bad_player_secret") { then(false); yield break; }
            state.guest = "";
            Keep();
        }
        if (Joined)
        {
            yield return Call("DELETE", "/player", null, state.secret, null, answer => said = answer);
            if (said.deleted) { state = new State(); Keep(); }
        }
        then(state.player == "");
    }

    // For a Google or Apple button. "plugin" opens their sign-in with the nonce, and gives back the ID token.
    public IEnumerator SignIn(string provider, Func<string, Action<string>, IEnumerator> plugin, Action<bool> then)
    {
        yield return Send(null);
        // The waiting score belongs to the guest, so let the player sign in later.
        if (Joined && state.body != "") { then(false); yield break; }

        Answer said = null;
        yield return Call("POST", "/sign-in/start", JsonUtility.ToJson(new Begin { provider = provider }), null, null, answer => said = answer);
        string nonce = said.nonce, token = null;
        if (!string.IsNullOrEmpty(nonce)) yield return plugin(nonce, given => token = given);
        if (string.IsNullOrEmpty(token)) { then(false); yield break; }

        string plain = JsonUtility.ToJson(new Entry { provider = provider, nonce = nonce, token = token });
        string withGuest = JsonUtility.ToJson(new GuestEntry { provider = provider, nonce = nonce, token = token, guest = state.secret });
        yield return Call("POST", "/sign-in", Joined ? withGuest : plain, null, null, answer => said = answer);
        // The secret on this device no longer works. The nonce still does, so sign in without the secret.
        if (said.error == "bad_player_secret") yield return Call("POST", "/sign-in", plain, null, null, answer => said = answer);
        if (!string.IsNullOrEmpty(said.secret))
        {
            // If the guest's scores didn't move into the account, the guest still exists. Only their own secret can delete them, so keep it.
            if (!state.player.StartsWith("pl_")) state.guest = state.secret;
            state.player = said.player;
            state.secret = said.secret;
            pass = "";
            Keep();
        }
        then(!string.IsNullOrEmpty(said.secret));
    }
}
`.replace("API_ADDRESS", API);

export const UNITY_USE = String.raw`using System;
using System.Collections;
using UnityEngine;

public class Game : MonoBehaviour
{
    public Scores scores;

    public void JoinPressed() => StartCoroutine(scores.Join(joined => Debug.Log(joined ? "You're on the leaderboard" : "Try again")));

    public void RoundStarts() => StartCoroutine(scores.StartRound());

    public void RoundEnds(long score)
    {
        if (!scores.HasRun) { Debug.Log("This round doesn't count"); return; }
        StartCoroutine(scores.FinishRound(score, said =>
        {
            if (!string.IsNullOrEmpty(said.error)) Debug.Log((scores.Waiting ? "Will be sent later: " : "Not counted: ") + said.error);
            else if (said.scores != null) foreach (var one in said.scores) if (one.result == "refused") Debug.Log("Refused: " + one.reason);
            ShowBoard();
        }));
    }

    public void ShowBoard()
    {
        StartCoroutine(scores.Top(said =>
        {
            if (said.list != null) foreach (var line in said.list)
            {
                // A text field for each, so that a name in Arabic or Hebrew doesn't turn the score beside it.
                Debug.Log(line.label);
                Debug.Log("Rank " + line.place + ", score " + line.score);
            }
        }));
        StartCoroutine(scores.MyPlace(said => Debug.Log(said.place == 0 ? "No rank yet" : "Your rank: " + said.place + " of " + said.of)));
    }

    public void LeavePressed() => StartCoroutine(scores.Leave(gone => Debug.Log(gone ? "Removed" : "Try again")));
}
`;

const unity: Page = {
  path: "/docs/unity",
  nav: "A Unity game",
  title: "Add an online leaderboard in Unity | ScoreRoost docs",
  description: "Add an online leaderboard to a Unity game with one C# script: the top 10 and each player's rank. No game server and no package to install.",
  body: (
    <>
      <h1>Add an online leaderboard to your Unity game</h1>
      <p>
        One C# script gives your Unity game an online leaderboard with the top 10 and the player's own rank. It uses UnityWebRequest and JsonUtility, so there's no package to install and no game server to write. You need Unity 2020.2 or later.
      </p>
      <p>We haven't run this code in Unity yet, so try it with a test app first.</p>
      <p>There are three steps: create the board, create a public key, and add the script. If the connection drops during a round, the script saves the score on the device and sends it later. It has to arrive within 24 hours of the start of the round.</p>
      <Before />

      <h2 id="boards">Create the leaderboard</h2>
      <p>
        First <a href="/docs">create an app and a secret key</a>, and put the key in <code>SCOREROOST_KEY</code> as shown there. Then run this once in your terminal. Set <code>most</code> to the best score a person could really get, and <code>least_seconds</code> to a bit less than your shortest round. Anything outside those limits is refused.
      </p>
      <Code what="Your terminal">{saveBoards(BOARDS.unity)}</Code>
      <p>
        Then create a public key under “Keys and webhooks” in your copy, or ask your coding agent to. Only the public key goes into the game. Phone and desktop builds don't need a website on the key, but a WebGL build does.
      </p>

      <h2 id="code">Add the script</h2>
      <p>Save this as Scores.cs and put your public key in the address. Add it to a GameObject that persists across scenes. Its public functions are coroutines, so call them with <code>StartCoroutine</code>:</p>
      <Code what="Unity, Scores.cs">{UNITY}</Code>
      <p>Call it from your game like this, and replace the log lines with your own UI:</p>
      <Code what="Unity, Game.cs">{UNITY_USE}</Code>

      <h2 id="sign-in">Add Google or Apple sign-in</h2>
      <p>
        <code>SignIn</code> handles the ScoreRoost side. You need a native plugin to open the sign-in on the phone, and <a href="/docs/sign-in">Google and Apple sign-in</a> explains what it has to do. This code covers those two, and Game Center and Play Games send an object as the <code>token</code> instead of a string. In a <a href="/docs/test-app">test app</a> you can skip the plugin and return the token <code>test:ann</code>. To let players use one account with both, add the calls from <a href="/docs/sign-in#join">one account on every phone</a>. Put this in Game.cs:
      </p>
      <Code what="Unity, in C#, with a test app">{`IEnumerator MadeUp(string nonce, Action<string> give) { give("test:ann"); yield break; }\n// StartCoroutine(scores.SignIn("google", MadeUp, signedIn => Debug.Log(signedIn)));`}</Code>

      <h2 id="traps">Common problems</h2>
      <ul className="points">
        <li>
          <code>JsonUtility</code> writes a missing string as <code>""</code>, and an empty <code>guest</code> gets <Err of="bad_player_secret" />. That's why the code has one class with <code>guest</code> and one without.
        </li>
        <li>
          <code>JsonUtility</code> reads <code>place: null</code> as 0. Show 0 as “no rank yet”.
        </li>
        <li>
          Read the body of a 4xx response too, because it has the error code. After a 429 or 503, wait as long as <code>Retry-After</code> says.
        </li>
        <li>The top 10 can be a few seconds behind, so a new or removed score may take a while to show. The player's own rank is always up to date.</li>
        <li>A new run code cancels the previous one for that board. So while a score is waiting to be sent, the script doesn't ask for a new code, and the round being played doesn't count. Tell the player.</li>
        <li>
          A run code lasts 24 hours. A score that waits longer than that is refused with <Err of="run_used" />.
        </li>
        <li>On a daily or weekly board, a score counts for the day or week it arrives in, whenever it was played.</li>
        <li>
          For a player whose id starts with <code>pl_</code>, <Err of="bad_player_secret" /> means “sign in again”. Their account and scores can still be there.
        </li>
        <li>A WebGL build runs in a browser, so add its website to the public key.</li>
        <li>
          Players can <a href="/docs/names#choose">choose a public name</a> in the game. It can also <a href="/docs/no-server#streaks">count streaks and achievements</a>. Coins need a server or a small cloud function: see <a href="/docs/no-server#function">names and rewards with one small function</a>. Never put the secret key in the build.
        </li>
      </ul>
    </>
  ),
};

/* ---- Godot ---- */

export const GODOT = String.raw`extends Node

const API := "API_ADDRESS"
const KEPT := "user://scoreroost.json"
const BOARDS := ["fastest", "runs"]

var state := {} # What this device stores: player, secret, waiting, left
var runs := {} # The run codes for the current run.
var token := ""
var token_ends := 0
var pause := 0
var joining := false


func _ready() -> void:
	if FileAccess.file_exists(KEPT):
		var kept = JSON.parse_string(FileAccess.get_file_as_string(KEPT))
		if kept is Dictionary:
			state = kept
	await send()
	await clear_left()


func keep(next: Dictionary) -> void:
	state = next
	var file := FileAccess.open(KEPT, FileAccess.WRITE)
	if file:
		file.store_string(JSON.stringify(state))
		file.close()


# Each call gets its own HTTPRequest node, because a node handles one request at a time.
func call_api(method: HTTPClient.Method, path: String, body := "", secret := "", key := "") -> Dictionary:
	if method == HTTPClient.METHOD_POST and Time.get_ticks_msec() < pause:
		return {"error": "pause"}
	var headers := PackedStringArray()
	if body != "":
		headers.append("Content-Type: application/json")
	if secret != "":
		headers.append("Authorization: Bearer " + secret)
	if key != "":
		headers.append("Idempotency-Key: " + key)
	var http := HTTPRequest.new()
	http.timeout = 10.0
	add_child(http)
	if http.request(API + path, headers, method, body) != OK:
		http.queue_free()
		return {"error": "offline"}
	var done: Array = await http.request_completed # result, status, headers, body
	http.queue_free()
	if done[0] != HTTPRequest.RESULT_SUCCESS:
		return {"error": "offline"}
	for header: String in done[2]:
		# Reads have their own rate limit, so a blocked read never delays a score.
		if method != HTTPClient.METHOD_GET and header.to_lower().begins_with("retry-after:"):
			pause = Time.get_ticks_msec() + 1000 * header.get_slice(":", 1).strip_edges().to_int()
	var said = JSON.parse_string(done[3].get_string_from_utf8())
	if not said is Dictionary:
		return {"error": "offline"}
	# The guest no longer exists, so the secret is useless. Offer join() again.
	if said.get("error") == "bad_player_secret" and secret == state.get("secret", ""):
		keep({"left": state.get("left", [])})
	return said


# For your "Join the leaderboard" button. The player is created here, not before.
# Write under the button: "This game remembers you on this device until you remove your scores."
func join() -> bool:
	while joining:
		await get_tree().process_frame # A second press waits for the first, so only one player is created.
	joining = true
	if not state.has("secret"):
		var said: Dictionary = await call_api(HTTPClient.METHOD_POST, "/players", "{}")
		if said.has("secret"):
			token = ""
			keep({"player": said.player, "secret": said.secret, "left": state.get("left", [])})
	joining = false
	return state.has("secret")


# Sends the waiting time, if there is one. Sending the same key again is safe: it counts once.
func send() -> Dictionary:
	if not state.has("waiting"):
		return {}
	var key: String = state.waiting.key
	var said: Dictionary = await call_api(HTTPClient.METHOD_POST, "/events", state.waiting.body, state.secret, key)
	# This response is final, so stop retrying.
	var done: bool = said.has("scores") or said.get("duplicate", false) or said.get("error") in ["unknown_board", "bad_request", "signature_missing", "signature_wrong", "proof_missing", "proof_too_large"]
	if done and state.get("waiting", {}).get("key") == key:
		state.erase("waiting")
		keep(state)
	return said


# Call this when a run starts. You don't have to wait for the codes before play begins.
func start_run() -> void:
	runs = {}
	await send()
	# A new code cancels the old one, and a waiting time still needs its old code.
	if not state.has("secret") or state.has("waiting"):
		return
	var secret: String = state.secret
	var found := {}
	for board: String in BOARDS:
		var said: Dictionary = await call_api(HTTPClient.METHOD_POST, "/runs", JSON.stringify({"board": board}), secret)
		if not said.has("run"):
			return
		found[board] = said.run
	runs = found


# Call this when the run ends. An empty result means the run had no codes, so it doesn't count.
func finish_run(seconds: float) -> Dictionary:
	if runs.is_empty():
		return {}
	var time := int(round(seconds * 100.0)) # Scores are whole numbers, so send hundredths of a second.
	var scores := [
		{"board": "fastest", "score": time, "run": runs.fastest},
		{"board": "runs", "score": 1, "run": runs.runs},
	]
	runs = {}
	# Save it as text before sending, so the exact same request can be retried.
	state["waiting"] = {"key": Crypto.new().generate_random_bytes(16).hex_encode(), "body": JSON.stringify({"scores": scores})}
	keep(state)
	return await send()


# Ten lines. For the next page, pass the "next" from this one. It's null on the last page.
func top(from = null) -> Dictionary:
	var more: String = "" if from == null else "&from=" + str(from).uri_encode()
	return await call_api(HTTPClient.METHOD_GET, "/boards/fastest/top?limit=10" + more)


# The name to show for a line: a public name, with its number where it needs one, or a made-up one.
func shown(line: Dictionary) -> String:
	return str(line.label)


# The player's own line on a board, or an empty dictionary.
func my_line(board: String) -> Dictionary:
	if not state.has("secret"):
		return {}
	if token == "" or Time.get_ticks_msec() > token_ends:
		var made: Dictionary = await call_api(HTTPClient.METHOD_POST, "/player-tokens", "{}", state.secret)
		if not made.has("token"):
			return {}
		token = made.token
		token_ends = Time.get_ticks_msec() + 59 * 60 * 1000
	var said: Dictionary = await call_api(HTTPClient.METHOD_GET, "/boards/" + board + "/view", "", token)
	for line: Dictionary in said.get("list", []):
		if line.get("me", false):
			return line
	return {}


# Badges the game works out from the player's own lines.
func badges() -> Dictionary:
	var fastest: Dictionary = await my_line("fastest")
	var played: Dictionary = await my_line("runs")
	return {
		"ten_runs": int(played.get("score", 0)) >= 10,
		"under_a_minute": fastest.has("score") and int(fastest.score) < 6000,
	}


# On the old device: an 8-character code to type on the new one. It works for 10 minutes.
func code_to_move() -> String:
	if not state.has("secret"):
		return ""
	var said: Dictionary = await call_api(HTTPClient.METHOD_POST, "/move-code", "{}", state.secret)
	return said.get("code", "")


# On the new device. Ask the player first, because this removes the guest already on this device, with their times.
func move_here(code: String) -> bool:
	await send()
	if state.has("waiting"):
		return false # The last time hasn't been sent yet. Try again later.
	var said: Dictionary = await call_api(HTTPClient.METHOD_POST, "/moves", JSON.stringify({"code": code}))
	if not said.has("secret"):
		return false
	var left: Array = state.get("left", [])
	if state.has("secret") and state.player != said.player:
		left.append(state.secret)
	token = ""
	runs = {}
	keep({"player": said.player, "secret": said.secret, "left": left})
	await clear_left()
	return true


# Deletes the guests that a move left behind. Each secret is kept until its guest is deleted.
func clear_left() -> void:
	for secret: String in state.get("left", []).duplicate():
		var said: Dictionary = await call_api(HTTPClient.METHOD_DELETE, "/player", "", secret)
		if said.has("deleted") or said.get("error") == "bad_player_secret":
			state.left.erase(secret)
			keep(state)


# For your "Remove my times" button. True once the player is gone.
func leave() -> bool:
	if state.has("secret"):
		var said: Dictionary = await call_api(HTTPClient.METHOD_DELETE, "/player", "", state.secret)
		if said.has("deleted"):
			keep({"left": state.get("left", [])})
	return not state.has("secret")
`.replace("API_ADDRESS", API);

export const GODOT_USE = String.raw`extends Control


func _on_join_pressed() -> void:
	var joined: bool = await Scores.join()
	print("You're on the leaderboard" if joined else "Try again")


func _on_run_started() -> void:
	Scores.start_run()


func _on_run_finished(seconds: float) -> void:
	var said: Dictionary = await Scores.finish_run(seconds)
	if said.is_empty():
		print("This run doesn't count")
	elif said.has("error"):
		print("Will be sent later: " if Scores.state.has("waiting") else "Not counted: ", said.error)
	for one: Dictionary in said.get("scores", []):
		if one.result == "refused":
			print("Refused: ", one.reason)
	await show_board()


func show_board() -> void:
	var page: Dictionary = await Scores.top()
	for line: Dictionary in page.get("list", []):
		print(Scores.shown(line)) # A label of its own, so that a name in Arabic or Hebrew does not turn the time.
		print("Rank %d, %.2f s" % [int(line.place), line.score / 100.0])
	var mine: Dictionary = await Scores.my_line("fastest")
	print("No rank yet" if mine.is_empty() else "Your rank: %d" % int(mine.place))
	print(await Scores.badges())
`;

const godot: Page = {
  path: "/docs/godot",
  nav: "A Godot game",
  title: "Add an online leaderboard in Godot 4 | ScoreRoost docs",
  description: "Add an online leaderboard to a Godot 4 game with one GDScript file: best times, the player's rank and badges. No game server and no addon.",
  body: (
    <>
      <h1>Add an online leaderboard to your Godot 4 game</h1>
      <p>
        One GDScript file gives your Godot game an online leaderboard of the fastest times, with the player's own rank, two badges and a code for moving to a new device. It uses HTTPRequest, so there's no addon to install and no game server to write. You need Godot 4.2 or later.
      </p>
      <p>We haven't run this code in Godot yet, so try it with a test app first.</p>
      <p>There are three steps: create the boards, create a public key, and add the script. If the connection drops during a run, the script saves the time on the device and sends it later. It has to arrive within 24 hours of the start of the run.</p>
      <Before />

      <h2 id="boards">Create two leaderboards</h2>
      <p>
        First <a href="/docs">create an app and a secret key</a>, and put the key in <code>SCOREROOST_KEY</code> as shown there. Then run this once in your terminal. Times are in hundredths of a second, so 1000 is 10 seconds. Set <code>least</code> just under the best time a person could really get, and anything faster is refused. The <code>runs</code> board counts how many times each player has finished a run.
      </p>
      <Code what="Your terminal">{saveBoards(BOARDS.godot)}</Code>
      <p>
        Then create a public key under “Keys and webhooks” in your copy, or ask your coding agent to. Phone and desktop builds don't need a website on the key, but a web export does.
      </p>

      <h2 id="code">Add the script</h2>
      <p>
        Save this as scores.gd and put your public key in the address. In the project settings, add it as an autoload named <code>Scores</code>:
      </p>
      <Code what="Godot 4, scores.gd">{GODOT}</Code>
      <p>Call it from your game like this, and replace the prints with your own labels:</p>
      <Code what="Godot 4, game.gd">{GODOT_USE}</Code>

      <h2 id="website">Show the leaderboard on your website</h2>
      <p>
        Add your website to the public key. Then <a href="/docs/embed">embed the leaderboard in an iframe</a>, or <a href="/docs/reading#web">read the list yourself</a>.
      </p>

      <h2 id="traps">Common problems</h2>
      <ul className="points">
        <li>Moving a player to a new device replaces the guest who's already on it. The script sends that guest's waiting time and then deletes them, so ask the player first. It keeps the guest's secret until then, because nothing else in the game can delete them.</li>
        <li>The old device keeps working after a move. Both devices share their run codes, so starting a run on one cancels an unused code on the other.</li>
        <li>
          Achievements from your ScoreRoost setup stay at 0 here, because they count actions and a game can't send those itself. The badges in this script come from the player's own scores.
        </li>
        <li>The top 10 can be a few seconds behind, so a new or removed score may take a while to show. The player's own rank is always up to date.</li>
        <li>One request can send scores to up to 3 boards.</li>
        <li>
          Scores are whole numbers. Send 8345, because 83.45 gets <Err of="bad_request" />.
        </li>
        <li>
          To read the whole list, follow <code>next</code> until it's <code>null</code>. A page can have fewer lines than <code>limit</code> and still not be the last.
        </li>
        <li>
          A web export runs in a browser, so add its website to the public key. For local testing, add <code>http://localhost</code> with its port.
        </li>
        <li>For Android, turn on the Internet permission in the export preset.</li>
        <li>
          Players can <a href="/docs/names#choose">choose a public name</a> in the game. It can also <a href="/docs/no-server#streaks">count streaks and achievements</a>. Coins need a server or a small cloud function: see <a href="/docs/no-server#function">names and rewards with one small function</a>. Never put the secret key in the build.
        </li>
      </ul>
    </>
  ),
};


export const recipes: Page[] = [web, unity, godot];
