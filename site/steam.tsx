import { needLine, noticeOf } from "../worker/consent";
import { Err, ForAdults, Ref } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

/** Scores and achievements on Steam. What Steamworks calls things was read on Valve's own pages on 2026-12-25. */
export const steam: Page = {
  path: "/docs/steam",
  nav: "Steam leaderboards",
  title: "Send scores to Steam leaderboards | ScoreRoost docs",
  description: "Copy your players' scores to Steam leaderboards and unlock Steam achievements. Each player says yes first, and can change their mind in your game.",
  body: (
    <>
      <h1>Send scores and achievements to Steam</h1>
      <p>
        Keep your leaderboard in ScoreRoost and show the same scores on Steam. When a player beats their score, your copy updates it there, and a finished achievement unlocks its twin on Steam. It's off by default, and each player has to say yes.
      </p>
      <Json what="In the body of POST /v1/setup">{JSON.parse(sample("sign_in", 0, "json"))}</Json>
      <p>
        You need <a href="/docs/sign-in#steam">Steam sign-in</a> first, because that's how your copy knows who a player is on Steam. It uses the same publisher key.
      </p>
      <ForAdults of="steam_sync" />

      <h2 id="steamworks">Set up the leaderboard and the achievements in Steamworks</h2>
      <ol className="steps">
        <li>
          <p>
            <a href="https://partner.steamgames.com/doc/features/leaderboards">Create the leaderboard</a> in Steamworks and set Writes to Trusted. Steam then only takes scores that come with your publisher key. Without it, a player with a modified game can write any score there. Choose the same sort order as on your board.
          </p>
        </li>
        <li>
          <p>
            <a href="https://partner.steamgames.com/doc/features/achievements/ach_guide">Create the achievements</a> and note the API name of each one. For an achievement with levels, create one for each level.
          </p>
        </li>
        <li>
          <p>
            Look at “Set By” of each achievement. If only a game server may set it, your game can't unlock it itself any more. Check with your own app that your copy can.
          </p>
        </li>
      </ol>

      <h2 id="connect">Connect your app</h2>
      <ol className="steps">
        <li>
          <p>
            In your copy, an owner or an admin opens the app's settings and connects it with one of the studio's Steam apps. One app goes with one Steam app. You can't connect a test app, so made-up scores don't end up on Steam.
          </p>
        </li>
        <li>
          <p>
            Pick a Steam leaderboard for each board that you want to send. Steam knows it by a number, and your copy asks Steam for the list. With the API, the number goes in <code>steam</code>. The board has to run for good or once, so <code>period</code> is <code>all</code> or <code>once</code>.
          </p>
        </li>
        <li>
          <p>
            For an achievement or a quest, put the API name in <code>steam</code>, or one name for each level in the same order. It doesn't work for shared ones.
          </p>
        </li>
      </ol>
      <p>
        A coding agent can set <code>steam</code> if it works for an owner or an admin. It can't look up the number, so tell it which one to use. It can connect the app if you let it <a href="/docs/mcp#permissions">manage everything</a>. Your copy tells it to ask you first, but can't check that it did.
      </p>

      <h2 id="ask">Ask the player first</h2>
      <p>
        <T>{needLine("steam_sync")}</T>
      </p>
      <p>
        Ask once in your game, for example: “Show your scores and achievements on Steam? Everyone can see them there under your Steam name.” Send the answer with the Steam sign-in, as <code>steam_sync</code>. This works without a game server:
      </p>
      <Code what="Steam, in C#">{sample("sign_in", 1, "csharp")}</Code>
      <p>
        If you leave <code>steam_sync</code> out, nothing changes for the player. The response says what's true now, and it's <code>false</code> until you connect the app. So you can release your game before you connect it.
      </p>

      <h3 id="switch">Give them a switch in the settings</h3>
      <p>
        Players can change their mind at any time. Read the switch with <Ref id="guest-steam">this call</Ref>, and turn it off with <Ref id="guest-stop-steam">this one</Ref>. Turning it off needs no new sign-in. It works even when your app is closed or a limit is reached.
      </p>
      <Code what="Steam, in C#">{sample("sign_in", 2, "csharp")}</Code>
      <p>
        To turn it back on, sign the player in with Steam again and send <code>steam_sync: true</code>. If you have a game server, it can send <code>steam_sync</code> when it <Ref id="server-sign-in">signs a player in</Ref> or <Ref id="server-join-sign-in">adds a Steam sign-in</Ref> to a player with your own id, and it can <Ref id="stop-steam">turn it off</Ref>.
      </p>

      <h3 id="notice">Say it in your privacy notice</h3>
      <Code what="Your privacy notice" prose>{noticeOf(["steam_sync"]).join(" ")}</Code>

      <h2 id="sent">What is sent, and when</h2>
      <ul className="points">
        <li>Steam gets the player's SteamID with their current score, or with the API names of the achievements they've earned. Nothing else about the player is sent.</li>
        <li>A new score goes out a few seconds after it counts. If a player changes theirs many times in a day, the next ones take longer.</li>
        <li>Steam gets the score that's on your board now, even if it's lower than before, for example after you removed a fake one.</li>
        <li>When you pick a Steam leaderboard for a board that already has scores, those go out too, for every player who said yes.</li>
        <li>Steam only takes whole numbers from -2147483648 to 2147483647. A score outside of that isn't sent, and your copy shows how many there are. If a smaller score was sent before, it stays.</li>
        <li>If Steam doesn't answer, your copy tries again for more than a day. If Steam refuses your key, everything waits, and the owners get an email.</li>
      </ul>

      <h2 id="gone">When a player is hidden, deleted or says no</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">What happens</th>
            <th scope="col">Scores on Steam</th>
            <th scope="col">The SteamID in your copy</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>The player says no, or removes the Steam sign-in</td>
            <td>Your copy asks Steam to remove them</td>
            <td>Deleted, and kept for up to 2 days only to ask Steam</td>
          </tr>
          <tr>
            <td>The player is deleted</td>
            <td>Your copy asks Steam to remove them</td>
            <td>Deleted, and kept for up to 2 days only to ask Steam</td>
          </tr>
          <tr>
            <td>You hide the player, or they hide themselves</td>
            <td>Your copy asks Steam to remove them, and sends them again when the player is shown</td>
            <td>Kept</td>
          </tr>
          <tr>
            <td>You <a href="/docs/players#restrict">restrict the player</a></td>
            <td>They stay, and nothing new is sent</td>
            <td>Kept</td>
          </tr>
          <tr>
            <td>You disconnect the app, or delete it or the studio</td>
            <td>You choose: ask Steam to remove them first, or leave them there</td>
            <td>Deleted, after up to 2 days if you choose to ask Steam</td>
          </tr>
          <tr>
            <td>You delete your account, and your studio goes with it</td>
            <td>They stay. Disconnect the app first if you want them removed</td>
            <td>Deleted</td>
          </tr>
        </tbody>
      </table>
      <p>
        If you delete an app or a studio and choose to ask Steam, it closes right away. Its players and scores are deleted once Steam has answered, or after about 2 days if it doesn't.
      </p>
      <p>
        If a player says no or is deleted, your copy also keeps a code made from their SteamID until the next day, with the number of calls. Without it, someone could switch back and forth to use up the calls of everyone else.
      </p>
      <p>
        A player that you hid from everyone but themselves still sees their own rank in your game. On Steam they can see that their score is gone.
      </p>

      <h2 id="deleted-accounts">When someone deletes their Steam account</h2>
      <p>
        Valve keeps a list of deleted accounts, so that developers can delete what they have too. Your copy asks for it once a day, for every studio with a publisher key, even if you don't send scores to Steam. If Steam was the player's only way into your game, they're deleted in every live app of the studio. Test apps are left out, so reset yours if you signed in there with a real Steam account. The <code>player.deleted</code> <a href="/docs/webhooks">webhook</a> then has the cause <code>steam</code>.
      </p>
      <p>
        Players with another sign-in or an id of your own stay, and only lose the Steam sign-in and the SteamID. Players who have a passkey or a recovery code besides Steam stay too, and so does a player you've restricted. For them, only the SteamID goes. Your copy doesn't ask Steam to remove the scores of a deleted account, because it would have to keep the SteamID for that.
      </p>

      <h2 id="cannot">What it can't promise</h2>
      <ul className="points">
        <li>Your copy can ask Steam to remove a score, but it can't make sure that Steam does. If there's no yes within 2 days, it stops asking and tells the owners how many scores that were, unless you deleted the app or the studio. The SteamID is deleted then too, unless the player is still linked. You can remove them in Steamworks.</li>
        <li>An achievement that was unlocked on Steam stays unlocked, even if the player says no or is deleted.</li>
        <li>If a game sends its scores without a server, a player can fake one, and it ends up on Steam too. Trusted writes don't help against that. <a href="/docs/no-server">Limits on the board</a> do, up to a point.</li>
        <li>It only goes one way. Scores that are already on Steam don't come back to your board.</li>
        <li>Boards that reset by day, week or month aren't sent, because a Steam leaderboard doesn't reset.</li>
      </ul>

      <h2 id="try">Try it with your own Steam app before you release</h2>
      <p>
        We built this from Valve's public documentation and haven't run it against Steam yet. Valve's pages don't show what these calls answer, so test every step below before your players see it.
      </p>
      <ol className="steps">
        <li>
          <p>Create a second leaderboard in Steamworks just for this, and pick it for your board.</p>
        </li>
        <li>
          <p>Sign in to your game with a real Steam account, say yes, and send a score. Check that it shows up on Steam and that the achievement unlocks.</p>
        </li>
        <li>
          <p>Turn the switch off and check that the score is gone. If something didn't arrive, the app's settings show how many players are waiting or failed, and your agent sees the same counts. Neither shows a SteamID.</p>
        </li>
        <li>
          <p>
            Pick the real leaderboard. The test scores stay on the other one, and you can delete it in Steamworks. If you see <Err of="steam_refused" />, Steam didn't take your publisher key.
          </p>
        </li>
      </ol>
    </>
  ),
};
