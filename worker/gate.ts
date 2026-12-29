import type { May } from "./contract";

/** Who may do what in a studio. This is the only list. */
const MAY = {
  read: ["owner", "admin", "member", "viewer"],
  boards: ["owner", "admin", "member"], // Create and change boards.
  manage: ["owner", "admin"], // Create an app, keys, settings, people.
  clear: ["owner", "admin"], // What only takes away or gives out: export, delete a player, stop a key, remove a person.
  messages: ["owner", "admin", "member"], // Read what players wrote to the developer. A viewer can, once the studio turned it on: `mayOf`.
  own: ["owner"], // Delete an app or the studio.
};
export type Role = "owner" | "admin" | "member" | "viewer";
export type Right = keyof typeof MAY;

/** What each state of a studio leaves of these rights. */
const LEFT: Record<string, Right[]> = {
  active: ["read", "boards", "manage", "clear", "messages", "own"],
  closing: ["read", "clear", "messages", "own"],
};

const leaves = (state: string) => (Object.hasOwn(LEFT, state) ? LEFT[state]! : ["read"]); // A state that we do not know leaves reading only.

/** The one gate: why this role may not do this in a studio in this state, or null when it may. A studio that we froze lets nobody do anything, and is asked about before this. */
export const whyNot = (role: Role, right: Right, state: string) => (!MAY[right].includes(role) ? "not_allowed" : leaves(state).includes(right) ? null : "studio_closing");
export const may = (role: Role, right: Right, state: string) => whyNot(role, right, state) === null;
export const mayOf = (role: Role, state: string, { viewer_messages }: { viewer_messages: number }): May => ({ boards: may(role, "boards", state), manage: may(role, "manage", state), clear: may(role, "clear", state), messages: may(role === "viewer" && viewer_messages ? "member" : role, "messages", state), own: may(role, "own", state) });

/** Whether a studio in this state takes anything new: an app, a key, a setup, a person. For a caller without a role, such as a secret key. */
export const takesNew = (state: string) => may("owner", "manage", state);
/** The same for a query with `workspace w`, where we did not freeze it either. */
export const TAKES_NEW = `(w.frozen IS NULL AND w.state IN (${Object.keys(LEFT).filter(takesNew).map((state) => `'${state}'`)}))`;

/** The list of roles for a query. */
export const rolesWho = (right: Right) => `(${MAY[right].map((role) => `'${role}'`)})`;
/** Asked again inside the statement that makes a change, because a role or the studio can end meanwhile, such as while a slow body arrives. ?1 is the person, ?2 the studio. */
export const still = (right: Right) =>
  `EXISTS (SELECT 1 FROM workspace w JOIN member m ON m.workspace = w.id AND m.user = ?1 AND m.role IN ${rolesWho(right)} WHERE w.id = ?2 AND ${right === "clear" ? "w.frozen IS NULL" : TAKES_NEW})`;
/** The studios that a person owns. Each has one owner. `user` is a column or a parameter. */
export const ownedBy = (user: string) => `SELECT workspace FROM member WHERE user = ${user} AND role = 'owner'`;
/** Whether ?1 can become an owner. Nobody whom we stopped. And nobody whose account is on its way out: the deletion ends the sessions first, and would miss a studio that comes after. */
export const CAN_OWN = "(NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = ?1) AND EXISTS (SELECT 1 FROM session WHERE userId = ?1))";
