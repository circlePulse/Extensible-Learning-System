import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { added } from "../engine/library.ts";
import { findCourses, isBroken, loadCourse } from "../engine/load.ts";
import { endOnSignals } from "../engine/process.ts";
import { root } from "../engine/registry.ts";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";

endOnSignals();
const args = process.argv.slice(2), flag = (name: string) => { const i = args.indexOf(name); return i >= 0 && !!args.splice(i, 1); };
const quiet = flag("--no-open"), port = Number(process.env.PORT ?? 4747);

const newest = (path: string): number => statSync(path).isDirectory() ? Math.max(0, ...readdirSync(path).map(f => newest(join(path, f)))) : statSync(path).mtimeMs;
const built = join(root, "dist/index.html");
if (!existsSync(built) || ["engine/app", "units", "diagrams", "runners"].some(f => newest(join(root, f)) > statSync(built).mtimeMs)) {
  console.log("Preparing the app. This happens once, and again after an update.");
  if (spawnSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--logLevel", "warn"], { cwd: root, stdio: "inherit" }).status) process.exit(1);
}

const folders = findCourses(args), storage = openStorage(), all = [...folders, ...added(storage.folder)];
if (!all.length) console.log("There is no course yet. You can add one in the app.");
for (const f of all) {
  const c = loadCourse(f);
  console.log(isBroken(c) ? `Course with mistakes: ${f}\n  ${c.errors.join("\n  ")}` : `Course: ${c.course.title} (${f})`);
}

const url = `http://localhost:${port}`;
const server = serve({ fetch: createApp({ folders, storage, port }).fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`\nOpen ${url}\nYour progress is saved in ${storage.folder}\nPress Ctrl+C to stop.`);
  if (!quiet && process.platform === "darwin") spawn("open", [url], { stdio: "ignore" }).on("error", () => {});
});

// How "npm run follow" ends the app to put a newer one in its place: once nothing is running and nobody has asked for
// anything for a moment. If somebody never stops asking, the moment between two requests has to do.
let open = 0, last = performance.now();
server.on("request", (_, answer) => { open++; answer.on("close", () => { open--; last = performance.now(); }); });
process.once("SIGUSR2", () => {
  const patience = performance.now() + 20_000, end = () => {
    const now = performance.now();
    if (open || now - last < 2000 && now < patience) return void setTimeout(end, 50);
    server.close(() => process.exit());
  };
  end();
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. The app may already be running at ${url}. To use another port: PORT=4748 npm start` : e.message);
  process.exit(1);
});
