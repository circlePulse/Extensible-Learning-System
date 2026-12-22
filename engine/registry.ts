import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { courseSchema } from "./schema.ts";
import type { DiagramKind, Runner, UnitType } from "./types.ts";

export const root = join(import.meta.dirname, "..");

// Every unit type, diagram kind and runner is a folder. Dropping one in is enough to register it.
async function load<T>(folder: string, entry: string): Promise<T[]> {
  const found = readdirSync(join(root, folder), { withFileTypes: true }).filter(d => d.isDirectory() && existsSync(join(root, folder, d.name, entry)));
  return Promise.all(found.map(async d => (await import(pathToFileURL(join(root, folder, d.name, entry)).href)).default as T));
}

export const units = await load<UnitType>("units", "unit.ts");
export const diagrams = await load<DiagramKind>("diagrams", "diagram.ts");
export const runners = await load<Runner>("runners", "runner.ts");
export const schema = courseSchema({ units, diagrams, runners });

export const unitType = (type: string) => units.find(u => u.type === type)!;
