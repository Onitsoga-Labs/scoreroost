import { APP, type App, BANNER, LOGO, placed } from "./apps";
import { DAY } from "./app-object/store";
import { auth } from "./auth";
import type { MyInvite, Offer, WorkspaceLine } from "./contract";
import { type Role, TAKES_NEW, mayOf, takesNew } from "./gate";
import { DESK_WAIT_DAYS, limitsOf } from "./plans";
import type { Reason } from "./reasons";

/** The signed-in person behind a request with this session, or null. */
export async function personOf(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  return session && { user: session.user.id, email: session.user.email, session: { id: session.session.id, createdAt: session.session.createdAt } };
}

/** Whether we stopped this person. Then only their account is left to them. */
export const isFrozen = async (db: D1Database, user: string) => !!(await db.prepare("SELECT 1 FROM frozen_person WHERE user = ?").bind(user).first());

/** A person's place in one studio. */
export type Place = { id: string; name: string; role: Role; frozen: number; state: string; state_until: number | null; limits_json: string | null; apps: number; logo: string | null; viewer_messages: number; owned: number; receiver: string | null; maker: string | null; offered: number; offer_ends: number };
const PLACE = `SELECT w.id, w.name, m.role, w.frozen IS NOT NULL AS frozen, w.state, w.state_until, w.limits_json, w.logo, w.viewer_messages, (SELECT count(*) FROM app WHERE workspace = w.id AND test_of IS NULL) AS apps,
    EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = 'owner') AS owned, h.receiver, h.maker, h.created AS offered, h.expires AS offer_ends
  FROM member m JOIN workspace w ON w.id = m.workspace
    LEFT JOIN handover h ON h.workspace = w.id AND (m.role = 'owner' OR (m.role = 'admin' AND m.user = h.receiver)) WHERE m.user = ?1`;

/** Every studio of a person, the ones that they own first. Somebody new is in none. */
export const placesOf = async (db: D1Database, user: string) => (await db.prepare(`${PLACE} ORDER BY m.role = 'owner' DESC, m.created, w.id`).bind(user).all<Place>()).results;
/** The gate to a studio. Null for one that is not there and for one that the person is not in. */
export const placeIn = (db: D1Database, user: string, workspace: string) => db.prepare(`${PLACE} AND w.id = ?2`).bind(user, workspace).first<Place>();

/** Why a person can let no agent into this studio of theirs, or null. One that closes takes agents: they can only read there and stop keys. */
export const noAgentIn = ({ frozen, role }: Place) => (frozen ? "studio_frozen" : role === "viewer" ? "not_allowed" : null) satisfies Reason | null;
/** Why a person with these studios can let no agent into any of them, or null. */
export const noAgent = (places: Place[]) => {
  const why = places.map(noAgentIn);
  return (!places.length ? "no_studio" : why.includes(null) ? null : why.length > 1 ? "no_studio_fits" : why[0]!) satisfies Reason | null;
};
/** The studio that a person picked for an agent, or why it cannot be that one. Only somebody with one studio may leave the choice out. */
export function pickedFrom(places: Place[], id?: string): { place: Place } | { no: Reason; status: 403 | 404 | 409 } {
  if (!places.length) return { no: "no_studio", status: 409 };
  if (id === undefined && places.length > 1) return { no: "pick_a_studio", status: 409 };
  const place = id === undefined ? places[0] : places.find((one) => one.id === id);
  if (!place) return { no: "no_workspace", status: 404 };
  const why = noAgentIn(place);
  return why ? { no: why, status: 403 } : { place };
}

/** A logo as a page reads it: null, 'own:<n>', or the address of the picture. */
export const logoOf = (stored: string | null) => (stored === null || stored.startsWith("own:") ? stored : `/picture/${stored}`);

/** The gate to an app, for a person on our pages: the role comes from the app's own workspace. Null for an app that is not there and for one that the person cannot reach. Agents go through appIn. */
export async function appFor(db: D1Database, user: string, id: string): Promise<{ app: App & { logo: string | null; banner: string | null; away: number }; place: Place } | null> {
  const [apps, places] = await db.batch([
    db.prepare(`SELECT ${APP}, ${LOGO}, ${BANNER}, rewound_json IS NOT NULL AS away FROM app WHERE id = ? AND status <> 'deleting'`).bind(id),
    db.prepare(`${PLACE} AND w.id = (SELECT workspace FROM app WHERE id = ?2)`).bind(user, id),
  ]);
  const row = apps!.results[0] as (Omit<App, "room"> & { guards: string; logo: string | null; banner: string | null; away: number }) | undefined;
  const [app, place] = [row && placed(row), places!.results[0] as Place | undefined];
  return app && place ? { app, place } : null;
}

/** The open offer of a handover that this person may see, or null. */
export const offerOf = ({ receiver, maker, offered, offer_ends }: Place): Offer | null =>
  receiver !== null && offer_ends > Date.now() ? { desk: maker === null, receiver, from: offered + (maker === null ? DESK_WAIT_DAYS * DAY : 0), until: offer_ends } : null;

/** In a studio that we stopped, nobody may do anything. */
export function lineOf(place: Place): WorkspaceLine {
  const { id, name, role, state, state_until } = place;
  const { apps: most } = limitsOf(place);
  const may = place.frozen ? { boards: false, manage: false, clear: false, messages: false, own: false } : mayOf(role, state, place);
  // Nobody sees a picture of a studio that we stopped: worker/pictures.ts. Our own drawings stay.
  const logo = place.frozen && !place.logo?.startsWith("own:") ? null : logoOf(place.logo);
  return { id, name, logo, role, state, state_until, frozen: !!place.frozen, may, most, room: !place.frozen && takesNew(state) ? Math.max(0, most - place.apps) : 0, owned: !!place.owned, viewer_messages: !!place.viewer_messages, offer: place.frozen ? null : offerOf(place) };
}

/** An invite `i` with its studio `w` and its maker `u`, while the studio takes new people. */
export const INVITE = `FROM invite i JOIN workspace w ON w.id = i.workspace AND ${TAKES_NEW} JOIN user u ON u.id = i.created_by`;
/** The invites that wait for this person, so that nobody has to find the link again. One to a studio that they are in by now does not count. Anybody can invite any address, so the list has an end: a "no" makes room for the next. */
export const invitesFor = async (db: D1Database, user: string, email: string) =>
  (
    await db
      .prepare(`SELECT i.hash AS id, w.name AS workspace, i.role, u.email AS "by", i.expires ${INVITE} WHERE i.email = ?1 AND i.expires > ?2 AND NOT EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND user = ?3) ORDER BY i.created LIMIT 10`)
      .bind(email.toLowerCase(), Date.now(), user)
      .all<MyInvite>()
  ).results;
