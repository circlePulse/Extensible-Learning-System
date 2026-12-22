import type { CourseSummary, UnitSummary } from "./api.ts";

export type ModuleSummary = CourseSummary["modules"][number];

export const unitsOf = (course: CourseSummary): UnitSummary[] => course.modules.flatMap(m => m.units);
export const doneIn = (units: UnitSummary[]) => units.filter(u => u.status === "done").length;
// a unit the learner chose to leave out is settled, but it does not count as finished
export const skippedIn = (units: UnitSummary[]) => units.filter(u => u.status === "skipped").length;
export const passed = (unit?: UnitSummary) => unit?.status === "done" || unit?.status === "skipped";
export const complete = (units: UnitSummary[]) => units.every(passed);
export const homeOf = (course: CourseSummary, unit: string) => course.modules.find(m => m.units.some(u => u.id === unit));

// where "Continue" goes: the unit that was open last, or else the first one that is not finished
export function nextUnit(course: CourseSummary): UnitSummary | undefined {
  const units = unitsOf(course);
  return units.find(u => u.id === course.last && !passed(u)) ?? units.find(u => !u.status || u.status === "started") ?? units.find(u => u.status === "review");
}

// Neighbouring modules of the same part, in course order. Modules without a part form a group of their own.
export type Part = { title?: string; optional: boolean; cord: string; modules: ModuleSummary[] };
export function partsOf(course: CourseSummary): Part[] {
  const parts: Part[] = [];
  for (const m of course.modules) {
    if (!parts.length || parts.at(-1)!.title !== m.part) parts.push({ title: m.part, optional: !!course.parts.find(p => p.title === m.part)?.optional, cord: `var(--cord-${parts.length % 6 + 1})`, modules: [] });
    parts.at(-1)!.modules.push(m);
  }
  return parts;
}
export const partOf = (course: CourseSummary, module: ModuleSummary) => partsOf(course).find(p => p.modules.includes(module))!;
