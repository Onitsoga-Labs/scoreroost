/*
 * Every sentence of the sign-in page (worker/play-page.ts), by its name. A developer can replace each one with `page.words`, and the docs show this list.
 * {game} and {developer} are filled on every line. The others work where the default has them.
 */
const SCREENS = {
  // The first screen.
  title: "Sign in to {game}",
  with_google: "Continue with Google",
  with_apple: "Continue with Apple",
  with_email: "Continue with email",
  with_code: "Use a code from the game",
  with_code_why: "For players who sign in inside {game}.",
  inside: "You sign in to {game} inside the game. To use your account here, open the game, choose “Get a code”, and type it below.",
  lost_game: "No longer have the game? The contact for {game} is at the bottom of this page.",
  lost_game_write: "No longer have the game? Write to {developer}.", // In place of it while the page has no contact.
  test_note: "This is a test app. Type a made-up name to sign in. No email is sent.",
  test_label: "Made-up name",
  // A code by email.
  email_title: "Sign in with email",
  email_label: "Email address",
  email_why: "It’s used to send you a code. {game} doesn’t store it, but the mail service keeps it in a log for about a month.",
  email_send: "Send code",
  code_title: "Check your email",
  code_label: "Code from the email",
  code_other: "Use another address",
  code_most: "One address gets up to 3 codes an hour.",
  // A code that the game shows.
  typed_title: "Use a code from the game",
  typed_how: "Open {game}, choose “Get a code”, and type it here.",
  typed_label: "Code from the game",
  next: "Continue",
  back: "Back",
  // The nickname.
  name_title: "Choose a nickname",
  name_hint: "Choose a nickname, not your real name. Other players can see it.",
  name_label: "Nickname",
  name_free: "These are free:",
  name_save: "Save",
  name_skip: "Skip",
  // The end: back to the game, or a code to type there.
  done_title: "You’re signed in",
  done_how: "The game takes over from here. You can close this page once it does.",
  show_title: "Your code for {game}",
  show_how: "Open {game} on your device and type this code there.",
  show_warning: "Only type this in {game}. Never tell it to anyone.",
  // The account.
  account_open: "Your account",
  account_title: "Your account in {game}",
  account_change: "Change nickname",
  account_ways: "You sign in with",
  account_code: "Get a code for another device",
  account_delete: "Delete my account",
  account_close: "Close this page when you’re done. That signs you out here.",
  // The deletion.
  delete_title: "Delete your account in {game}",
  delete_prove: "First, show that the account is yours.",
  delete_what: "This deletes your nickname, scores, progress, saves, friends and the levels you shared in {game} by {developer}. You can’t undo it.",
  delete_only: "Only your account in {game} is deleted. Accounts in other games stay.",
  delete_bought: "If you bought something, a code made from the purchase stays for up to 180 days, or 400 days after a refund. It doesn’t have your player ID.", // Only in an app that has products or counts purchases.
  delete_backups: "Backups can hold older data for up to 30 days more. It can be longer if a new backup can't be made or a restore hasn't finished.",
  delete_inside: "You can also delete your account inside {game}, if it has a button for that.", // While the app takes no code from the game.
  delete_sure: "Delete account",
  delete_keep: "Keep account",
  deleted_title: "Deleted",
  deleted_what: "{game} has no account for this sign-in any more. If you also play with another sign-in, do the same with that one.",
  deleted_apple: "If you used Apple to sign in, you can remove {game} there too. Open your Apple Account, then Sign-In & Security, then Sign in with Apple.",
  deleted_apple_link: "Open your Apple Account",
  // Every screen.
  privacy: "Privacy notice",
  contact: "Contact",
  wait: "One moment",
  start_again: "Start again",
  failed_title: "That didn’t work",
  closed_title: "This page is closed",
  no_script: "This page needs JavaScript. Turn it on, then load the page again.",
};

/** What public/play.js says when something happens. It gets these with the page. */
export const PLAY_SAID = {
  code_sent: "If the address is right, a code is on its way. It works for one hour. Nothing there? Look in your spam folder.",
  code_sent_delete: "If this address has an account in {game}, a code is on its way. It works for one hour. Nothing there? Look in your spam folder.",
  code_wait: "Send again in {seconds} s",
  code_again: "Send again",
  code_making: "Preparing your code",
  back_to: "Go back to {game} ({place})",
  place_app: "the app on this device",
  place_computer: "the game on this computer",
  show_until: "It works once, until {time}.",
  account_name: "Your nickname is {name}.",
  account_no_name: "You have no nickname.",
  account_waits: "Your new nickname {name} is being checked, and shows after that.",
  account_refused: "The nickname {name} was refused. Choose another one.",
  way_email: "Email",
  // A sign-in that came to nothing.
  stopped: "You didn’t finish the sign-in, so nothing was changed.",
  too_slow: "That took too long. Start again.",
  not_ours: "This answer doesn’t belong to a sign-in on this page. Start again.",
  nothing_open: "No sign-in is open here. Go back to your game and start again.",
  provider_no: "The sign-in didn’t work. Try again, or choose another way.",
  way_off: "This way to sign in doesn’t work in {game} right now. Choose another one.",
  signed_out: "You’re signed out. Start again.",
  wrong_back: "Something in the settings of {game} is wrong, so this page can’t send you back. Please tell {developer}. Your account is fine.",
  // A field.
  bad_address: "This isn’t a whole email address. Check it, then try again.",
  throwaway: "This address is from a service for throwaway email. Use another one.",
  bad_test_name: "Use up to 32 letters, digits, - and _.",
  wrong_code: "This code is wrong, too old or was used already. Check it, or ask for a new one.",
  wrong_game_code: "This code is wrong, too old or was used already. Get a new one in the game.",
  name_length: "This nickname is too short or too long.",
  name_characters: "Something in this nickname doesn’t work here. Use letters and digits of one alphabet.",
  name_digits: "This nickname has too many digits.",
  name_word: "This nickname can’t be used here. Choose another one.",
  name_taken: "Someone else has this nickname or a very similar one.",
  name_soon: "You can choose a new nickname from {date}.",
  name_off: "You can’t choose a nickname right now.",
  // A wait.
  too_many: "Too many tries. Try again at {time}.",
  mail_full: "New players can get a code again at {time}. If you have played before, you may still get one.",
  mail_off: "{game} can’t send codes right now. Choose another way, or write to {developer}.",
  full: "{game} takes no new players right now. Try again at {time}.",
  rest: "{game} takes a rest. Try again at {time}.",
  closed: "{game} is closed right now. Try again later.",
  over: "{game} has ended here.",
  page_off: "{game} has no sign-in page right now.",
  no_net: "No connection. Check your internet, then try again.",
  failed: "Something went wrong. Try again in a minute.",
};

export const PLAY_WORDS = { ...SCREENS, ...PLAY_SAID };
export type PlayWord = keyof typeof PLAY_WORDS;
