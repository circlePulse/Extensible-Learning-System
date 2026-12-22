import assert from "node:assert/strict";
import { test } from "node:test";
import { links, match } from "../diagrams/memory/cables.ts";
import { scene } from "../diagrams/memory/diagram.ts";
import { memoryRules } from "../runners/rust/memory-rules.ts";

const step = (slots: object[], heap: object[] = []): any => scene.parse({ stack: [{ frame: "main", slots: slots.map((s: any) => ({ name: s.id, ...s })) }], heap });
const wrong = (what: string, says: RegExp, ...steps: any[]) => test(`caught: ${what}`, () => assert.match(memoryRules(steps).join("\n"), says));
const owner = { id: "a", pointsTo: "h" }, h = { id: "h", value: "hi" }, lent = (id: string, kind: string) => ({ id, pointsTo: { to: "a", kind } });

test("a move, a loan and a drop follow the rules", () => assert.deepEqual(memoryRules([
  step([owner], [h]),
  step([{ id: "a", state: "moved" }, { id: "b", pointsTo: "h" }], [h]),
  step([{ id: "a", state: "moved" }, { id: "b", pointsTo: "h" }, { id: "r", pointsTo: { to: "b", kind: "shared" } }], [h]),
  step([{ id: "a", state: "moved" }, { id: "b", state: "dropped" }], [{ ...h, state: "freed" }]),
]), []));

wrong("two owners", /2 owners/, step([owner, { id: "b", pointsTo: "h" }], [h]));
wrong("no owner", /0 owners/, step([{ id: "a" }], [h]));
wrong("a moved variable that still points", /moved, but still points/, step([{ ...owner, state: "moved" }], [h]));
wrong("freed memory that is still owned", /freed, but something still points/, step([owner], [{ ...h, state: "freed" }]));
wrong("memory that vanishes", /disappeared without being freed/, step([owner], [h]), step([{ id: "a", state: "dropped" }]));
wrong("memory that comes back", /was freed and came back/, step([{ id: "a", state: "dropped" }], [{ ...h, state: "freed" }]), step([owner], [h]));
wrong("an exclusive loan that is shared", /borrowed exclusively and by something else/, step([{ id: "a" }, lent("r", "exclusive"), lent("s", "shared")]));
wrong("a loan of something moved", /moved, but something still points to it/, step([{ id: "a", state: "moved" }, lent("r", "shared")]));

test("counted memory may have several owners", () => assert.deepEqual(memoryRules([step([owner, { id: "b", pointsTo: "h" }], [{ ...h, counts: { strong: 2 } }])]), []));

// Cables keep their identity between steps, so a move is drawn as one cable changing hands.
const at = (s: any) => links(s).map(l => ({ ...l, a: [0, 0] as [number, number], b: [1, 1] as [number, number] }));
const start = match([], at(step([owner], [h])));
test("a move keeps its cable, a clone gets a new one", () => {
  const moved = match(start, at(step([{ id: "a", state: "moved" }, { id: "b", pointsTo: "h" }], [h])));
  assert.deepEqual(moved.map(c => [c.from, c.key]), [["b", start[0].key]]);
  const cloned = match(start, at(step([owner, { id: "b", pointsTo: "h2" }], [h, { id: "h2", value: "hi" }])));
  assert.equal(cloned[0].key, start[0].key);
  assert.notEqual(cloned[1].key, start[0].key);
});
