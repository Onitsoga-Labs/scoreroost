import { expect, it } from "vitest";
import { STEPS } from "../worker/app-object/schema";

/*
 * Copies bring in new versions by themselves, and each one keeps the tables that it has. So a step that was published never changes: a copy that ran it does not run it again.
 * A change to a table is a new file in migrations/ or a new step at the end of STEPS, and it only adds. After a version is published, add its hash here.
 */
const PUBLISHED = {
  "0001_start.sql": "e8a11b9fecd68807596945242b5c3644bf77bc2534ff38c70d448f4228cf04f5",
  "step 1": "a716889e0d24fdd3d0d0296c03a4b90136ac91ebf8a0bf113fddb86e86448e6b",
  "0002_new_parts.sql": "5cba7ab926071870c26e47925e697bbb0c61d177295397cd1833124835c90798",
  "step 2": "fcc6f4c6400d58fbb8ff97aee512cad0790dddc874139314da0ba1b0791c5ce5",
  "step 3": "0c4ddd55b0647d53c48e98f039020faa052afe7e8f8ef414f5b8aec0f120a780",
};

/** Of what SQLite reads: without notes and line ends. */
const hashOf = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim())))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

it("changes no step of the database that a published version ran", async () => {
  const files = Object.entries(import.meta.glob<string>("../migrations/*.sql", { query: "?raw", import: "default", eager: true })).map(([path, text]) => [path.split("/").at(-1)!, text] as const);
  const now = Object.fromEntries(await Promise.all([...files, ...STEPS.map((text, i) => [`step ${i + 1}`, text] as const)].map(async ([name, text]) => [name, await hashOf(text)])));
  expect(now).toMatchObject(PUBLISHED);
});

it("only adds in every later step, because the version before must go on with the new tables when a deploy stops", () => {
  const later = [...Object.entries(import.meta.glob<string>(["../migrations/*.sql", "!../migrations/0001_start.sql"], { query: "?raw", import: "default", eager: true })), ...STEPS.slice(1).map((text, i) => [`step ${i + 2}`, text] as const)];
  for (const [name, text] of later) expect(text.replace(/--.*$/gm, "").replace(/CREATE TRIGGER[\s\S]*?\bEND;/g, ""), name).not.toMatch(/\b(?:DROP|RENAME|TRUNCATE|DELETE\s+FROM)\b/i);
});
