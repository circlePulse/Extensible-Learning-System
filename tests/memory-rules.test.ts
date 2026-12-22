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

// Parts of a value: some cells of a block, or some fields of a variable
const cells = (...v: number[]) => ({ id: "h", cells: v.map((x, i) => ({ id: `c${i}`, value: String(x) })) }), row = cells(1, 2, 3, 4);
const view = (id: string, kind: string, range?: [number, number], more: object = {}) => ({ id, pointsTo: { to: "h", kind, ...(range && { range }), ...more } });
const pet = (...fields: object[]) => ({ id: "p", fields: fields.map((f: any, i) => ({ id: `p${i}`, name: `f${i}`, ...f })) });
const right = (what: string, ...steps: any[]) => test(`allowed: ${what}`, () => assert.deepEqual(memoryRules(steps), []));

right("two that change different cells", step([owner, view("l", "exclusive", [0, 2]), view("r", "exclusive", [2, 4])], [row]), step([owner, view("l", "exclusive", [0, 2]), view("r", "exclusive", [2, 4])], [cells(1, 9, 3, 4)]));
right("views that overlap and only look", step([owner, view("l", "shared", [0, 3]), view("r", "shared", [1, 4])], [row]));
right("a loan that is passed on", step([owner, view("l", "exclusive"), view("r", "exclusive", [1, 2], { via: "l" }), view("q", "shared", [1, 2], { via: "r" })], [row]));
right("one field moved, the other lent", step([pet({ state: "moved" }, { pointsTo: "h" }), { id: "r", pointsTo: { to: "p1", kind: "shared" } }, { id: "n", pointsTo: "g" }], [h, { id: "g", value: "x" }]));
right("two fields lent for changes", step([pet({ value: "1" }, { value: "2" }), { id: "a", pointsTo: { to: "p0", kind: "exclusive" } }, { id: "b", pointsTo: { to: "p1", kind: "exclusive" } }]));
right("lengths that fit", step([pet({ pointsTo: "h" }, { name: "len", value: "2" }, { name: "cap", value: "8" })], [h]), step([pet({ pointsTo: "h" }, { name: "len", value: "3" }, { name: "cap", value: "8" })], [{ ...h, value: "hé" }]));

wrong("two that change the same cell", /borrowed exclusively/, step([owner, view("l", "exclusive", [0, 3]), view("r", "exclusive", [2, 4])], [row]));
wrong("a look at a cell that somebody may change", /borrowed exclusively/, step([owner, view("l", "exclusive", [0, 2]), { id: "r", pointsTo: { to: "c1", kind: "shared" } }], [row]));
wrong("a look at the owner of cells that somebody may change", /borrowed exclusively/, step([owner, view("l", "exclusive", [0, 2]), lent("r", "shared")], [row]));
wrong("a look at all of a variable while one field may change", /borrowed exclusively/, step([pet({ value: "1" }, { value: "2" }), { id: "a", pointsTo: { to: "p0", kind: "exclusive" } }, { id: "b", pointsTo: { to: "p", kind: "shared" } }]));
wrong("a look at what a field owns while the variable may change", /borrowed exclusively/, step([pet({ pointsTo: "h" }), { id: "a", pointsTo: { to: "p", kind: "exclusive" } }, view("b", "shared", [0, 1])], [h]));
wrong("two loans that were not passed on by each other", /borrowed exclusively/, step([owner, view("l", "exclusive"), view("r", "exclusive", [0, 1], { via: "l" }), view("q", "exclusive", [0, 1], { via: "l" })], [row]));
wrong("an owner of only a part", /owns only part/, step([view("a", "owns", [0, 2])], [row]));
wrong("a loan of a field that moved", /moved, but something still points to it/, step([pet({ state: "moved" }, { value: "2" }), { id: "r", pointsTo: { to: "p0", kind: "shared" } }]));
wrong("a loan of a variable with a part missing", /part of "p" has moved/, step([pet({ state: "moved" }, { value: "2" }), { id: "r", pointsTo: { to: "p", kind: "shared" } }]));
wrong("a dropped variable whose field still owns", /dropped, but still points/, step([{ ...pet({ pointsTo: "h" }), state: "dropped" }], [h]));
wrong("cells that change under a look", /changed while "r" only looks/, step([owner, view("r", "shared", [0, 2])], [row]), step([owner, view("r", "shared", [0, 2])], [cells(1, 9, 3, 4)]));
wrong("text that changes under a look at its owner", /changed while "r" only looks/, step([owner, lent("r", "shared")], [h]), step([owner, lent("r", "shared")], [{ ...h, value: "ho" }]));
wrong("a block that changes hands while it is lent", /changed hands/, step([owner, view("r", "shared", [0, 1])], [h]), step([{ id: "a", state: "moved" }, { id: "b", pointsTo: "h" }, view("r", "shared", [0, 1])], [h]));
wrong("a length that is too long", /length is 3, but it reaches 2/, step([pet({ pointsTo: "h" }, { name: "len", value: "3" })], [h]));
wrong("a length counted in letters", /length is 2, but it reaches 3/, step([pet({ pointsTo: "h" }, { name: "len", value: "2" })], [{ ...h, value: "hé" }]));
wrong("the length of a view", /length is 4, but it reaches 2/, step([owner, pet({ pointsTo: { to: "h", kind: "shared", range: [1, 3] } }, { name: "len", value: "4" })], [row]));
wrong("less room than text", /less room/, step([pet({ pointsTo: "h" }, { name: "len", value: "2" }, { name: "cap", value: "1" })], [h]));

// Pictures that make no sense at all don't even load.
const refused = (what: string, says: RegExp, slots: object[], heap: object[] = []) => test(`refused: ${what}`, () => assert.throws(() => step(slots, heap), says));
refused("a view past the end", /which has 4/, [owner, view("r", "shared", [2, 5])], [row]);
refused("an empty view", /cells 2 to 2/, [owner, view("r", "shared", [2, 2])], [row]);
refused("part of a variable", /only a block has parts/, [{ id: "a" }, { id: "r", pointsTo: { to: "a", kind: "shared", range: [0, 1] } }]);
refused("a pointer to nothing", /which is not in this step/, [{ id: "r", pointsTo: { to: "gone", kind: "shared" } }]);
refused("a loan passed on by nobody", /points nowhere/, [owner, { id: "l" }, view("r", "shared", [0, 1], { via: "l" })], [row]);
refused("a pointer beside the fields", /belongs to one of them/, [{ ...pet({ value: "1" }), pointsTo: "h" }], [h]);
refused("a moved field that still owns", /still holds something/, [pet({ state: "moved", pointsTo: "h" })], [h]);
refused("a value in room that is not used", /still holds something/, [pet({ state: "unused", value: "1" })]);
refused("the same name for a field and a variable", /used twice/, [{ id: "p0" }, pet({ value: "1" })]);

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
