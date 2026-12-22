import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { root, schema } from "../engine/registry.ts";

// Editors use this file to autocomplete and check course.json while you write it.
writeFileSync(join(root, "course.schema.json"), `${JSON.stringify(z.toJSONSchema(schema, { io: "input" }), null, 1)}\n`);
console.log("Wrote course.schema.json");
