import { existsSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamText } from "hono/streaming";
import { z } from "zod";
import { bring, collect, copies, merge, pack, restore, summary, unpack, Unusable } from "./backup.ts";
import { bindRunner } from "./bind.ts";
import { checkCourse } from "./check.ts";
import { largestUpload } from "./limits.ts";
import { allUnits, isBroken, loadCourse, type LoadedCourse } from "./load.ts";
import { accept, added, discard, libraryOf, receive } from "./library.ts";
import { root, unitType } from "./registry.ts";
import { safePath, type Unit } from "./schema.ts";
import type { Status, Storage } from "./storage.ts";
import type { ActionContext } from "./types.ts";

const types: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml", json: "application/json" };

class Refused extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; }
}

export function createApp(o: { folders: string[]; storage: Storage; port: number; dist?: string }) {
  const { storage } = o, app = new Hono(), workFolder = join(storage.folder, ".work"), dist = o.dist ?? join(root, "dist");
  const hosts = [`localhost:${o.port}`, `127.0.0.1:${o.port}`];

  // This server can run code, so it must only answer its own pages. Checking the host stops other sites that
  // point their name at this machine. Checking the origin and a custom header stops requests sent from other sites.
  app.use(async (c, next) => {
    if (!hosts.includes(c.req.header("host") ?? "")) return c.text("Not allowed.", 403);
    if (c.req.path.startsWith("/api/")) {
      const origin = c.req.header("origin");
      if (c.req.header("x-els") !== "1" || (origin && !hosts.some(h => origin === `http://${h}`))) return c.json({ error: "Not allowed." }, 403);
    }
    await next();
    c.header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "no-store");
  });
  app.onError((e, c) => {
    if (e instanceof Refused) return c.json({ error: e.message }, e.status);
    if (e instanceof Unusable) return c.json({ error: e.message }, 400);
    if (e instanceof z.ZodError) return c.json({ error: z.prettifyError(e) }, 400);
    console.error(e);
    return c.json({ error: e.message }, 500);
  });

  discard(storage.folder);
  const open = () => [...new Set([...o.folders, ...added(storage.folder)])].map(loadCourse); // read afresh, so edits to a course show up on reload
  const course = (c: Context): LoadedCourse => {
    const found = open().find((x): x is LoadedCourse => !isBroken(x) && x.course.id === c.req.param("course"));
    if (!found) throw new Refused(404, "That course could not be opened.");
    return found;
  };
  const unit = (loaded: LoadedCourse, c: Context): Unit => {
    const found = allUnits(loaded.course).find(u => u.id === c.req.param("unit"));
    if (!found) throw new Refused(404, "That unit is not in the course.");
    return found;
  };

  // A unit is open when these exact contents passed the course check, here or on the author's machine.
  const standing = (loaded: LoadedCourse) => {
    const saved = new Map(storage.checks(loaded.course.id).map(c => [c.unit, c]));
    return (id: string) => {
      const hash = loaded.hashes[id], here = saved.get(id);
      if (here?.hash === hash) return { state: here.ok ? "passed" as const : "failed" as const, version: here.version, results: here.results };
      if (loaded.stamp?.units[id] === hash) return { state: "passed" as const, version: loaded.stamp.checkedWith };
      return { state: "unchecked" as const };
    };
  };
  const errorNotes = (loaded: LoadedCourse) => standing(loaded)("error-notes").state === "passed" ? Object.fromEntries(Object.entries(loaded.course.errorNotes).map(([k, v]) => [k, v.note])) : {};

  const contextFor = (loaded: LoadedCourse, u: Unit): ActionContext<any> => ({
    unit: u, attempts: storage.attempts(loaded.course.id, u.id), runner: bindRunner(loaded.course, workFolder),
    projectFolder: join(storage.folder, "projects", loaded.course.id, u.id), errorNotes: errorNotes(loaded),
  });

  app.get("/api/courses", c => c.json(open().map(x => isBroken(x) ? { folder: x.folder, errors: x.errors } : {
    id: x.course.id, title: x.course.title, summary: x.course.summary, units: allUnits(x.course).length,
    done: Object.entries(storage.progress(x.course.id)).filter(([id, s]) => s === "done" && allUnits(x.course).some(u => u.id === id)).length,
  })));

  app.get("/api/courses/:course", c => {
    const loaded = course(c), { course: k } = loaded, state = standing(loaded), progress = storage.progress(k.id), used = storage.used(k.id), folders = storage.folders(k.id), resets = Map.groupBy(storage.resets(k.id), r => r.at);
    return c.json({
      id: k.id, title: k.title, summary: k.summary, language: k.runner.id, parts: k.parts, last: storage.setting(`last:${k.id}`) ?? undefined,
      resets: [...resets].map(([at, rs]) => ({ at, units: rs.map(r => r.unit) })),
      modules: k.modules.map(m => ({
        id: m.id, title: m.title, goal: m.goal, part: k.parts.find(p => p.id === m.part)?.title,
        units: m.units.map(u => ({ id: u.id, type: u.type, label: unitType(u.type).label, title: u.title, status: progress[u.id], used: used.includes(u.id), folder: folders.includes(u.id), check: state(u.id).state })),
      })),
    });
  });

  // A result that arrives after a reset would belong to work that is gone, so a unit that is still busy cannot be reset.
  const running = new Map<string, number>();
  const idle = ({ course: k }: LoadedCourse, units?: string[]) => {
    const busy = allUnits(k).find(u => (!units || units.includes(u.id)) && running.get(`${k.id}/${u.id}`));
    if (busy) throw new Refused(409, `Your code is still running in “${busy.title}”. Try again when it is done.`);
  };
  // Both take the units to act on, or the whole course if none are named.
  const some = z.array(z.string()).min(1).optional();
  app.post("/api/courses/:course/reset", async c => {
    const { units } = z.strictObject({ units: some }).parse(await c.req.json()), loaded = course(c), { id } = loaded.course;
    idle(loaded, units);
    const done = storage.reset(id, units);
    if (units?.length !== 1 && done?.units.includes(storage.setting(`last:${id}`))) storage.setSetting(`last:${id}`, null); // start from the front again
    return c.json(done ?? { units: [] });
  });
  app.post("/api/courses/:course/put-back", async c => {
    const { at, units } = z.strictObject({ at: z.string(), units: some }).parse(await c.req.json()), loaded = course(c), { id } = loaded.course;
    idle(loaded, units);
    const back = storage.putBack(id, at, units);
    if (!back.length) throw new Refused(404, "That work has been put back already.");
    return c.json({ units: back });
  });

  app.get("/api/courses/:course/setup", async c => c.json(await bindRunner(course(c).course, workFolder).setup()));

  app.get("/api/courses/:course/checks", c => {
    const loaded = course(c), state = standing(loaded);
    return c.json([{ id: "error-notes", title: "Notes on compiler errors" }, ...allUnits(loaded.course)].map(u => ({ id: u.id, title: u.title, ...state(u.id) })));
  });

  app.post("/api/courses/:course/checks", async c => {
    const loaded = course(c), { only } = z.strictObject({ only: z.array(z.string()).optional() }).parse(await c.req.json());
    const setup = await bindRunner(loaded.course, workFolder).setup();
    if (!setup.ok) throw new Refused(409, "The setup is not complete, so the course cannot be checked yet.");
    return streamText(c, async stream => {
      const stop = new AbortController(), titles = new Map(allUnits(loaded.course).map(u => [u.id, u.title]));
      stream.onAbort(() => stop.abort());
      let writing: Promise<unknown> = Promise.resolve();
      await checkCourse(loaded, workFolder, { only, signal: stop.signal, onDone: r => {
        storage.setCheck(loaded.course.id, { ...r, version: setup.version });
        writing = writing.then(() => stream.writeln(JSON.stringify({ id: r.unit, title: titles.get(r.unit) ?? "Notes on compiler errors", state: r.ok ? "passed" : "failed", version: setup.version, results: r.results })));
      } });
      await writing;
    });
  });

  // Where a unit is in the course, for someone who has never seen it.
  const origin = ({ course: k }: LoadedCourse, u: Unit) => {
    const m = k.modules.find(m => m.units.some(x => x.id === u.id))!;
    return { course: k.title, about: k.summary, part: k.parts.find(p => p.id === m.part)?.title, module: m.title, goal: m.goal, title: u.title, label: unitType(u.type).label };
  };
  app.get("/api/courses/:course/reviews", c => {
    const loaded = course(c), names = new Map(allUnits(loaded.course).map(u => [u.id, u]));
    return c.json(storage.byAction(loaded.course.id, "dispute").filter(r => !r.data.removed).map(r => {
      // Answers from before the task was saved with them are explained with the course as it is now, if the unit is still in it.
      const u = names.get(r.unit), now = u && { from: origin(loaded, u), task: unitType(u.type).task?.(u, r.data) };
      return { ...now, today: !r.data.from && !!now?.task, ...r.data, unit: r.unit, at: r.at, here: !!u };
    }));
  });

  // The unit may be hidden or gone from the course by now, so it is not looked up.
  app.post("/api/courses/:course/reviews/remove", async c => {
    const { unit, at, removed } = z.strictObject({ unit: z.string(), at: z.string(), removed: z.boolean() }).parse(await c.req.json());
    if (!storage.setRemoved(course(c).course.id, unit, "dispute", at, removed)) throw new Refused(404, "That answer is not there any more. Reload the page.");
    return c.json({});
  });

  app.get("/api/courses/:course/units/:unit", async c => {
    const loaded = course(c), u = unit(loaded, c), k = loaded.course.id, check = standing(loaded)(u.id);
    storage.setSetting(`last:${k}`, u.id);
    const about = { id: u.id, type: u.type, label: unitType(u.type).label, title: u.title, status: storage.progress(k)[u.id], check };
    if (check.state !== "passed") return c.json(about);
    return c.json({ ...about, view: await unitType(u.type).view(u, contextFor(loaded, u)), draft: storage.draft(k, u.id) });
  });

  app.post("/api/courses/:course/units/:unit/:action", async c => {
    const loaded = course(c), u = unit(loaded, c), k = loaded.course.id, type = unitType(u.type), name = c.req.param("action");
    const action = Object.hasOwn(type.actions, name) ? type.actions[name] : undefined;
    if (!action) throw new Refused(404, `A ${u.type} unit has no action called "${name}".`);
    if (standing(loaded)(u.id).state !== "passed") throw new Refused(409, "This unit has not passed the course check.");
    const input = action.input.parse(await c.req.json());
    const place = `${k}/${u.id}`;
    running.set(place, (running.get(place) ?? 0) + 1);
    try {
      const { result, record } = await action.run(contextFor(loaded, u), input);
      // the course may change or lose this unit later, so an answer that is set aside carries its task along
      if (record !== undefined) storage.record(k, u.id, name, name === "dispute" ? { ...record, from: origin(loaded, u), task: type.task?.(u, record) } : record);
      const before = storage.progress(k)[u.id];
      const status: Status = before === "done" || type.finished(u, storage.attempts(k, u.id)) ? "done" : name === "dispute" || before === "review" ? "review" : "started";
      if (record !== undefined && status !== before) storage.setProgress(k, u.id, status);
      return c.json({ result, status: record !== undefined ? status : before, used: storage.used(k).includes(u.id) });
    } finally { running.set(place, running.get(place)! - 1); }
  });

  app.put("/api/courses/:course/units/:unit/draft", async c => {
    const loaded = course(c), u = unit(loaded, c);
    const { files } = z.strictObject({ files: z.array(z.strictObject({ path: safePath, content: z.string().max(200_000) })).max(50).nullable() }).parse(await c.req.json());
    storage.setDraft(loaded.course.id, u.id, files);
    return c.json({});
  });

  // ---- progress as a file
  const small = (what: string) => bodyLimit({ maxSize: largestUpload, onError: c => c.json({ error: `This ${what} is larger than ${largestUpload / 1024 / 1024} MB, which is more than the app can take.` }, 413) });
  const unitIds = (loaded: LoadedCourse) => new Set(allUnits(loaded.course).map(u => u.id));

  app.get("/api/courses/:course/progress", c => {
    const loaded = course(c), units = unitIds(loaded);
    return c.json({ here: summary(collect(storage, loaded.course.id), units), folder: storage.folder, copies: copies(storage, loaded.course).map(({ progress, ...about }) => ({ ...about, summary: progress && summary(progress, units) })) });
  });
  app.get("/api/courses/:course/progress/file", c => { const k = course(c).course; return c.body(pack(k, collect(storage, k.id)), 200, { "Content-Type": "application/json" }); });

  // says what a file would change, and changes nothing
  app.post("/api/courses/:course/progress/look", small("file"), async c => {
    const loaded = course(c), units = unitIds(loaded), names = new Map(allUnits(loaded.course).map(u => [u.id, u.title]));
    const file = unpack(await c.req.text(), loaded.course), here = collect(storage, loaded.course.id), merged = merge(here, file.progress);
    return c.json({ savedAt: file.savedAt, here: summary(here, units), file: summary(file.progress, units), merged: summary(merged.progress, units), news: merged.news, clashes: merged.clashes.map(x => ({ ...x, title: names.get(x.unit) ?? x.unit })) });
  });
  app.post("/api/courses/:course/progress/bring/:way", small("file"), async c => {
    const loaded = course(c), k = loaded.course, way = z.enum(["merge", "replace"]).parse(c.req.param("way")), { progress } = unpack(await c.req.text(), k);
    idle(loaded);
    return c.json({ copy: bring(storage, k, way === "merge" ? merge(collect(storage, k.id), progress).progress : progress, way) });
  });
  app.post("/api/courses/:course/progress/restore", async c => {
    const loaded = course(c), k = loaded.course, { name } = z.strictObject({ name: z.string() }).parse(await c.req.json());
    idle(loaded);
    return c.json({ copy: restore(storage, k, name) });
  });

  // ---- adding a course: first it is looked at, and only a second request makes it part of the app
  const whole = () => open().filter((x): x is LoadedCourse => !isBroken(x));
  app.get("/api/library", c => c.json({ folder: libraryOf(storage.folder) }));
  app.post("/api/library/look", small("course"), async c => {
    const form = await c.req.formData(), paths = z.array(z.string()).parse(JSON.parse(String(form.get("paths")))), files = form.getAll("file").filter(f => typeof f !== "string");
    if (!files.length || files.length !== paths.length) throw new Refused(400, "Nothing was chosen.");
    return c.json(receive(storage.folder, await Promise.all(files.map(async (f, i) => ({ path: paths[i], content: Buffer.from(await f.arrayBuffer()) }))), whole()));
  });
  const token = z.strictObject({ token: z.uuid() });
  app.post("/api/library/add", async c => c.json({ id: accept(storage.folder, token.parse(await c.req.json()).token, whole()) }));
  app.post("/api/library/discard", async c => { discard(storage.folder, token.parse(await c.req.json()).token); return c.json({}); });

  app.all("/api/*", c => c.json({ error: "There is nothing here." }, 404));

  app.get("*", c => {
    const wanted = normalize(decodeURIComponent(c.req.path)), path = wanted === "/" ? "/index.html" : wanted, full = join(dist, path);
    if (path.includes("..") || !existsSync(full)) return c.text("There is nothing here.", 404);
    return c.body(readFileSync(full), 200, { "Content-Type": types[path.split(".").pop()!] ?? "application/octet-stream" });
  });
  return app;
}
