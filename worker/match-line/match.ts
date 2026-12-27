import type { LineKind, Waits } from "../app-object/rooms";
import { MATCHMAKING } from "../numbers";

/** Who of those who wait goes into one match. Pure: the connections are in worker/match-line.ts. */

/** `party`: the code of those who want to stay together. They go when `party_of` of them are there. */
export type Waiting = Waits & { kind: LineKind; since: number; fields: Record<string, string>; party: string | null; party_of: number };
export type Groups = {
  /** Each goes into a room of its own. */
  go: Waiting[][];
  /** Their time is up. */
  nobody: Waiting[];
  /** When something can change without anybody new, or null. */
  next: number | null;
};
const SECOND = 1000;

/** One player, or a party that is complete. It waits since its last one came. */
type Unit = { members: Waiting[]; since: number; rating: number };
const waits = ({ members }: Unit) => members[0]!.kind.wait_seconds * SECOND;

/** Players of one kind who want the same, and are hidden from everybody or are not. Only they can meet. */
const sameFor = (one: Waiting) => JSON.stringify([one.kind.key, one.hidden, ...one.kind.match_on.map((name) => one.fields[name] ?? "")]);
const blocked = (one: Unit, other: Unit) => one.members.some((a) => other.members.some((b) => a.blocks.includes(b.handle) || b.blocks.includes(a.handle)));
/** From when two fit: the longer they wait, the further apart their ratings can be. */
const fitsAt = (one: Unit, other: Unit, from: Whose) => from(one.since, other.since) + Math.max(0, (Math.abs(one.rating - other.rating) - MATCHMAKING.near) / MATCHMAKING.wider) * SECOND;

/** Whose waiting counts for two: `Math.max` is that of the newer one, and `Math.min` that of whoever waits longer. */
type Whose = (one: number, other: number) => number;

export function groups(all: Waiting[], now: number, from: Whose = Math.max): Groups {
  const said: Groups = { go: [], nobody: [], next: null };
  const later = (time: number) => {
    if (time > now && (said.next === null || time < said.next)) said.next = time;
  };
  const parties = new Map<string, Waiting[]>();
  const pools = new Map<string, Unit[]>();
  const add = (members: Waiting[]) => {
    // Whoever is hidden takes their friends along to the others who are.
    const of = sameFor({ ...members[0]!, hidden: members.some(({ hidden }) => hidden) });
    pools.set(of, [...(pools.get(of) ?? []), { members, since: Math.max(...members.map(({ since }) => since)), rating: members.reduce((sum, { rating }) => sum + rating, 0) / members.length }]);
  };
  for (const one of all) one.party === null ? add([one]) : parties.set(one.party, [...(parties.get(one.party) ?? []), one]);
  for (const members of parties.values()) {
    if (members.length >= members[0]!.party_of) add(members);
    else
      for (const one of members) {
        const end = one.since + one.kind.wait_seconds * SECOND;
        if (now >= end) said.nobody.push(one);
        else later(end);
      }
  }
  for (const pool of pools.values()) {
    pool.sort((one, other) => one.since - other.since);
    const gone = new Set<Unit>();
    for (const first of pool) {
      if (gone.has(first)) continue;
      const { seats, computers } = first.members[0]!.kind;
      const [group, half, end] = [[first], first.since + waits(first) / 2, first.since + waits(first)];
      let size = first.members.length;
      for (const other of pool) {
        if (size === seats.most) break;
        if (other === first || gone.has(other) || size + other.members.length > seats.most || group.some((one) => blocked(one, other) || fitsAt(one, other, from) > now)) continue;
        group.push(other);
        size += other.members.length;
      }
      if (size === seats.most || (size >= seats.least && now >= half) || (computers && now >= end)) {
        group.forEach((one) => gone.add(one));
        said.go.push(group.flatMap(({ members }) => members));
      } else if (now >= end) {
        gone.add(first);
        said.nobody.push(...first.members);
      }
    }
    const left = pool.filter((one) => !gone.has(one));
    left.forEach((one, i) => {
      later(one.since + waits(one) / 2);
      later(one.since + waits(one));
      for (const other of left.slice(i + 1)) if (!blocked(one, other)) later(fitsAt(one, other, from));
    });
  }
  return said;
}
