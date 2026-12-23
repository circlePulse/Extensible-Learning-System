import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Attempt, CodeFile } from "./types.ts";

// Everything that belongs to the learner lives here, outside the app, so replacing the app never touches it.
export const dataFolder = process.env.ELS_DATA ?? join(homedir(), "els-data");

// from the least to the most settled
export const statuses = ["started", "skipped", "review", "done"] as const;
export type Status = typeof statuses[number];
export type CheckResult = { what: string; ok: boolean; detail?: string; note?: boolean }; // note = something for the author, and not a check
export type SavedCheck = { unit: string; hash: string; version: string; ok: boolean; results: CheckResult[]; at: string };
// everything the learner did in one course, as it is stored. What the course check found is not part of it: that belongs to this computer.
export type Rows = {
  attempts: (Attempt & { unit: string })[];
  progress: { unit: string; status: Status; at: string }[];
  drafts: { unit: string; files: CodeFile[]; at: string }[];
  last?: string; // the unit that was open last
  resets: Omit<Reset, "id">[];
};

// Everything a learner had in one unit, set aside by a reset until it is put back. Units reset together share the same time.
// If there was a project folder, it waits in resets/<id>.
export type Kept = { attempts: Attempt[]; progress?: { status: Status; at: string }; draft?: { files: CodeFile[]; at: string }; folder?: true };
export type Reset = { id: number; unit: string; at: string; saved: Kept };

export function openStorage(folder = dataFolder) {
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, "progress.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, course TEXT NOT NULL, unit TEXT NOT NULL, action TEXT NOT NULL, data TEXT NOT NULL, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS attempts_by_unit ON attempts (course, unit);
    CREATE TABLE IF NOT EXISTS progress (course TEXT NOT NULL, unit TEXT NOT NULL, status TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (course, unit));
    CREATE TABLE IF NOT EXISTS drafts (course TEXT NOT NULL, unit TEXT NOT NULL, files TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (course, unit));
    CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS checks (course TEXT NOT NULL, unit TEXT NOT NULL, hash TEXT NOT NULL, version TEXT NOT NULL, ok INTEGER NOT NULL, results TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (course, unit));
    CREATE TABLE IF NOT EXISTS resets (id INTEGER PRIMARY KEY AUTOINCREMENT, course TEXT NOT NULL, unit TEXT NOT NULL, saved TEXT NOT NULL, at TEXT NOT NULL);
  `);
  const q = {
    attempts: db.prepare("SELECT action, data, at FROM attempts WHERE course = ? AND unit = ? ORDER BY id"),
    actions: db.prepare("SELECT unit, data, at FROM attempts WHERE course = ? AND action = ? ORDER BY id DESC"),
    hide: db.prepare("UPDATE attempts SET data = json_set(data, '$.removed', json('true')) WHERE course = ? AND unit = ? AND action = ? AND at = ?"),
    show: db.prepare("UPDATE attempts SET data = json_remove(data, '$.removed') WHERE course = ? AND unit = ? AND action = ? AND at = ?"),
    record: db.prepare("INSERT INTO attempts (course, unit, action, data, at) VALUES (?, ?, ?, ?, ?)"),
    progress: db.prepare("SELECT unit, status, at FROM progress WHERE course = ?"),
    setProgress: db.prepare("INSERT INTO progress VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET status = excluded.status, at = excluded.at"),
    draft: db.prepare("SELECT files FROM drafts WHERE course = ? AND unit = ?"),
    setDraft: db.prepare("INSERT INTO drafts VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET files = excluded.files, at = excluded.at"),
    dropDraft: db.prepare("DELETE FROM drafts WHERE course = ? AND unit = ?"),
    allAttempts: db.prepare("SELECT unit, action, data, at FROM attempts WHERE course = ? ORDER BY id"),
    allDrafts: db.prepare("SELECT unit, files, at FROM drafts WHERE course = ? ORDER BY unit"),
    clear: ["attempts", "progress", "drafts"].map(table => db.prepare(`DELETE FROM ${table} WHERE course = ?`)),
    dropSetting: db.prepare("DELETE FROM settings WHERE name = ?"),
    setting: db.prepare("SELECT value FROM settings WHERE name = ?"),
    setSetting: db.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value"),
    units: db.prepare("SELECT unit FROM attempts WHERE course = :c UNION SELECT unit FROM progress WHERE course = :c UNION SELECT unit FROM drafts WHERE course = :c"),
    oneProgress: db.prepare("SELECT status, at FROM progress WHERE course = ? AND unit = ?"),
    oneDraft: db.prepare("SELECT files, at FROM drafts WHERE course = ? AND unit = ?"),
    dropAttempts: db.prepare("DELETE FROM attempts WHERE course = ? AND unit = ?"),
    dropProgress: db.prepare("DELETE FROM progress WHERE course = ? AND unit = ?"),
    resets: db.prepare("SELECT id, unit, saved, at FROM resets WHERE course = ? ORDER BY at DESC, id"),
    addReset: db.prepare("INSERT INTO resets (course, unit, saved, at) VALUES (?, ?, ?, ?)"),
    changeReset: db.prepare("UPDATE resets SET saved = ? WHERE id = ?"),
    dropReset: db.prepare("DELETE FROM resets WHERE id = ?"),
    checks: db.prepare("SELECT * FROM checks WHERE course = ?"),
    setCheck: db.prepare("INSERT INTO checks VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET hash = excluded.hash, version = excluded.version, ok = excluded.ok, results = excluded.results, at = excluded.at"),
  };
  const now = () => new Date().toISOString();
  const attempts = (course: string, unit: string): Attempt[] => q.attempts.all(course, unit).map((r: any) => ({ action: r.action, data: JSON.parse(r.data), at: r.at }));

  const projects = (course: string) => join(folder, "projects", course), aside = (id: number) => join(folder, "resets", String(id));
  const resets = (course: string): Reset[] => q.resets.all(course).map((r: any) => ({ id: r.id, unit: r.unit, at: r.at, saved: JSON.parse(r.saved) }));
  const folders = (course: string) => existsSync(projects(course)) ? readdirSync(projects(course), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) : [];
  const used = (course: string) => [...new Set([...q.units.all({ c: course }).map((r: any) => r.unit as string), ...folders(course)])];

  // Rows and folders change together: if one step fails, everything is as it was. A step other than a move says how it is undone.
  type Move = (from: string, to: string) => void;
  type Undo = (step: () => void) => void;
  function together<T>(work: (move: Move, undo: Undo) => T): T {
    const steps: (() => void)[] = [];
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = work((from, to) => { mkdirSync(dirname(to), { recursive: true }); renameSync(from, to); steps.push(() => renameSync(to, from)); }, step => { steps.push(step); });
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      for (const step of steps.reverse()) try { step(); } catch (failed) { console.error(failed); } // the others still have to be undone
      throw e;
    }
  }
  function setAside(course: string, units: string[], move: Move) {
    const last = resets(course)[0]?.at, time = now(), at = last && last >= time ? new Date(Date.parse(last) + 1).toISOString() : time; // each reset has a time of its own
    for (const unit of units) {
      const progress = q.oneProgress.get(course, unit) as Kept["progress"], draft = q.oneDraft.get(course, unit) as any, project = join(projects(course), unit);
      const saved: Kept = { attempts: attempts(course, unit), progress, draft: draft && { files: JSON.parse(draft.files), at: draft.at }, folder: existsSync(project) || undefined };
      const id = Number(q.addReset.run(course, unit, JSON.stringify(saved), at).lastInsertRowid);
      for (const drop of [q.dropAttempts, q.dropProgress, q.dropDraft]) drop.run(course, unit);
      if (saved.folder) move(project, aside(id));
    }
    return at;
  }

  return {
    folder,
    attempts,
    // also finds what was set aside by a reset
    byAction: (course: string, action: string) => [
      ...q.actions.all(course, action).map((r: any) => ({ unit: r.unit as string, data: JSON.parse(r.data), at: r.at as string })),
      ...resets(course).flatMap(r => r.saved.attempts.filter(a => a.action === action).map(a => ({ unit: r.unit, data: a.data, at: a.at }))),
    ].sort((a, b) => b.at.localeCompare(a.at)),
    // Takes an attempt off the list it is shown in, or puts it back. It stays in the history, so the unit does not change. Says if it was found.
    setRemoved: (course: string, unit: string, action: string, at: string, removed: boolean): boolean => together(() => {
      let found = Number((removed ? q.hide : q.show).run(course, unit, action, at).changes) > 0;
      for (const { id, unit: u, saved } of resets(course)) {
        const same = saved.attempts.filter(a => u === unit && a.action === action && a.at === at);
        if (!same.length) continue;
        for (const a of same) if (removed) a.data.removed = true; else delete a.data.removed;
        q.changeReset.run(JSON.stringify(saved), id);
        found = true;
      }
      return found;
    }),
    // the units that hold any work, and those with a project folder
    used, folders, resets,
    // Clears the units that hold any work, or only those of them that are named. Nothing is deleted: putBack undoes it.
    reset: (course: string, only?: string[]): { at: string; units: string[] } | undefined => {
      const units = used(course).filter(u => !only || only.includes(u));
      return units.length ? together(move => ({ at: setAside(course, units, move), units })) : undefined;
    },
    // Undoes the reset of that time, for all its units or only the named ones. Newer work in them is set aside first, so it is kept as well.
    putBack: (course: string, at: string, only?: string[]): string[] => {
      const back = resets(course).filter(r => r.at === at && (!only || only.includes(r.unit))), busy = used(course).filter(u => back.some(r => r.unit === u));
      if (back.length) together(move => {
        if (busy.length) setAside(course, busy, move);
        for (const { id, unit, saved } of back) {
          for (const a of saved.attempts) q.record.run(course, unit, a.action, JSON.stringify(a.data), a.at);
          if (saved.progress) q.setProgress.run(course, unit, saved.progress.status, saved.progress.at);
          if (saved.draft) q.setDraft.run(course, unit, JSON.stringify(saved.draft.files), saved.draft.at);
          if (saved.folder) move(aside(id), join(projects(course), unit));
          q.dropReset.run(id);
        }
      });
      return back.map(r => r.unit);
    },
    record: (course: string, unit: string, action: string, data: unknown) => { q.record.run(course, unit, action, JSON.stringify(data), now()); },
    progress: (course: string): Record<string, Status> => Object.fromEntries(q.progress.all(course).map((r: any) => [r.unit, r.status])),
    setProgress: (course: string, unit: string, status: Status) => { q.setProgress.run(course, unit, status, now()); },
    // Marks a unit that the learner leaves out, or takes the mark away. Whatever they did in it stays.
    skip: (course: string, unit: string, on: boolean) => {
      if (on) q.setProgress.run(course, unit, "skipped", now());
      else { q.dropProgress.run(course, unit); if (used(course).includes(unit)) q.setProgress.run(course, unit, "started", now()); }
    },
    draft: (course: string, unit: string): CodeFile[] | undefined => { const r = q.draft.get(course, unit) as any; return r && JSON.parse(r.files); },
    setDraft: (course: string, unit: string, files: CodeFile[] | null) => { files ? q.setDraft.run(course, unit, JSON.stringify(files), now()) : q.dropDraft.run(course, unit); },
    setting: (name: string): any => { const r = q.setting.get(name) as any; return r && JSON.parse(r.value); },
    setSetting: (name: string, value: unknown) => { q.setSetting.run(name, JSON.stringify(value)); },
    checks: (course: string): SavedCheck[] => q.checks.all(course).map((r: any) => ({ unit: r.unit, hash: r.hash, version: r.version, ok: !!r.ok, results: JSON.parse(r.results), at: r.at })),
    setCheck: (course: string, c: Omit<SavedCheck, "at">) => { q.setCheck.run(course, c.unit, c.hash, c.version, +c.ok, JSON.stringify(c.results), now()); },
    everything: (course: string): Rows => ({
      attempts: q.allAttempts.all(course).map((r: any) => ({ unit: r.unit, action: r.action, data: JSON.parse(r.data), at: r.at })),
      progress: q.progress.all(course).map((r: any) => ({ unit: r.unit, status: r.status, at: r.at })),
      drafts: q.allDrafts.all(course).map((r: any) => ({ unit: r.unit, files: JSON.parse(r.files), at: r.at })),
      last: (r => r && JSON.parse(r.value) || undefined)(q.setting.get(`last:${course}`) as any),
      resets: resets(course).map(({ id, ...r }) => r),
    }),
    aside, // the folder where a project waits after a reset
    // Puts these rows in the place of all that is stored for the course. A reset that is there already keeps its id. "folders" does the rest:
    // it gets the resets as they are now, and if it fails, nothing has changed.
    replace: (course: string, rows: Rows, folders: (now: Reset[], move: Move, undo: Undo) => void) => together((move, undo) => {
      const same = (a: Omit<Reset, "id">, b: Omit<Reset, "id">) => a.unit === b.unit && a.at === b.at, had = resets(course);
      for (const c of q.clear) c.run(course);
      for (const a of rows.attempts) q.record.run(course, a.unit, a.action, JSON.stringify(a.data), a.at);
      for (const p of rows.progress) q.setProgress.run(course, p.unit, p.status, p.at);
      for (const d of rows.drafts) q.setDraft.run(course, d.unit, JSON.stringify(d.files), d.at);
      if (rows.last === undefined) q.dropSetting.run(`last:${course}`); else q.setSetting.run(`last:${course}`, JSON.stringify(rows.last));
      for (const r of had) if (!rows.resets.some(x => same(x, r))) q.dropReset.run(r.id);
      for (const r of rows.resets) {
        const there = had.find(x => same(x, r));
        if (there) q.changeReset.run(JSON.stringify(r.saved), there.id); else q.addReset.run(course, r.unit, JSON.stringify(r.saved), r.at);
      }
      folders(resets(course), move, undo);
    }),
    close: () => db.close(),
  };
}
export type Storage = ReturnType<typeof openStorage>;
