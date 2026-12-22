import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Attempt, CodeFile } from "./types.ts";

// Everything that belongs to the learner lives here, outside the app, so replacing the app never touches it.
export const dataFolder = process.env.ELS_DATA ?? join(homedir(), "els-data");

export type Status = "started" | "review" | "done";
export type CheckResult = { what: string; ok: boolean; detail?: string };
export type SavedCheck = { unit: string; hash: string; version: string; ok: boolean; results: CheckResult[]; at: string };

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
    checks: db.prepare("SELECT * FROM checks WHERE course = ?"),
    setCheck: db.prepare("INSERT INTO checks VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET hash = excluded.hash, version = excluded.version, ok = excluded.ok, results = excluded.results, at = excluded.at"),
  };
  const now = () => new Date().toISOString();
  return {
    folder,
    attempts: (course: string, unit: string): Attempt[] => q.attempts.all(course, unit).map((r: any) => ({ action: r.action, data: JSON.parse(r.data), at: r.at })),
    byAction: (course: string, action: string) => q.actions.all(course, action).map((r: any) => ({ unit: r.unit as string, data: JSON.parse(r.data), at: r.at as string })),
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
