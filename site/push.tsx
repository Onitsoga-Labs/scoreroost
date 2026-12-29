import { PART_SHARES, USUAL_MESSAGES } from "../worker/app-object/made";
import { needLine, noticeOf } from "../worker/consent";
import { CANNOT } from "../worker/guide";
import { USUAL, USUAL_PUSH } from "../worker/messages";
import { ONLINE, PUSH_AT_ONCE } from "../worker/numbers";
import { APP } from "../worker/reference";
import { Err, ForAdults, Ref, Stores } from "./features";
import { Code, Json, type Page, T, sample } from "./layout";

const setup = JSON.parse(sample("push", 0, "json")) as { messages: { templates: { key: string }[]; push: object } };
const PUBLIC = `${APP}/v1/public/PUBLIC_KEY`;

const MANIFEST = `<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

<!-- This one goes inside <application>. -->
<meta-data android:name="firebase_messaging_auto_init_enabled" android:value="false" />
`;

export const KOTLIN = `import android.Manifest
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import com.google.firebase.messaging.FirebaseMessaging
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.TimeZone
import kotlin.concurrent.thread
import org.json.JSONObject

private const val GAME = "${PUBLIC}"
private const val PROJECT = "my-game-1234" // The ID of your Firebase project.

class GameActivity : ComponentActivity() {
  private var news = false
  private val saved by lazy { getSharedPreferences("push", MODE_PRIVATE) }
  private val phoneAsks = registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
    if (allowed) turnOn()
  }

  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    if (saved.getBoolean("noWaits", false)) thread { sendNo() }
    else if (saved.getBoolean("on", false)) thread { keepPush() } // At each start, because the address can change.
  }

  // Call it from the button of your own question, after the player said yes. "alsoNews" is the answer to the second one.
  fun playerSaidYes(alsoNews: Boolean) {
    news = alsoNews
    if (Build.VERSION.SDK_INT >= 33) phoneAsks.launch(Manifest.permission.POST_NOTIFICATIONS) else turnOn()
  }

  // The switch in your settings.
  fun playerSaidNo() {
    saved.edit().putBoolean("on", false).putBoolean("noWaits", true).apply()
    thread { sendNo() }
  }

  // Without a network the no waits, and the next start sends it again.
  private fun sendNo() {
    if (put("/push", JSONObject().put("push", false))) saved.edit().putBoolean("noWaits", false).apply()
  }

  private fun turnOn() {
    saved.edit().putBoolean("noWaits", false).apply()
    sendDevice {
      saved.edit().putBoolean("on", true).apply()
      put("/push", JSONObject().put("news", news))
    }
  }

  // A device counts as a yes. So it goes out again only while this player's yes stands:
  // they may have said no somewhere else, or another player signed in here.
  private fun keepPush() {
    val chosen = call("GET", "/push") ?: return // No network. The next start tries again.
    if (chosen.optBoolean("push", false)) sendDevice() else saved.edit().putBoolean("on", false).apply()
  }

  private fun sendDevice(then: () -> Unit = {}) {
    FirebaseMessaging.getInstance().token.addOnSuccessListener { address ->
      val device = JSONObject()
        .put("yes", true)
        .put("channel", "fcm")
        .put("app", PROJECT)
        .put("address", address)
        .put("language", Locale.getDefault().toLanguageTag())
        .put("zone", TimeZone.getDefault().id)
      thread { if (put("/push/devices", device)) then() }
    }
  }

  private fun put(path: String, body: JSONObject) = call("PUT", path, body) != null

  private fun call(method: String, path: String, body: JSONObject? = null): JSONObject? {
    val secret = playerSecret() ?: return null
    val request = URL(GAME + path).openConnection() as HttpURLConnection
    return try {
      request.requestMethod = method
      request.setRequestProperty("Authorization", "Bearer " + secret)
      if (body != null) {
        request.doOutput = true
        request.setRequestProperty("Content-Type", "application/json")
        request.outputStream.use { it.write(body.toString().toByteArray()) }
      }
      Log.i("push", path + " answered " + request.responseCode)
      if (request.responseCode == 200) JSONObject(request.inputStream.bufferedReader().use { it.readText() }) else null
    } catch (error: IOException) {
      null
    } finally {
      request.disconnect()
    }
  }

  // The secret that your game keeps for this player.
  private fun playerSecret(): String? = TODO("Read it from where your game keeps it.")
}
`;

export const SWIFT = `import UIKit
import UserNotifications

let game = "${PUBLIC}"

// The secret that your game keeps for this player.
func playerSecret() -> String? { fatalError("Read it from where your game keeps it.") }

func call(_ method: String, _ path: String, _ body: [String: Any]? = nil) async -> [String: Any]? {
  guard let secret = playerSecret() else { return nil }
  var request = URLRequest(url: URL(string: game + path)!)
  request.httpMethod = method
  request.setValue("Bearer " + secret, forHTTPHeaderField: "Authorization")
  request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  if let body { request.httpBody = try? JSONSerialization.data(withJSONObject: body) }
  guard let (data, answer) = try? await URLSession.shared.data(for: request) else { return nil }
  guard (answer as? HTTPURLResponse)?.statusCode == 200 else { return nil }
  return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}

func put(_ path: String, _ body: [String: Any]) async -> Bool {
  await call("PUT", path, body) != nil
}

@MainActor enum Push {
  // The answer to the second question, until it is sent.
  static var news: Bool?

  // Call it from the button of your own question, after the player said yes. "alsoNews" is the answer to the second one.
  static func playerSaidYes(alsoNews: Bool) async {
    let center = UNUserNotificationCenter.current()
    guard (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true else { return }
    news = alsoNews
    UserDefaults.standard.set(false, forKey: "noWaits")
    UIApplication.shared.registerForRemoteNotifications()
  }

  // The switch in your settings.
  static func playerSaidNo() async {
    UserDefaults.standard.set(false, forKey: "push")
    UserDefaults.standard.set(true, forKey: "noWaits")
    await sendNo()
  }

  // Without a network the no waits, and the next start sends it again.
  static func sendNo() async {
    if await put("/push", ["push": false]) { UserDefaults.standard.set(false, forKey: "noWaits") }
  }

  // A device counts as a yes. So it goes out again only while this player's yes stands:
  // they may have said no somewhere else, or another player signed in here.
  static func keepPush() async {
    guard let chosen = await call("GET", "/push") else { return } // No network. The next start tries again.
    if chosen["push"] as? Bool == true {
      UIApplication.shared.registerForRemoteNotifications()
    } else {
      UserDefaults.standard.set(false, forKey: "push")
    }
  }

  static func sendDevice(_ token: Data) async {
    #if DEBUG
    let sandbox = true // A build from Xcode.
    #else
    let sandbox = false // TestFlight and the App Store.
    #endif
    let sent = await put("/push/devices", [
      "yes": true,
      "channel": "apns",
      "app": Bundle.main.bundleIdentifier!,
      "address": token.map { String(format: "%02x", $0) }.joined(),
      "sandbox": sandbox,
      "language": Locale.preferredLanguages.first ?? "en",
      "zone": TimeZone.current.identifier,
    ])
    guard sent else { return }
    UserDefaults.standard.set(true, forKey: "push")
    if let also = news, await put("/push", ["news": also]) { news = nil }
  }
}

class AppDelegate: NSObject, UIApplicationDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    // At each start, because the address can change.
    if UserDefaults.standard.bool(forKey: "noWaits") { Task { await Push.sendNo() } }
    else if UserDefaults.standard.bool(forKey: "push") { Task { await Push.keepPush() } }
    return true
  }

  func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
    Task { await Push.sendDevice(token) }
  }

  func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    print("Apple gave no address:", error.localizedDescription)
  }
}
`;

/** Push on phones and in browsers. The code for a web game and for a server is that of the guide for agents, and the other two were never built. */
export const push: Page = {
  path: "/docs/push",
  nav: "Push",
  title: "Push notifications for games: web, Android and iOS",
  description: "Ring a player's phone or browser when it's their turn or a streak ends soon. Free code for web, Android and iOS, with quiet hours and limits.",
  body: (
    <>
      <h1>Send push notifications to your players</h1>
      <p>
        <b>Steam has no push.</b> In a game on Steam, show the <a href="/docs/messages">inbox</a> when the game starts. While it's open, <a href="/docs/online">an open connection</a> brings each new message at once.
      </p>
      <p>
        On phones, Macs and in browsers, a <a href="/docs/messages">message or news</a> can also ring while your game is closed. For example, when it's the player's turn or when a streak ends soon. It works with or without a game server, and it's off by default.
      </p>
      <p>
        <b>No real push was ever sent with this.</b> We tested it against a stand-in, and never with Apple, Google or a real browser. We also don't know yet if Apple accepts the calls of a copy. <a href="#test">Test it</a> on your own devices before you offer it to players.
      </p>
      <ForAdults of="push" />

      <h2 id="ask">Ask the player twice</h2>
      <p>
        <T>{needLine("push")}</T>
      </p>
      <p>
        <T>{needLine("news_push")}</T>
      </p>
      <ol className="steps">
        <li>
          <p>
            Ask in your game first, when the player sees what it's good for, such as after their first move in a match. For example: “Can we send you push messages, such as when it's your turn?” Show the text below with it. Only after a yes, call the question of the phone or the browser.
          </p>
        </li>
        <li>
          <p>Then ask: “Also news and offers?” Never tick it before.</p>
        </li>
        <li>
          <p>Put a switch for each in your settings. A no has to be as easy as the yes was.</p>
        </li>
      </ol>
      <p>Add this to your privacy notice:</p>
      <Code what="Your privacy notice" prose>{noticeOf(["push", "news_push"]).join("\n\n")}</Code>

      <h2 id="on">Turn it on</h2>
      <ol className="steps">
        <li>
          <p>
            Turn on <a href="/docs/messages">messages</a>, because every push is a message or news.
          </p>
        </li>
        <li>
          <p>
            Add a key in the settings of your studio, under “Push keys”. The table says which one. It's stored encrypted, and no page shows it again.
          </p>
        </li>
        <li>
          <p>
            Open Push in your app and turn it on, or use <Ref id="save-setup">the setup</Ref>. It takes an owner or an admin of the studio. A coding agent can do it only if you let it <a href="/docs/mcp#permissions">manage everything</a>. Your copy tells it to ask you first, but can't check that it did.
          </p>
          <Json what="In the body of POST /v1/setup">{setup}</Json>
        </li>
      </ol>
      <table>
        <thead>
          <tr>
            <th scope="col">Where it rings</th>
            <th scope="col">Key of your studio</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>iPhone, iPad and Mac</td>
            <td>
              A push key (.p8) from your <a href="https://developer.apple.com/account/resources/authkeys/list">Apple developer account</a>, with its key ID, your team ID and the bundle IDs. You need a paid membership.
            </td>
          </tr>
          <tr>
            <td>Android</td>
            <td>
              The JSON file of a service account in your <a href="https://firebase.google.com/docs/cloud-messaging/auth-server">Firebase project</a>.
            </td>
          </tr>
          <tr>
            <td>Browsers</td>
            <td>
              None. Your copy makes one when you turn on <code>web</code>.
            </td>
          </tr>
        </tbody>
      </table>
      <dl className="fields">
        <div>
          <dt><code>quiet</code></dt>
          <dd>Nothing rings between these two times, by each player's own clock. Without it, that's {USUAL_PUSH.quiet.from} to {USUAL_PUSH.quiet.to}. <code>null</code> turns quiet hours off.</dd>
        </div>
        <div>
          <dt><code>a_day</code></dt>
          <dd>How often one player can hear something in a day, 1 to 10. Without it, that's {USUAL_PUSH.a_day}.</dd>
        </div>
        <div>
          <dt><code>awaited_a_day</code></dt>
          <dd>The same for what somebody waits for, such as a turn or an invite, 1 to 50. It counts apart. Without it, that's {USUAL_PUSH.awaited_a_day}.</dd>
        </div>
        <div>
          <dt><code>news_a_day</code></dt>
          <dd>How many news with push your whole app can send in a day, 1 to 3. Without it, that's {USUAL_PUSH.news_a_day}.</dd>
        </div>
        <div>
          <dt><code>web</code></dt>
          <dd>Whether browsers ring too. It's off without it. If you turn it off again, browsers stop ringing, and their addresses are deleted 90 days after they were last seen.</dd>
        </div>
        <div>
          <dt><code>web_open</code></dt>
          <dd>The page that a press in a browser opens.</dd>
        </div>
      </dl>
      <p>
        If you turn push off with <code>"push": null</code>, every player's devices are deleted. When you turn it on again, each game has to send them again.
      </p>

      <h2 id="web">A web game</h2>
      <p>
        Copy <a href="/push-worker.js">push-worker.js</a> to the root of your website. It shows each push and opens your game on a press. Then add this below the code for <a href="/docs/no-server">scores without a server</a>, because it uses its <code>call</code> and <code>state</code>:
      </p>
      <Code what="Your game">{sample("push", 0)}</Code>
      <ul className="points">
        <li>Call <code>turnPushOn</code> from the button of your question, because browsers show theirs only after a press. After a no there, your game can't ask again. Tell the player where the browser's settings are.</li>
        <li>Call <code>keepPush</code> when your game starts. A device that wasn't seen for 90 days is deleted.</li>
        <li>On an iPhone or iPad, it needs iOS 16.4 or later, and players have to put the game on their home screen first.</li>
      </ul>

      <h2 id="android">An Android game</h2>
      <p>
        <a href="https://firebase.google.com/docs/android/setup">Add Firebase to your app</a> with the package <code>firebase-messaging</code>, and add these lines to the manifest. The last one keeps Firebase from making an address before the player said yes.
      </p>
      <Code what="AndroidManifest.xml">{MANIFEST}</Code>
      <p>
        This activity asks, sends the device and stops it again. We haven't built it in Android Studio, so try it on a phone first. Fill in <code>playerSecret</code> and your project.
      </p>
      <Code what="GameActivity.kt, in Kotlin">{KOTLIN}</Code>
      <p>
        While your game is open, Android shows nothing by itself, so read the inbox. A press on a push opens your game, with <code>kind</code> in the extras of its intent, and <code>news</code> with the number of a news. A <code>group</code> of a message is the ID of a notification channel. Create that channel in your app first.
      </p>
      <p>
        The channel decides if a push makes a sound or slides down over the screen. Without a <code>group</code>, or with a channel that your app never created, Android uses the default channel, and the push can arrive silently. Give a channel high importance if its pushes should slide down. Your app can't raise that later, only the player can, so for a higher importance you need a channel with a new ID.
      </p>

      <h2 id="apple">An iPhone, iPad or Mac app</h2>
      <p>
        In Xcode, add the capability <a href="https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns">Push Notifications</a> to your app. This code asks, sends the device and stops it again. We haven't built it in Xcode, so try it on a phone first. Fill in <code>playerSecret</code>.
      </p>
      <Code what="iPhone and iPad, in Swift">{SWIFT}</Code>
      <ul className="points">
        <li>In a SwiftUI app, add <code>@UIApplicationDelegateAdaptor(AppDelegate.self) var delegate</code> to your <code>App</code>.</li>
        <li>On a Mac, import <code>AppKit</code>, and write <code>NSApplication</code> and <code>NSApplicationDelegate</code> in place of the two names with <code>UI</code>. The start is then <code>applicationDidFinishLaunching</code>.</li>
        <li><code>sandbox</code> has to be right. Apple has one address for builds from Xcode and another one for TestFlight and the App Store, and a wrong one removes the device.</li>
        <li>If Apple doesn't accept the calls of your copy, add Firebase to the iOS app and use <code>fcm</code> there too. Firebase then needs your key from Apple.</li>
      </ul>

      <h2 id="server">A game with a server</h2>
      <p>
        Your game gets the address from the phone and gives it to your server. <Ref id="add-device">Add it there</Ref> with the player's id. The fields are those of the code above.
      </p>
      <Code what="Your server, in JavaScript">{sample("push", 1)}</Code>
      <p>
        At each start of the game, read what the player chose, and send the device again only if <code>push</code> is <code>true</code>. If somebody else signs in on the same device, ask them, and then add it for them. It then stops ringing for the first player.
      </p>

      <h2 id="ring">Ring</h2>
      <p>
        A text in <a href="/docs/messages#templates"><code>templates</code></a> rings if <code>push</code> is in its <code>to</code>, as in the setup above. You can also choose it in the app, under Messages. Your server can ring one player or a few:
      </p>
      <Code what="Your server, in JavaScript">{sample("push", 2)}</Code>
      <ul className="points">
        <li>For a text that you write in the call, send <code>"push": true</code> instead of <code>template</code>.</li>
        <li><code>"awaited": true</code> goes out first and at once, but never in quiet hours. Everything else goes out in steps of 5 minutes. <code>at</code> makes it ring later, up to 30 days from now.</li>
        <li>With a template, <code>data</code> in the call is for this one message, such as a room code. The push has it in <code>data</code>, together with the template's own. If a push gets too long, all of <code>data</code> is left out before the text is cut, so keep it short.</li>
        <li>A text with only <code>push</code> in its <code>to</code> isn't shown to a player who has the game open. Add <code>inbox</code> if they should see it.</li>
        <li>Nothing for one player rings while their game is connected for <a href="/docs/online">messages or online status</a>. Close that connection when your game goes to the background. If the phone cuts it off first, the game counts as open for up to {ONLINE.late} seconds more.</li>
        <li>In the answer, <code>ringing</code> says for how many players it rings now. Look at it before you tell someone that a friend's phone is ringing: <code>sent</code> also counts players without a device or a yes to push.</li>
        <li>A newer message with the same <code>key</code> replaces the older one.</li>
        <li>If several texts are due for a player at the same time, only one rings: a text that your server wrote in the call, or else the one that comes first in <code>templates</code>. Put the most important ones at the top.</li>
        <li><code>"sound": false</code> in a message or a text rings without a sound. On Android, the notification channel in your game decides that.</li>
        <li>The same text rings again for a player after {USUAL.every_hours} hours at the earliest. What somebody waits for has no such wait, such as a turn or a message with <code>awaited</code>. Change both with <code>every_hours</code>.</li>
        <li><code>come_back</code> rings after a player hasn't played for <code>after_days</code>, {USUAL.after_days} without it. It only goes out as a push.</li>
      </ul>
      <h3 id="news">News</h3>
      <p>
        <Ref id="publish-news">News</Ref> rings if you add <code>push</code>. <code>{"{}"}</code> rings when it starts, <code>at</code> at a set time, and <code>local</code>, such as <code>2027-01-10T18:00</code>, at that hour of each player's own clock. With <code>"shown": false</code> it only rings and isn't in the inbox. You can also choose this when you write news in the app, and it says how many devices can ring before you publish. Only an owner or an admin can publish news that rings.
      </p>
      <p>
        News rings once. It rings only for players who said yes to news, and so do <code>come_back</code>, <code>board.starts</code>, <code>board.ends</code>, <code>sale.ends</code> and the reminder before a tournament starts (<code>tournament</code> with <code>soon</code>).
      </p>
      <h3 id="stores">Push in the App Store</h3>
      <Stores of="push" />
      <h3 id="private">Keep private things out</h3>
      <p>
        A push shows on a locked phone, and Apple and Google can read it. In a text with <code>{"{friend}"}</code>, add <code>friend</code> with words such as “A friend”. Apple and Google get those words. A push in a browser is encrypted and shows the name, also on a locked screen.
      </p>
      <p>
        They can read <code>data</code> too. A page, a room code or the number of a match is fine. Never put a name, a player's id or something that a player wrote in it.
      </p>

      <h2 id="test">Test it</h2>
      <p>
        Say yes in your own game, then ring yourself. Use the page Push in your app, or your server:
      </p>
      <Code what="Your server, in JavaScript">{sample("push", 3)}</Code>
      <ul className="points">
        <li><code>sent</code> means that Apple, Google or the browser's maker took it. Only the device shows if it rang.</li>
        <li>An empty list means that the player didn't say yes or has no device.</li>
        <li><code>no_key</code> means that your studio has no key for that app. <Ref id="test-push">The reference</Ref> has the other reasons.</li>
        <li>An app can send 20 tests an hour. After that you get <Err of="slow_down" />.</li>
      </ul>

      <h2 id="counts">See what rang</h2>
      <p>
        The page Push shows for the last 30 days how many devices a push was sent to, how many failed, how many messages were held back and how many were opened. <Ref id="push-stats">Your server can read it too</Ref>. It never says who got one.
      </p>
      <p>
        <Ref id="push-opened">Report an open</Ref> only for a player who said yes to <a href="/docs/privacy#ask">being counted</a>. <code>push-worker.js</code> doesn't report any.
      </p>

      <h2 id="cost">Limits and cost</h2>
      <ul className="points">
        <li>A player can have 5 devices, and a guest that your game created 2. A new one replaces the one that wasn't seen for the longest time.</li>
        <li>Your copy writes about 4 to 6 rows for each player that it rings. Together with messages, that's up to {PART_SHARES.messages.server}% of <a href="/docs/cost#a-day">what your app may write in a day</a>. Texts that nobody waits for stop ringing after {USUAL_MESSAGES}% of that part, until midnight UTC. The rest is for turns, invites and messages with <code>awaited</code>.</li>
        <li>Each device is one call from your copy to Apple, Google or the browser's maker. It makes {PUSH_AT_ONCE} at the same time, so a text for many players takes a while. If each answer takes 0.15 seconds, 6,000 devices take about {Math.ceil((6000 * 0.15) / PUSH_AT_ONCE / 60)} minutes on Cloudflare's paid plan, and longer on the free one. Give such a text an <code>ends</code> some hours away.</li>
      </ul>

      <h2 id="limits">What's not supported</h2>
      <ul className="points">
        {CANNOT.push.map((line) => (
          <li key={line}>
            <T>{line}</T>
          </li>
        ))}
      </ul>
    </>
  ),
};
