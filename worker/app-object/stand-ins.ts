import { randomBytes } from "node:crypto";
import type { Room } from "../guard";
import { STAND_INS } from "../numbers";
import type { z } from "zod";
import type { cardOfServer, playData } from "../schemas";
import { MINUTE } from "./day";
import { blocksOf } from "./friends";
import { type Worn, wornOf } from "./items";
import { ratingOf } from "./ladder";
import { type Holder, guestNumber, isMade, mayGame, no, partCall } from "./made";
import type { PartLife, RoomKind } from "./parts";
import { allNumbered, isRestricted, named, playedToday } from "./player";
import { type Against, closeRow, hasMost, isFull, isRanked, keep, kindFor, ladderOf, makeFight, news, roomIdOf, seatIn, takenBack, word } from "./rooms";
import { type Refusal, oneCall } from "./score";
import { rulesOf } from "./setup";
import { DAY, type Store, iso, numberOf } from "./store";

/**
 * What a player leaves behind, so that others can play against it while they are away: a team, a deck, a base or the recording of a run. The developer's server plays its side: `referee: "rules"`.
 * One for each player and kind, and up to 20 of the developer, which fill the list when there are few. Its row is `stand_in`, and a match against it is a room with one player and one computer.
 * We never read what is in one. Its `data` goes to the developer's server only, and other players see its `card`. By our clock, as the rooms.
 */

type Row = { number: number; player: number; kind: number; name: string; tag: string; data_json: string; card_json: string; rating: number; games: number; won: number; at: number; ends: number | null };
type Card = z.output<typeof playData> | z.output<typeof cardOfServer>;
export type Left = { data: object; card: Card };
const HOUSE = 0; // No player has this number.
const WINDOW = STAND_INS.minutes * MINUTE;
const PIECE = 500; // Of the clean-up.
/** When a player last took one back, for a game whose save still waits for the developer's server. */
const took = new WeakMap<Store, Map<string, number>>();

const mine = (store: Store, player: number, kind: RoomKind, name = "") => store.all<Row>("SELECT * FROM stand_in WHERE player = ? AND kind = ? AND name = ? AND (ends IS NULL OR ends > ?)", player, kind.id, name, Date.now())[0];
/** The kind that a call names, when players can leave something behind in it. */
function kindWith(store: Store, key: string): (RoomKind & { stand_ins: object }) | Refusal {
  const kind = kindFor(store, key);
  return "refused" in kind ? kind : kind.stand_ins ? { ...kind, stand_ins: kind.stand_ins } : { refused: "no_stand_ins" };
}
const saidOf = ({ at, ends, rating, games, won }: Row) => ({ saved_at: iso(at), until: ends === null ? null : iso(ends), rating, played: games, won });
export type Saved = ReturnType<typeof saidOf>;

/** Whether this player may leave something behind now, before the developer's server is asked about it. */
export function mayLeave(store: Store, who: { id: string } | { holder: Holder }, key: string): Refusal | { player: number; kind: RoomKind } {
  const player = "id" in who ? numberOf(store, who.id) : guestNumber(store, who.holder);
  if (player === undefined) return no(store, { refused: "id" in who ? "no_player" : "bad_player_secret" });
  const kind = kindWith(store, key);
  if ("refused" in kind) return no(store, kind);
  const not = "id" in who ? null : mayGame(store, kind.stand_ins!.from, who.holder);
  if (not) return not;
  const [{ id }] = store.all<{ id: string }>("SELECT external_id AS id FROM player WHERE number = ?", player) as [{ id: string }];
  if (isRestricted(store, id)) return no(store, { refused: "player_restricted" });
  // Whoever can make guests could make weak ones, and win against them.
  if ("holder" in who && isMade(store, player) && ladderOf(store, kind)) return no(store, { refused: "sign_in_first" });
  return { player, kind };
}
/** Saves it, in the place of the one before. The rating stays with it, because the same player built both. `asked`: when the developer's server was asked, for one from a game. */
export function leaveBehind(store: Store, who: { id: string } | { holder: Holder }, key: string, left: Left, budget: Room, now: number, asked = Infinity): Refusal | Saved {
  const may = mayLeave(store, who, key);
  if ("refused" in may) return may;
  const { player, kind } = may;
  if ((took.get(store)?.get(`${player} ${kind.id}`) ?? -1) >= asked) return no(store, { refused: "taken_back" });
  const ladder = ladderOf(store, kind);
  const by = "id" in who ? "server" : isMade(store, player) ? "guest" : "player";
  return partCall(store, budget, "rooms", by, now, () => {
    playedToday(store, player);
    return write(store, player, kind, "", left, { rating: mine(store, player, kind)?.rating ?? (ladder ? ratingOf(store, player, ladder.id) : 1000), ends: Date.now() + kind.stand_ins!.keep_days * DAY });
  });
}
function write(store: Store, player: number, kind: RoomKind, name: string, { data, card }: Left, { rating, ends }: { rating: number; ends: number | null }): Saved {
  // One that is over begins again.
  store.all("DELETE FROM stand_in WHERE player = ? AND kind = ? AND name = ? AND ends <= ?", player, kind.id, name, Date.now());
  const [row] = store.all<Row>(
    `INSERT INTO stand_in (player, kind, name, tag, data_json, card_json, rating, at, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (player, kind, name) DO UPDATE SET data_json = excluded.data_json, card_json = excluded.card_json, rating = excluded.rating, at = excluded.at, ends = excluded.ends RETURNING *`,
    player, kind.id, name, randomBytes(6).toString("hex"), JSON.stringify(data), JSON.stringify(card), rating, Date.now(), ends,
  );
  return saidOf(row!);
}
/** Takes it back. Nobody meets it any more, and in a match that runs its owner has no name from now on. No share stops it. */
export function takeBack(store: Store, who: { id: string } | { holder: Holder }, key: string, now: number): Refusal | { removed: boolean } {
  const player = "id" in who ? numberOf(store, who.id) : guestNumber(store, who.holder);
  if (player === undefined) return no(store, { refused: "id" in who ? "no_player" : "bad_player_secret" });
  const kind = rulesOf(store).rooms.find((one) => one.key === key);
  if (kind) {
    const last = took.get(store) ?? new Map<string, number>();
    if (last.size > 1000) last.clear(); // The wait is 5 seconds at most.
    took.set(store, last.set(`${player} ${kind.id}`, Date.now()));
  }
  const row = kind && store.all<Row>("SELECT * FROM stand_in WHERE player = ? AND kind = ? AND name = ''", player, kind.id)[0];
  if (!row) return { removed: false };
  return store.change(now, () => {
    store.all("DELETE FROM stand_in WHERE number = ?", row.number);
    takenBack(store, player, row.tag);
    return { removed: true };
  });
}

/* ---- Those of the developer. ---- */

export function leaveHouse(store: Store, key: string, name: string, { rating = 1000, ...left }: Left & { rating?: number }, budget: Room, now: number): Refusal | Omit<Saved, "until"> {
  const kind = kindWith(store, key);
  if ("refused" in kind) return kind;
  const said = oneCall<Refusal | ({ duplicate: false } & Saved)>(store, { call: "stand_in" }, budget, now, () => {
    if (!mine(store, HOUSE, kind, name) && store.all("SELECT 1 FROM stand_in WHERE player = ? AND kind = ?", HOUSE, kind.id).length >= STAND_INS.house) return { refused: "too_many_house" };
    return { duplicate: false, ...write(store, HOUSE, kind, name, left, { rating, ends: null }) };
  }, "rooms");
  if ("refused" in said) return said;
  const { duplicate: _, until: _until, ...saved } = said;
  return saved;
}
export function dropHouse(store: Store, key: string, name: string, now: number): { removed: boolean } {
  const kind = rulesOf(store).rooms.find((one) => one.key === key);
  if (!kind || !store.all("SELECT 1 FROM stand_in WHERE player = ? AND kind = ? AND name = ?", HOUSE, kind.id, name).length) return { removed: false };
  return store.change(now, () => (store.all("DELETE FROM stand_in WHERE player = ? AND kind = ? AND name = ?", HOUSE, kind.id, name), { removed: true }));
}
/** For the developer: their own in full, and of the players' only how many there are. */
export function listHouse(store: Store, key: string) {
  const kind = kindWith(store, key);
  if ("refused" in kind) return kind;
  const house = store.all<Row>("SELECT * FROM stand_in WHERE player = ? AND kind = ? ORDER BY name", HOUSE, kind.id);
  // In memory for a while. One that ended counts until the clean-up of the day.
  const all = keep(store, "stand_ins", () => store.all<{ kind: number; n: number }>("SELECT kind, count(*) AS n FROM stand_in GROUP BY kind"));
  return { house: house.map((row) => ({ name: row.name, card: JSON.parse(row.card_json) as object, data: JSON.parse(row.data_json) as object, rating: row.rating, saved_at: iso(row.at) })), players: Math.max(0, (all.find((one) => one.kind === kind.id)?.n ?? 0) - house.length) };
}

/* ---- What a player can play against. ---- */

/** The last ones that this player played against, the newest first. */
const metBy = (store: Store, player: number) =>
  store.all<{ against: string }>("SELECT against FROM room_seat CROSS JOIN room ON id = room WHERE player = ? AND against IS NOT NULL ORDER BY made DESC LIMIT ?", player, STAND_INS.again).map(({ against }) => against);
const foughtToday = (store: Store, player: number) => store.all<{ n: number }>("SELECT count(*) AS n FROM room_seat CROSS JOIN room ON id = room WHERE player = ? AND against IS NOT NULL AND made > ?", player, Date.now() - DAY)[0]!.n;

type Shown = { player: string | null; name: string | null; look: object | null; worn?: Worn; label: string };
/** Who left it, as others see them, or null when nobody may meet it now. */
function ownerOf(store: Store, row: Row, blocks: string[]): Shown | null {
  if (row.player === HOUSE) return { player: null, name: null, look: null, label: row.name };
  const [who] = store.all<{ handle: string; name: string | null; name_tag: number | null; name_late: number; look_json: string | null; worn_json: string | null; hidden: number; restricted: number | null }>("SELECT handle, name, name_tag, name_late, look_json, worn_json, hidden, restricted FROM player WHERE number = ?", row.player);
  if (!who || who.hidden || who.restricted !== null || blocks.includes(who.handle)) return null;
  const { name = null, label } = named(who, allNumbered(store, [who]));
  const worn = wornOf(store, { ...who, restricted: 0 });
  return { player: who.handle, name, look: who.look_json ? JSON.parse(who.look_json) : null, ...(worn && { worn }), label };
}

/** What one player is offered in one quarter of an hour. An id says which quarter and for whom, so that nobody picks an opponent who was not offered to them. */
const idFor = (store: Store, player: number, tag: string, window: number) => `${tag}${store.hash(`stand-in ${player} ${tag} ${window}`).slice(0, 20)}`;

export type Offer = { stand_ins: ({ id: string; house: boolean; rating: number; card: object } & Shown)[]; until: string; mine: Saved | null };
/** Some of those with the nearest ratings. The same ones for a while, and those that they played against lately come last. The developer's fill what is missing. */
export function offer(store: Store, who: Holder, key: string): Refusal | Offer {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const kind = kindWith(store, key);
  if ("refused" in kind) return no(store, kind);
  const most = kind.stand_ins!.offer;
  const ladder = ladderOf(store, kind);
  const rating = ladder ? ratingOf(store, player, ladder.id) : 1000;
  const window = Math.floor(Date.now() / WINDOW);
  const [met, blocks] = [metBy(store, player), blocksOf(store, player)];
  const drawn = (rows: Row[]) =>
    rows
      .map((row) => ({ row, met: met.includes(row.tag) ? met.length - met.indexOf(row.tag) : 0, at: store.hash(`draw ${player} ${row.tag} ${window}`) }))
      .sort((one, other) => one.met - other.met || (one.at < other.at ? -1 : 1))
      .map(({ row }) => row);
  const near = STAND_INS.near * most;
  const some = (where: string, most: number, ...values: (string | number)[]) =>
    store.all<Row>(
      `SELECT stand_in.* FROM stand_in CROSS JOIN player ON player.number = player WHERE kind = ? AND player <> ? AND ends > ? AND hidden = 0 AND restricted IS NULL AND handle NOT IN (SELECT value FROM json_each(?)) AND ${where} LIMIT ?`,
      kind.id, player, Date.now(), JSON.stringify(blocks), ...values, most,
    );
  // Many can have the same rating, such as the one that all begin with. Of the last rating that fits only in part, each player gets others in each quarter of an hour.
  const from = store.hash(`from ${player} ${window}`).slice(0, 12);
  const side = (where: string) => {
    const rows = some(where, near, rating);
    if (rows.length < near) return rows;
    const edge = rows.at(-1)!.rating;
    const inner = rows.filter((row) => row.rating !== edge);
    const after = some("rating = ? AND tag >= ? ORDER BY tag", near - inner.length, edge, from);
    return [...inner, ...after, ...some("rating = ? AND tag < ? ORDER BY tag", near - inner.length - after.length, edge, from)];
  };
  const nearest = [...side("rating >= ? ORDER BY rating"), ...side("rating < ? ORDER BY rating DESC")].sort((one, other) => Math.abs(one.rating - rating) - Math.abs(other.rating - rating)).slice(0, near);
  const found = drawn(nearest).flatMap((row) => {
    const owner = ownerOf(store, row, blocks);
    return owner ? [{ row, owner }] : [];
  });
  const house = found.length < most ? drawn(store.all<Row>("SELECT * FROM stand_in WHERE player = ? AND kind = ? ORDER BY abs(rating - ?), number LIMIT ?", HOUSE, kind.id, rating, near)).map((row) => ({ row, owner: ownerOf(store, row, [])! })) : [];
  const own = mine(store, player, kind);
  return {
    stand_ins: [...found, ...house].slice(0, most).map(({ row, owner }) => ({ id: idFor(store, player, row.tag, window), house: row.player === HOUSE, ...owner, rating: row.rating, card: JSON.parse(row.card_json) as object })),
    until: iso((window + 1) * WINDOW),
    mine: own ? saidOf(own) : null,
  };
}

export type Fight = { duplicate?: true; room: string; kind: string; seat: number };
/** A match against one of them. It begins at once and by itself, and from then on leaving it is a loss. */
export function against(store: Store, who: Holder, { kind: key, stand_in }: { kind: string; stand_in: string }, sent: string | null, budget: Room, now: number): Refusal | Fight {
  const player = guestNumber(store, who);
  if (player === undefined) return no(store, { refused: "bad_player_secret" });
  const id = sent === null ? randomBytes(16).toString("hex") : roomIdOf(store, "against", player, sent);
  const seat = seatIn(store, id, player);
  if (seat !== undefined) return { duplicate: true, room: id, kind: key, seat };
  const kind = kindWith(store, key);
  if ("refused" in kind) return no(store, kind);
  const window = Math.floor(Date.now() / WINDOW);
  const [row] = store.all<Row>("SELECT * FROM stand_in WHERE tag = ? AND kind = ? AND (ends IS NULL OR ends > ?)", stand_in.slice(0, 12), kind.id, Date.now());
  const offered = row && row.player !== player && [window, window - 1].some((one) => idFor(store, player, row.tag, one) === stand_in);
  const owner = offered ? ownerOf(store, row, blocksOf(store, player)) : null;
  if (!row || !owner) return no(store, { refused: "stand_in_gone" });
  const [{ me }] = store.all<{ me: string }>("SELECT external_id AS me FROM player WHERE number = ?", player) as [{ me: string }];
  if (isRestricted(store, me)) return no(store, { refused: "player_restricted" });
  const made = isMade(store, player);
  if (made && ladderOf(store, kind)) return no(store, { refused: "sign_in_first" });
  if (hasMost(store, player, kind, false) || foughtToday(store, player) >= STAND_INS.a_day[made ? "made" : "usual"]) return no(store, { refused: "too_many_rooms" });
  const payer = made ? "guest" : "player";
  if (isFull(store, payer, kind)) return no(store, { refused: "rooms_full", retry_after: 60 });
  const house = row.player === HOUSE;
  const what: Against = { house: house ? row.name : null, data: JSON.parse(row.data_json), card: JSON.parse(row.card_json), rating: row.rating, games: row.games, ...owner };
  return partCall(store, budget, "rooms", payer, now, () => {
    makeFight(store, { id, kind, payer, player, ranked: !house && isRanked(store, kind), tag: row.tag, owner: row.player, what });
    return { room: id, kind: key, seat: 0 };
  });
}

/** The end of a match against one of them. `rating`: what the match made of it, or null when no rating moves. Call it only inside `store.change`. */
export function foughtAgainst(store: Store, { tag, owner, place, rating, kind }: { tag: string; owner: number | null; place: number | null; rating: number | null; kind: string }, now: number) {
  if (!tag || !owner || place === null) return;
  store.all("UPDATE stand_in SET games = games + 1, won = won + ?, rating = ifnull(?, rating) WHERE tag = ?", Number(place === 1), rating, tag);
  news(store, "stand_in", owner, `${kind} stand-in`, kind, { place, room: undefined }, now);
}
/** What the rating of one is worked out from: as it stands now, and how often this player met one of the same owner within 24 hours. A new one in the place of the old one is no new opponent. */
export function sideOf(store: Store, player: number | undefined, tag: string, owner: number | null, was: Against) {
  const [row] = store.all<Row>("SELECT * FROM stand_in WHERE tag = ?", tag);
  const times = player === undefined ? 0 : store.all<{ n: number }>("SELECT count(*) AS n FROM room_seat CROSS JOIN room ON id = room WHERE player = ? AND against_of = ? AND counted > ?", player, owner, Date.now() - DAY)[0]!.n;
  return { rating: row?.rating ?? was.rating, games: row?.games ?? was.games, times };
}

export const standInsLife: PartLife = {
  remove(store, player, now) {
    // A match against it ends for nobody, because its data is with the developer's server. One that is over forgets who it was.
    store.all("DELETE FROM stand_in WHERE player = ?", player); // First, so that no news about those matches names them.
    for (const row of store.all<Parameters<typeof closeRow>[1]>("SELECT * FROM room WHERE against_of = ?", player)) if (row.state === "over") word(store, row.id, "forget", 1); else closeRow(store, row, now);
    store.all("UPDATE room SET against = '', against_of = NULL, against_json = NULL WHERE against_of = ?", player);
  },
  // What is left of the guest's goes with `remove`. A match of one person against themself counts for nobody.
  merge(store, guest, stays, now) {
    for (const [owner, other] of [[guest, stays], [stays, guest]] as const)
      for (const row of store.all<Parameters<typeof closeRow>[1]>("SELECT room.* FROM room JOIN room_seat ON room = id WHERE against_of = ? AND player = ? AND seat >= 0 AND state <> 'over'", owner, other)) closeRow(store, row, now);
    // Both can have one of the same kind. That of the guest is gone then, as if they took it back.
    for (const { tag } of store.all<{ tag: string }>("SELECT tag FROM stand_in a WHERE player = ? AND EXISTS (SELECT 1 FROM stand_in b WHERE b.player = ? AND b.kind = a.kind)", guest, stays)) takenBack(store, guest, tag);
    store.all("UPDATE OR IGNORE stand_in SET player = ? WHERE player = ?", stays, guest);
    store.all("UPDATE room SET against_of = ? WHERE against_of = ?", stays, guest);
  },
  clean(store) {
    const kinds = rulesOf(store).rooms.flatMap(({ id, stand_ins }) => (stand_ins ? [id] : []));
    return store.all(`DELETE FROM stand_in WHERE number IN (SELECT number FROM stand_in WHERE ends <= ? OR kind NOT IN (SELECT value FROM json_each(?)) LIMIT ${PIECE}) RETURNING number`, Date.now(), JSON.stringify(kinds)).length === PIECE;
  },
  copy(store, player) {
    const { rooms } = rulesOf(store);
    const rows = store.all<Row>("SELECT * FROM stand_in WHERE player = ? ORDER BY kind", player);
    return rows.length ? { stand_ins: rows.map((row) => ({ kind: rooms.find(({ id }) => id === row.kind)?.key ?? null, ...saidOf(row), card: JSON.parse(row.card_json) as object, data: JSON.parse(row.data_json) as object })) } : {};
  },
};
