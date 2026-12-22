import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Attempt, CodeFile } from "./types.ts";

// Everything that belongs to the learner lives here, outside the app, so replacing the app never touches it.
export const dataFolder = process.env.ELS_DATA ?? join(homedir(), "els-data");

export type Status = "started" | "review" | "done";
export type CheckResult = { what: string; ok: boolean; detail?: string };
export type SavedCheck = { unit: string; hash: string; version: string; ok: boolean; results: CheckResult[]; at: string };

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
    record: db.prepare("INSERT INTO attempts (course, unit, action, data, at) VALUES (?, ?, ?, ?, ?)"),
    progress: db.prepare("SELECT unit, status, at FROM progress WHERE course = ?"),
    setProgress: db.prepare("INSERT INTO progress VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET status = excluded.status, at = excluded.at"),
    draft: db.prepare("SELECT files FROM drafts WHERE course = ? AND unit = ?"),
    setDraft: db.prepare("INSERT INTO drafts VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET files = excluded.files, at = excluded.at"),
    dropDraft: db.prepare("DELETE FROM drafts WHERE course = ? AND unit = ?"),
    setting: db.prepare("SELECT value FROM settings WHERE name = ?"),
    setSetting: db.prepare("INSERT INTO settings VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value"),
    units: db.prepare("SELECT unit FROM attempts WHERE course = :c UNION SELECT unit FROM progress WHERE course = :c UNION SELECT unit FROM drafts WHERE course = :c"),
    oneProgress: db.prepare("SELECT status, at FROM progress WHERE course = ? AND unit = ?"),
    oneDraft: db.prepare("SELECT files, at FROM drafts WHERE course = ? AND unit = ?"),
    dropAttempts: db.prepare("DELETE FROM attempts WHERE course = ? AND unit = ?"),
    dropProgress: db.prepare("DELETE FROM progress WHERE course = ? AND unit = ?"),
    resets: db.prepare("SELECT id, unit, saved, at FROM resets WHERE course = ? ORDER BY at DESC, id"),
    addReset: db.prepare("INSERT INTO resets (course, unit, saved, at) VALUES (?, ?, ?, ?)"),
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

  // Rows and folders change together: if one step fails, everything is as it was.
  type Move = (from: string, to: string) => void;
  function together<T>(work: (move: Move) => T): T {
    const moved: [string, string][] = [];
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = work((from, to) => { mkdirSync(dirname(to), { recursive: true }); renameSync(from, to); moved.push([from, to]); });
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      for (const [from, to] of moved.reverse()) renameSync(to, from);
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
    draft: (course: string, unit: string): CodeFile[] | undefined => { const r = q.draft.get(course, unit) as any; return r && JSON.parse(r.files); },
    setDraft: (course: string, unit: string, files: CodeFile[] | null) => { files ? q.setDraft.run(course, unit, JSON.stringify(files), now()) : q.dropDraft.run(course, unit); },
    setting: (name: string): any => { const r = q.setting.get(name) as any; return r && JSON.parse(r.value); },
    setSetting: (name: string, value: unknown) => { q.setSetting.run(name, JSON.stringify(value)); },
    checks: (course: string): SavedCheck[] => q.checks.all(course).map((r: any) => ({ unit: r.unit, hash: r.hash, version: r.version, ok: !!r.ok, results: JSON.parse(r.results), at: r.at })),
    setCheck: (course: string, c: Omit<SavedCheck, "at">) => { q.setCheck.run(course, c.unit, c.hash, c.version, +c.ok, JSON.stringify(c.results), now()); },
    close: () => db.close(),
  };
}
export type Storage = ReturnType<typeof openStorage>;
