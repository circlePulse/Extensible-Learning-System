import { randomUUID } from "node:crypto";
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
import type { Keys } from "./process.ts";
import type { Status, Storage } from "./storage.ts";
import type { ActionContext } from "./types.ts";

const types: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml", json: "application/json" };

class Refused extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; }
}

export function createApp(o: { folders: string[]; storage: Storage; port: number; dist?: string }) {
  const { storage } = o, app = new Hono(), workFolder = join(storage.folder, ".work"), libraryFolder = join(storage.folder, ".libraries"), dist = o.dist ?? join(root, "dist");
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

  const runnerOf = (loaded: LoadedCourse) => bindRunner(loaded.course, workFolder, { libraryFolder });
  const contextFor = (loaded: LoadedCourse, u: Unit): ActionContext<any> => ({
    unit: u, attempts: storage.attempts(loaded.course.id, u.id), runner: runnerOf(loaded).for(u),
    projectFolder: join(storage.folder, "projects", loaded.course.id, u.id),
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

  app.get("/api/courses/:course/setup", async c => c.json(await runnerOf(course(c)).setup()));

  app.get("/api/courses/:course/checks", c => {
    const loaded = course(c), state = standing(loaded);
    return c.json(allUnits(loaded.course).map(u => ({ id: u.id, title: u.title, ...state(u.id) })));
  });

  app.post("/api/courses/:course/checks", async c => {
    const loaded = course(c), { only } = z.strictObject({ only: z.array(z.string()).optional() }).parse(await c.req.json());
    const setup = await runnerOf(loaded).setup();
    if (!setup.ok) throw new Refused(409, "The setup is not complete, so the course cannot be checked yet.");
    const chosen = allUnits(loaded.course).map(u => u.id).filter(id => !only || only.includes(id)), runner = runnerOf(loaded), named = allUnits(loaded.course).filter(u => chosen.includes(u.id)), needy = named.filter(u => u.libraries);
    const without = (await Promise.all(named.map(async u => ({ unit: u, missing: await runner.missingFor(u) })))).filter(w => w.missing);
    return streamText(c, async stream => {
      const missing = needy.length ? await runnerOf(loaded).for(needy[0]).librariesMissing() : undefined, now = standing(loaded);
      if (missing) {
        await stream.writeln(JSON.stringify({ fault: `${needy.length} ${needy.length === 1 ? "unit" : "units"} could not be checked. ${missing.title}. ${missing.detail}` }));
        for (const u of needy) await stream.writeln(JSON.stringify({ id: u.id, title: u.title, ...now(u.id) }));
      }
      if (without.length) {
        await stream.writeln(JSON.stringify({ fault: `${without.length} optional ${without.length === 1 ? "unit" : "units"} could not be checked. ${without[0].missing!.title}. ${without[0].missing!.detail}` }));
        for (const { unit: u } of without) await stream.writeln(JSON.stringify({ id: u.id, title: u.title, ...now(u.id) }));
      }
      const out = new Set([...missing ? needy : [], ...without.map(w => w.unit)].map(u => u.id));
      const stop = new AbortController(), titles = new Map(allUnits(loaded.course).map(u => [u.id, u.title]));
      stream.onAbort(() => stop.abort());
      let writing: Promise<unknown> = Promise.resolve();
      await checkCourse(loaded, workFolder, { only: out.size ? chosen.filter(id => !out.has(id)) : only, libraryFolder, signal: stop.signal, onDone: r => {
        storage.setCheck(loaded.course.id, { ...r, version: setup.version });
        writing = writing.then(() => stream.writeln(JSON.stringify({ id: r.unit, title: titles.get(r.unit), state: r.ok ? "passed" : "failed", version: setup.version, results: r.results })));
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
    const missing = await runnerOf(loaded).missingFor(u);
    const about = { id: u.id, type: u.type, label: unitType(u.type).label, title: u.title, version: loaded.hashes[u.id], optional: u.optional, missing, status: storage.progress(k)[u.id], check };
    if (check.state !== "passed") return c.json(about);
    return c.json({ ...about, view: await unitType(u.type).view(u, contextFor(loaded, u)), draft: storage.draft(k, u.id) });
  });

  // Leaves out a unit that the course does not insist on, or takes it up again. A unit that is settled already stays as it is.
  app.post("/api/courses/:course/units/:unit/skip", async c => {
    const loaded = course(c), u = unit(loaded, c), k = loaded.course.id, { skip } = z.strictObject({ skip: z.boolean() }).parse(await c.req.json()), before = storage.progress(k)[u.id];
    if (skip && !u.optional) throw new Refused(409, "This unit can't be skipped.");
    if (skip ? before === undefined || before === "started" : before === "skipped") storage.skip(k, u.id, skip);
    return c.json({ status: storage.progress(k)[u.id], used: storage.used(k).includes(u.id) });
  });

  // Something that keeps a unit busy, as far as a reset is concerned.
  const during = async <T>(loaded: LoadedCourse, u: Unit, work: () => Promise<T>): Promise<T> => {
    const place = `${loaded.course.id}/${u.id}`;
    running.set(place, (running.get(place) ?? 0) + 1);
    try { return await work(); } finally { running.set(place, running.get(place)! - 1); }
  };
  // An update of the course can reach a unit while its page is open. An answer to the old version is not judged by the new one.
  const current = (loaded: LoadedCourse, u: Unit, c: Context) => {
    const shown = c.req.header("x-els-unit");
    if (shown && shown !== loaded.hashes[u.id]) throw new Refused(409, "This unit was updated while it was open. Reload the page to go on with the new version.");
  };
  const passedCheck = (loaded: LoadedCourse, u: Unit) => { if (standing(loaded)(u.id).state !== "passed") throw new Refused(409, "This unit has not passed the course check."); };

  // ---- programs that somebody uses while they run. The answer to the first request lasts as long as the program: a
  // line for everything it prints, and one at the end. If the page goes away, so does the program.
  const live = new Map<string, { slot: string; stop: () => void; keys?: Keys }>();
  app.post("/api/courses/:course/units/:unit/live/:name", async c => {
    const loaded = course(c), u = unit(loaded, c), start = unitType(u.type).live, name = c.req.param("name");
    if (!start || !Object.hasOwn(start, name)) throw new Refused(404, `A ${u.type} unit has nothing called "${name}" to run.`);
    current(loaded, u, c);
    passedCheck(loaded, u);
    const context = contextFor(loaded, u), job = start[name].job(context, start[name].input.parse(await c.req.json()));
    // each one has a place of its own to build in, so that a program that waits for its user holds nothing else up
    const id = randomUUID(), stop = new AbortController(), used = new Set([...live.values()].map(l => l.slot)), slot = `live-${Array.from({ length: used.size + 1 }, (_, i) => i).find(i => !used.has(`live-${i}`))}`;
    const run = { slot, stop: () => stop.abort(), keys: undefined as Keys | undefined };
    live.set(id, run);
    return streamText(c, stream => during(loaded, u, async () => {
      stream.onAbort(run.stop);
      let writing: Promise<unknown> = Promise.resolve(), waiting: { from: "out" | "err"; text: string }[] = [], timer: ReturnType<typeof setTimeout> | undefined;
      const say = (line: object) => { writing = writing.then(() => stream.writeln(JSON.stringify(line))); };
      const flush = () => { clearTimeout(timer); timer = undefined; for (const { from, text } of waiting) say({ [from]: text }); waiting = []; };
      say({ id });
      try {
        const report = await context.runner.run({
          ...job, slot, signal: stop.signal,
          onStart: keys => { run.keys = keys; say({ started: true }); },
          // a program can print thousands of times a second. The page gets it in larger pieces
          onOutput: (text, from) => { const last = waiting.at(-1); if (last?.from === from) last.text += text; else waiting.push({ from, text }); timer ??= setTimeout(flush, 30); },
        });
        flush();
        say({ done: { report: { ...report, stdout: "", stderr: "" } } });
      } finally { live.delete(id); await writing; }
    }));
  });
  app.post("/api/live/:id/:what", async c => {
    const run = live.get(c.req.param("id")), what = c.req.param("what"), { text } = z.strictObject({ text: z.string().max(100_000).default("") }).parse(await c.req.json());
    if (!run) return c.json({ gone: true }); // it ended while this was on its way, which is nobody's mistake
    if (what === "stop") run.stop();
    else if (what === "type") run.keys?.write(text);
    else if (what === "end") run.keys?.end();
    else throw new Refused(404, "There is nothing here.");
    return c.json({});
  });

  app.post("/api/courses/:course/units/:unit/:action", async c => {
    const loaded = course(c), u = unit(loaded, c), k = loaded.course.id, type = unitType(u.type), name = c.req.param("action");
    const action = Object.hasOwn(type.actions, name) ? type.actions[name] : undefined;
    if (!action) throw new Refused(404, `A ${u.type} unit has no action called "${name}".`);
    current(loaded, u, c);
    passedCheck(loaded, u);
    const input = action.input.parse(await c.req.json());
    return during(loaded, u, async () => {
      const { result, record } = await action.run(contextFor(loaded, u), input);
      // the course may change or lose this unit later, so an answer that is set aside carries its task along
      if (record !== undefined) storage.record(k, u.id, name, name === "dispute" ? { ...record, from: origin(loaded, u), task: type.task?.(u, record) } : record);
      const before = storage.progress(k)[u.id];
      const status: Status = before === "done" || type.finished(u, storage.attempts(k, u.id)) ? "done" : name === "dispute" || before === "review" ? "review" : before === "skipped" ? "skipped" : "started"; // looking into a skipped unit does not take it up again
      if (record !== undefined && status !== before) storage.setProgress(k, u.id, status);
      return c.json({ result, status: record !== undefined ? status : before, used: storage.used(k).includes(u.id) });
    });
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
