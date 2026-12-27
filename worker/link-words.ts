/* Every sentence of the page of an invite link (worker/link-page.ts). {game} is the name of the app, and {platform} one of its platforms. */
export const LINK_WORDS = {
  title: "Play {game}",
  invites: "A friend invites you to play {game}",
  open: "Open the game",
  web: "Play in the browser",
  store: "Get it for {platform}",
  code: "Your code",
  how: "Type this code in the game.",
  privacy: "Privacy notice",
  // In place of all that. The first one has the same words whatever is wrong, so that nobody learns which codes there were.
  gone_title: "This link doesn’t work",
  gone: "It may be wrong, ended or taken back. Ask your friend for a new one.",
  rest_title: "This page can’t open right now",
  too_many: "Too many people open it at the moment. Try again in a minute.",
  closed: "The game takes a break. Try again later.",
  over: "The game has ended.",
};
export type LinkWord = keyof typeof LINK_WORDS;
