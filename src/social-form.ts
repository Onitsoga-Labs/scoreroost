import type { BoardLine, GroupLine, Rewards, SocialSetup } from "../worker/contract";
import { GROUPS, INVITE_LINKS } from "../worker/numbers";

/* What the forms for invite links, groups and player cards hold, and what a save sends. No screen here, so a test holds it against the schemas of the Worker. */

type Choice = { value: string; about?: string }; // As in ui.tsx, which a test of the Worker cannot read.

const CODE = "ABCDEFGH";
const NAME = /^[A-Za-z0-9_-]{1,32}$/;
/** The schemes that do something else than open a game, as in worker/schemas.ts. */
const NO_GAME = /^(?:http|https|javascript|data|file|blob|vbscript|about|intent|view-source|sms|tel|mailto|ftp|smb|ssh|vnc|ms-.*|search.*):/;
const isPage = (text: string) => {
  const url = URL.canParse(text) ? new URL(text) : null;
  return url?.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password;
};

/** What is wrong with an address that a link leads to. `game`: it can also open the game by a scheme of its own. */
export function wrongPlace(text: string, game?: boolean) {
  const to = text.trim();
  if (!to) return undefined;
  if (to.length > 300) return "Use 300 characters or fewer.";
  if (to.split("{code}").length !== 2) return "Write {code} once, where the code goes.";
  const filled = to.replace("{code}", CODE);
  if (isPage(filled)) return new URL(filled).host.includes(CODE.toLowerCase()) ? "Write {code} after the name of the website, such as /join/{code}." : undefined;
  if (!game) return "Write the whole address, with https:// in front.";
  return /^[a-z][a-z0-9+.-]{2,30}:\/\/[^\s"'<>\\]+$/.test(to) && !NO_GAME.test(to) ? undefined : "Use an https address, or one of your game such as mygame://join/{code}.";
}
export const wrongAction = (text: string) => (!text.trim() || NAME.test(text.trim()) ? undefined : "Use 1 to 32 letters, numbers, _ or -, without spaces.");
const whole = (text: string, { least, most }: { least: number; most: number }) => /^\d+$/.test(text.trim()) && Number(text) >= least && Number(text) <= most;

/* ---- Invite links ---- */

type Links = NonNullable<SocialSetup["invite_links"]>;
export type LinksDraft = { days: string; open: string; web: string; counts: boolean; by: "action" | "server"; on: string; counts_as: string; most: string };
export const linksDraft = ({ days, open = "", web = "", referral }: Links): LinksDraft => ({
  days: String(days),
  open,
  web,
  counts: !!referral,
  by: referral && referral.on === null ? "server" : "action",
  on: referral?.on ?? "",
  counts_as: referral?.counts_as ?? "",
  most: String(referral?.most ?? INVITE_LINKS.most.usual),
});
/** What a save sends, or null while a field is missing or wrong. */
export function readLinks({ days, open, web, counts, by, on, counts_as, most }: LinksDraft): Links | null {
  const [action, gives] = [on.trim(), counts_as.trim()];
  if (!whole(days, INVITE_LINKS.days) || wrongPlace(open, true) || wrongPlace(web)) return null;
  if (counts && (!NAME.test(gives) || (by === "action" && !NAME.test(action)) || !whole(most, INVITE_LINKS.most))) return null;
  return {
    days: Number(days),
    ...(open.trim() && { open: open.trim() }),
    ...(web.trim() && { web: web.trim() }),
    ...(counts && { referral: { on: by === "server" ? null : action, counts_as: gives, most: Number(most) } }),
  };
}

/* ---- Groups ---- */

export type GroupDraft = { key: string; title: string; from: GroupLine["from"]; values: string; least: string; open: boolean; forget: string };
export const groupDraft = (group?: GroupLine): GroupDraft => ({
  key: group?.key ?? "",
  title: group?.title ?? "",
  from: group?.from ?? "player",
  values: group?.values?.join("\n") ?? "",
  least: String(group?.least ?? GROUPS.least.usual),
  open: group?.open ?? false,
  forget: String(group?.forget_days ?? ""),
});
export const valuesOf = (text: string) => [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];
export function wrongValues(text: string) {
  const values = valuesOf(text);
  if (values.length > GROUPS.values) return `Use ${GROUPS.values} lines or fewer. These are ${values.length}.`;
  const bad = values.find((one) => !NAME.test(one));
  return bad && `“${bad.slice(0, 24)}” doesn't work. Use up to 32 letters from A to Z, numbers, _ or -, such as sao-paulo.`;
}
/** Only a group that players choose, and a large one, can be read by everybody. */
export const canOpen = ({ from, least }: Pick<GroupDraft, "from" | "least">) => from === "player" && whole(least, { ...GROUPS.least, least: GROUPS.open_least });
export function readGroup(draft: GroupDraft): GroupLine | null {
  const [key, title, values] = [draft.key.trim(), draft.title.trim(), valuesOf(draft.values)];
  if (!NAME.test(key) || !title || wrongValues(draft.values) || !whole(draft.least, GROUPS.least) || (draft.forget.trim() && !whole(draft.forget, GROUPS.forget)) || (draft.from === "player" && !values.length)) return null;
  return { key, title, from: draft.from, ...(values.length && { values }), least: Number(draft.least), open: draft.open && canOpen(draft), forget_days: draft.forget.trim() ? Number(draft.forget) : null, off: false }; // Null and not left out, or it would stay as it was.
}
/** Whether players who chose longer ago are taken out once this is saved. Turned on, their days begin that day. */
export const endsSooner = (old: GroupLine | undefined, to: GroupLine | null) => !!old?.forget_days && !!to?.forget_days && to.forget_days < old.forget_days;
/** Whether more people can read the group than those who are in it were told. Who chooses can only change while nobody is in it. */
export const opensMore = (old: GroupLine | undefined, to: GroupLine) => !!old && !old.off && to.open && !old.open;

/* ---- Player cards ---- */

/** What can stand on a card, as the server takes it: nothing secret, nothing that is not of one player, and no board that others can't see. */
export function cardChoices({ currencies, goals, streaks, counters }: Pick<Rewards, "currencies" | "goals" | "streaks" | "counters">, boards: BoardLine[]) {
  const on = <One extends { off?: boolean }>(list: One[]) => list.filter(({ off }) => !off);
  const lines = (kind: string, list: { key: string; title: string }[]): Choice[] => list.map(({ key, title }) => ({ value: `${kind}.${key}`, about: title }));
  return {
    levels: on(currencies).filter(({ levels }) => levels),
    goals: on(goals).filter(({ secret, for: whose }) => !secret && (whose ?? "player") === "player").map(({ key, title }): Choice => ({ value: key, about: title })),
    numbers: [
      ...lines("board", boards.filter((board) => board.public && !board.archived && !board.creations)),
      ...lines("streak", on(streaks)),
      ...lines("balance", on(currencies)),
      ...lines("counter", on(counters).filter(({ secret, for: whose }) => !secret && (whose ?? "player") === "player")),
    ],
  };
}
