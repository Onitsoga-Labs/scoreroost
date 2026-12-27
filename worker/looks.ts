/** How a thing of an app looks: its icon, its banner and the short text under its title. Small and without the list of drawings, because the pages, the embed and the docs share it. */

/** The drawing of each kind that has no icon of its own. A rule is not here: players never see one. */
export const DEFAULT_ICONS = { board: "ranking", goal: "medal", streak: "flame", currency: "coins", counter: "gauge", league: "shield-star", item: "treasure-chest", tournament: "trophy" } as const;
export type Thing = keyof typeof DEFAULT_ICONS;
export type Looks = { description: string | null; icon: string | null; banner: string | null };
/** For each app, icons and banners together, apart from its logo. So one app holds 30 MB at most: worker/pictures.ts has the size of each. */
export const MOST_PICTURES = 100;
export const PLAIN: Looks = { description: null, icon: null, banner: null };

/** Our own drawings for a logo, in src/logos. 'own:3' is the fourth one for ever, so a new one goes to the end. */
export const OWN = ["feather", "moon-stars", "leaf", "acorn", "mountains", "campfire", "planet", "fish", "butterfly", "flower-lotus", "paw-print", "lightning"];

/** `picture:<id>` in a setup is an uploaded picture. */
export const pictureIn = (named: string | null) => (named?.startsWith("picture:") ? named.slice("picture:".length) : null);
/** The uploaded pictures of a thing, each with its kind, because a banner is no icon. */
export const picturesOn = ({ icon = null, banner = null }: Partial<Looks>) => Object.entries({ icon, banner }).flatMap(([kind, named]) => (pictureIn(named) === null ? [] : [`${kind} ${pictureIn(named)}`]));

/** The ready looks of a frame: worker/embed.ts. A color that the developer gives stands in place of one of these. */
export const LOOKS = {
  dark: { bg: "150f0c", text: "f2eee7", accent: "7adfda" }, // The nest, the ink and the egg of src/style.css.
  light: { bg: "f2eee7", text: "150f0c", accent: "0c4649" },
} as const;
/** The parts of a player's own progress that a frame can show, in the order in which it shows them. */
export const SHOWS = ["streaks", "levels", "achievements", "quests"] as const;
/** The lines for the page around our frames. public/embed.js sends a height as a bare number. A frame works without them, and scrolls. */
export const GROW = (origin: string) => `<script>
  // Gives each ScoreRoost frame the height that it asks for.
  addEventListener("message", ({ origin, source, data }) => {
    if (origin !== "${origin}" || !Number.isInteger(data)) return;
    for (const frame of document.querySelectorAll("iframe")) if (frame.contentWindow === source) frame.height = data;
  });
</script>`;

/** An icon as our own pages draw it: the name of a drawing, or the path of a picture. */
export const iconPath = (icon: string | null, kind: Thing) => {
  const picture = pictureIn(icon);
  return picture === null ? (icon ?? DEFAULT_ICONS[kind]) : `/picture/${picture}`;
};
/** The address of a drawing, which stays for ever: scripts/site.tsx puts the files there. */
export const drawingAt = (origin: string, name: string) => `${origin}/icons/${name}.svg`;
/** What every read says of a thing: its text, and full addresses that a game can load from anywhere. */
export const looksOf = (origin: string, kind: Thing, { description, icon, banner }: Looks) => ({
  description,
  icon: pictureIn(icon) === null ? drawingAt(origin, icon ?? DEFAULT_ICONS[kind]) : `${origin}/picture/${pictureIn(icon)}`,
  banner: banner === null ? null : `${origin}/picture/${pictureIn(banner)}`,
});
/** The way back, for our own pages and the embed: the name of the drawing, or the path of the picture. */
export const iconIn = (address: string) => /\/icons\/([\w-]+)\.svg$/.exec(address)?.[1] ?? address.replace(/^https?:\/\/[^/]+/, "");

/** The same in plain sentences, for the answer to a save. Nothing for a thing that has none of it. */
export const looksInWords = ({ description, icon, banner }: Looks) => [
  description === null ? "" : `Players see this description: "${description}"`,
  icon === null ? "" : pictureIn(icon) === null ? `Its icon is \`${icon}\` from our set.` : "Its icon is a picture you uploaded.",
  banner === null ? "" : "It has a banner.",
];
