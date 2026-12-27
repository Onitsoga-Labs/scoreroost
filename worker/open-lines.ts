/*
 * The code that a game adds so that its opens are counted, for the guide, the docs and the app, so that all three show the same. `at` is our address.
 * Each sends nothing before a yes: worker/consent.ts says why, and test/consent.test.ts runs the web code.
 */

/** What stands in the page of a web game. `open` is called with the answer, by the question below or by the consent tool that the game has already. */
const web = (at: string, key: string, unique: boolean) => `const OPENS = "${at}/v1/public/${key}/opens?platform=web"; // Ask players first: /docs/privacy.
const COUNTED = "my-game counted"; // Use the name of your game: two games on one website share this storage.
const UNIQUE = ${unique}; // true only when unique visitors are on in the app and your question names them.
let sent = false;

/** Call it with true after a yes, and at each start while that yes is kept. Call it with false after a no. */
function countOpen(yes) {
  const saidNo = navigator.doNotTrack === "1" || navigator.globalPrivacyControl;
  let first = "";
  try {
    if (yes !== true || saidNo || !UNIQUE) localStorage.removeItem(COUNTED);
    else if (window === top) {
      const [today, last] = [new Date().toISOString().slice(0, 10), localStorage.getItem(COUNTED)];
      localStorage.setItem(COUNTED, today); // Before it is sent: rather counted too little than twice.
      if (last !== today) first = last?.slice(0, 7) === today.slice(0, 7) ? "&first=day" : "&first=month";
    }
  } catch {} // No storage: only the open counts.
  if (yes !== true || saidNo || sent) return;
  sent = true;
  fetch(OPENS + first, { method: "POST", keepalive: true }).catch(() => {});
}`;

const question = (unique: boolean) => `<section id="count-me" aria-labelledby="count-me-title" tabindex="-1" hidden>
  <h2 id="count-me-title">${unique ? "May we count you?" : "May we count when you open this game?"}</h2>
  <p>If you say yes, we count each time the game is opened, with your country and whether it's the web or an app. ${
    unique ? "Your browser remembers the last day it was counted, so that we know how many different people open the game. " : ""
  }We don't store who you are. The game works the same if you say no.</p>
  <button type="button" data-answer="yes">Yes</button>
  <button type="button" data-answer="no">No</button>
</section>
<button type="button" id="count-me-change" hidden>Change your answer about counting</button>`;

const answers = (words: number) => `const ANSWER = "my-game may-count";
const WORDS = ${words}; // Raise it when you change the question. Then everybody is asked again.
const HALF_A_YEAR = 182 * 86_400_000;
const [box, change] = ["count-me", "count-me-change"].map((id) => document.getElementById(id));

function ask(answer) {
  box.hidden = !!answer;
  change.hidden = !answer;
}
function start() {
  let answer;
  try {
    answer = JSON.parse(localStorage.getItem(ANSWER));
  } catch {}
  if (!answer || answer.words !== WORDS || !(Date.now() - Date.parse(answer.at) < HALF_A_YEAR)) answer = undefined;
  if (navigator.doNotTrack === "1" || navigator.globalPrivacyControl) {
    answer = undefined;
    box.hidden = change.hidden = true; // This browser said no already.
  } else ask(answer);
  if (!answer) try { localStorage.removeItem(ANSWER); } catch {}
  countOpen(answer?.yes === true);
}
for (const button of box.querySelectorAll("button"))
  button.onclick = () => {
    const yes = button.dataset.answer === "yes";
    try {
      localStorage.setItem(ANSWER, JSON.stringify({ yes, at: new Date().toISOString().slice(0, 10), words: WORDS }));
    } catch {} // Not kept: it asks again next time.
    ask({ yes });
    countOpen(yes);
  };
change.onclick = () => {
  ask();
  box.focus(); // The question itself, so that yes and no are equally far.
};
start();`;

/** The question for a web game without a consent tool: the elements, and the code after `web`. `unique` also names unique visitors. */
export const askFirst = (unique = false) => ({ html: question(unique), js: answers(unique ? 2 : 1) });

export const openLines = (at: string, key: string, unique = false) => ({
  web: web(at, key, unique),
  unity: `const string Answer = "count_me", At = "count_me_at"; // Answer: 1 is yes, 2 is no. 0: not asked yet.
const int Words = 1; // Raise it when you change the question. Then everybody is asked again.

// Call it when the game starts. True: show your question.
public bool HasToAsk() {
    bool old = !System.DateTime.TryParse(PlayerPrefs.GetString(At, ""), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var at)
        || (System.DateTime.UtcNow.Date - at).TotalDays >= 182 || PlayerPrefs.GetInt("count_me_words", 0) != Words;
    if (old) { PlayerPrefs.DeleteKey(Answer); PlayerPrefs.DeleteKey(At); }
    CountOpen();
    return old;
}

// Call it with the player's answer, and again when they change it in the settings.
public void Answered(bool yes) {
    PlayerPrefs.SetInt(Answer, yes ? 1 : 2);
    PlayerPrefs.SetInt("count_me_words", Words);
    PlayerPrefs.SetString(At, System.DateTime.UtcNow.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
    PlayerPrefs.Save();
    CountOpen();
}

bool sent;
void CountOpen() {
    if (sent || PlayerPrefs.GetInt(Answer, 0) != 1) return;
    sent = true;
    new UnityEngine.Networking.UnityWebRequest("${at}/v1/public/${key}/opens?platform=android", "POST").SendWebRequest();
}`,
  godot: `const ANSWERS := "user://count_me.cfg"
const WORDS := 1 # Raise it when you change the question. Then everybody is asked again.
var sent := false

# Call it when the game starts. True: show your question.
func has_to_ask() -> bool:
	var kept := ConfigFile.new()
	kept.load(ANSWERS)
	var age: float = Time.get_unix_time_from_system() - float(kept.get_value("count_me", "at", 0))
	if kept.get_value("count_me", "words", 0) != WORDS or age >= 182 * 86400:
		DirAccess.remove_absolute(ANSWERS)
		return true
	if kept.get_value("count_me", "yes", false):
		count_open()
	return false

# Call it with the player's answer, and again when they change it in the settings.
func answered(yes: bool) -> void:
	var kept := ConfigFile.new()
	kept.set_value("count_me", "yes", yes)
	kept.set_value("count_me", "words", WORDS)
	kept.set_value("count_me", "at", Time.get_unix_time_from_system())
	kept.save(ANSWERS)
	if yes:
		count_open()

func count_open() -> void:
	if sent:
		return
	sent = true
	var opens := HTTPRequest.new()
	add_child(opens)
	opens.request("${at}/v1/public/${key}/opens?platform=windows", [], HTTPClient.METHOD_POST)`,
  server: `fetch("${at}/v1/opens", { method: "POST", headers: { Authorization: \`Bearer \${process.env.SCOREROOST_KEY}\`, "Content-Type": "application/json" }, body: JSON.stringify({ platform: "ios", country: "PT" }) }).catch(() => {});`,
});
