import { Link } from "react-router";
import type { PlayerExperiments } from "../worker/contract";
import { useApp } from "./app";
import { api } from "./api";
import { usePost } from "./shared";
import { Part } from "./ui";

/* In a file of its own: the page of a player and the forms of a test would need each other. */

/** The tests that one player is in now, on the page of that player. */
export function TestsOf({ player }: { player: string }) {
  const { app, at } = useApp();
  const read = usePost(() => api<PlayerExperiments>(`${at}/players/experiments`, { method: "POST", body: { player } }));
  const tests = read.data?.experiments;
  if (!tests?.length) return null;
  return (
    <Part sign="test" title="A/B tests">
      <ul className="holds">
        {tests.map(({ experiment, title, variant, did }) => (
          <li key={experiment}>
            <Link className="long" to={`/app/${app.id}/config/+tests#test-${experiment}`}>{title}</Link>
            <span>Variant {variant.toUpperCase()}{did !== null && <span className="quiet">, {did ? "did what it counts" : "has not done it yet"}</span>}</span>
          </li>
        ))}
      </ul>
    </Part>
  );
}
