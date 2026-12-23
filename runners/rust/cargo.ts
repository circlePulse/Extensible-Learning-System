// Building Rust code with cargo, and finding out whose fault it is when that fails.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { run as start, type Finished } from "../../engine/process.ts";
import type { CodeFile, Diagnostic, Job, Libraries, Mark, Problem } from "../../engine/types.ts";
import { buildSeconds, forBuilding, write, type Options } from "./environment.ts";
import { dependencyLines, discard, makeReady, mend, noInternet, offline, seedTarget } from "./libraries.ts";

export const track = { path: "tests/track/mod.rs", content: readFileSync(join(import.meta.dirname, "track.rs"), "utf8") };

export const manifest = (name: string, o: Options, l?: Libraries) => `[package]
name = "${name}"
version = "0.1.0"
edition = "${o.edition}"

[dependencies]
${dependencyLines(l)}
[workspace]
`;
// The tests are a package of their own, next to the learner's. So nothing in the learner's package can break them:
// not its name, its lint rules, its other programs or its own tests.
export const checksManifest = (name: string, learners: string, o: Options, l?: Libraries) => `[package]
name = "els-checks"
version = "0.0.0"
edition = "${o.edition}"
autobins = false

[lib]
path = "nothing.rs"

[dependencies]
${name} = { path = "package", package = "${learners}" }
${dependencyLines(l)}
[workspace]
exclude = ["package"]
`;

export const packageName = (name = "exercise") => name.replaceAll("-", "_");
// where the lines of [package] begin and end in a Cargo.toml
export function packageTable(toml: string): [number, number] | undefined {
  const head = /^[ \t]*\[[ \t]*package[ \t]*\][^\n]*\n?/m.exec(toml);
  if (!head) return;
  const from = head.index + head[0].length, length = toml.slice(from).search(/^[ \t]*\[/m);
  return [from, length < 0 ? toml.length : from + length];
}
export function nameIn(folder: string): string | undefined {
  const toml = readFileSync(join(folder, "Cargo.toml"), "utf8"), table = packageTable(toml), name = /["']([^"']+)["']/;
  const line = table ? /^[ \t]*name[ \t]*=.*/m.exec(toml.slice(...table)) : /^[ \t]*package[ \t]*(?:\.[ \t]*name[ \t]*=.*|=.*?\bname[ \t]*=.*)/m.exec(toml);
  return name.exec(line?.[0].replace(/^.*?\bname[ \t]*=/, "") ?? "")?.[1];
}

export type Slot = { root: string; folder: string; target: string; name: string; libraries?: Libraries; env: NodeJS.ProcessEnv };

// Puts the code of one package in place.
export function lay(folder: string, job: Pick<Job, "files" | "folder" | "libraries">, name: string, o: Options) {
  mkdirSync(folder, { recursive: true });
  const from = job.folder, l = job.libraries;
  if (from) cpSync(from, folder, { recursive: true, dereference: true, filter: path => ![join(from, "target"), join(from, ".git")].includes(path) });
  write(folder, job.files);
  if (!existsSync(join(folder, "Cargo.toml"))) write(folder, [{ path: "Cargo.toml", content: manifest(name, o, l) }]);
  if (l && !existsSync(join(folder, "Cargo.lock"))) write(folder, [{ path: "Cargo.lock", content: l.lock }]);
}

// Cargo decides what to rebuild from file times, which go wrong when the clock changes. These programs are tiny,
// so start from nothing each time. That way an old result can never be reused. Only libraries come ready-made.
export async function clear(job: Job, workFolder: string): Promise<Slot | { problem: Problem }> {
  const slot = job.slot ?? "main", root = join(workFolder, slot), l = job.libraries;
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const at = { root, folder: join(root, "package"), name: packageName(job.name), libraries: l };
  if (!l) return { ...at, target: join(root, "target"), env: {} };
  const ready = await makeReady(l), target = join(workFolder, "with-libraries", slot);
  if (!ready.ok) return ready;
  seedTarget(ready, target);
  return { ...at, target, env: offline(l) };
}
export async function prepare(job: Job, o: Options, workFolder: string): Promise<Slot | { problem: Problem }> {
  const slot = await clear(job, workFolder);
  if (!("problem" in slot)) lay(slot.folder, job, slot.name, o);
  return slot;
}

// One job at a time per slot, because they share a folder.
const queues = new Map<string, Promise<unknown>>();
export function inTurn<T>(slot: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(slot) ?? Promise.resolve()).then(work, work);
  queues.set(slot, next.catch(() => {}));
  return next;
}

type Program = { kind: string; name: string; path: string; source: string; manifest: string };
// origins: for each message, the manifest of the package it is about
export type Built = { ok: boolean; diagnostics: Diagnostic[]; origins: string[]; brokenTests: boolean; programs: Program[]; problem?: Problem; crashed: boolean; doubtful?: string };

// Learners know their files as src/…, wherever the app keeps them.
const kept = "(?:package|versions/\\d+|checks/\\d+)/";
export const inPackage = (text: string) => text.replace(new RegExp(`^${kept}`), "");
const paint = "(?:\\x1b\\[[\\d;]*m)*"; // what switches a colour in a terminal on or off
export const inPackageAll = (text: string) => text.replace(new RegExp(`^(${paint}\\s*${paint}(?:-->|:::) ${paint})${kept}`, "gm"), "$1");

// The compiler marks what matters with the colours of a terminal. Red is the mistake itself, blue is the frame around the
// code and what belongs to the mistake, and the rest only stands out.
export function readColours(text: string): { text: string; marks: Mark[] } {
  const marks: Mark[] = [];
  let plain = "", bold = false, colour = 0;
  for (const [i, piece] of text.split(/\x1b\[([\d;]*)m/).entries()) {
    if (i % 2) {
      for (const n of piece.split(";").map(Number)) if (!n) { bold = false; colour = 0; } else if (n === 1) bold = true; else if (n >= 30) colour = n % 10;
      continue;
    }
    const from = plain.length, last = marks.at(-1), frame = /^(\d+|\W*)$/.test(piece) && !/^-+$/.test(piece); // a line of only "-" points at something
    const as = colour === 1 ? "bad" : colour === 4 && frame ? "dim" : bold || colour ? "strong" : undefined;
    plain += piece;
    if (!as || !piece.trim()) continue;
    if (last?.as === as && last.to === from) last.to = plain.length; else marks.push({ from, to: plain.length, as });
  }
  return { text: plain, marks };
}

export function readBuild(done: Finished, root: string, o: { testWarnings?: boolean } = {}): Built {
  const diagnostics: Diagnostic[] = [], origins: string[] = [], programs: Built["programs"] = [], seen = new Set<string>();
  let brokenCode = false, brokenTests = false, finished = false, crashed: string | undefined;
  for (const line of done.stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    let m: any;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.reason === "build-finished") finished = true;
    if (m.reason === "compiler-artifact" && m.executable) programs.push({ kind: m.target.kind[0], name: m.target.name, path: m.executable, source: m.target.src_path, manifest: m.manifest_path ?? "" });
    if (m.reason !== "compiler-message") continue;
    const d = m.message;
    if (d.level === "error: internal compiler error" || /internal compiler error/.test(d.message)) crashed ??= d.message;
    if (!["error", "warning"].includes(d.level) || /^aborting due to|^\d+ warnings? emitted/.test(d.message)) continue;
    const isTest = m.target.kind.includes("test");
    if (d.level !== "warning") isTest ? brokenTests = true : brokenCode = true;
    const { text: said, marks } = readColours(inPackageAll(d.rendered ?? d.message));
    if (seen.has(`${m.manifest_path} ${said}`) || (isTest && d.level === "warning" && !o.testWarnings)) continue;
    seen.add(`${m.manifest_path} ${said}`);
    origins.push(m.manifest_path ?? "");
    diagnostics.push({
      level: d.level, code: d.code?.code, message: d.message, rendered: said, marks,
      spans: d.spans.map((s: any) => ({ path: inPackage(s.file_name), line: s.line_start, column: s.column_start, endLine: s.line_end, endColumn: s.column_end, label: s.label ?? undefined, primary: s.is_primary })),
    });
  }
  const errors = diagnostics.filter(d => d.level === "error"), tail = done.stderr.trim().split("\n").slice(-40).join("\n").replaceAll(root + sep, "");
  let problem: Problem | undefined, doubtful: string | undefined;
  if (done.end === "missing") problem = { title: "Rust is not installed", detail: "The app could not find `cargo`. Open Setup to see how to install it." };
  else if (done.end !== "exited") problem = { title: "The Rust compiler did not finish", detail: "This is a problem with the setup, not with your code. Try again, and restart the app if it keeps happening." };
  else if (crashed) problem = { title: "The Rust compiler itself crashed", detail: crashed };
  else if (done.code === 0 && !finished) problem = { title: "Cargo gave an unexpected answer", detail: tail || "It gave no reason." };
  // Every ordinary mistake in the code comes with a place in the code. The rest may be the computer's fault.
  else if (done.code !== 0) doubtful = errors.find(d => !d.spans.length || brokenSetup.has(d.code ?? ""))?.message ?? (!brokenCode && !brokenTests ? tail || "Cargo gave no reason." : undefined);
  return { ok: done.code === 0 && !problem, diagnostics, origins, brokenTests: brokenTests && !brokenCode, programs, problem, crashed: !!crashed, doubtful };
}

const brokenSetup = new Set(["E0460", "E0461", "E0462", "E0463", "E0514", "E0786"]); // a library, such as the standard one, is missing, damaged or does not fit
let lastGood = -Infinity; // when a build last succeeded

export async function build(command: string[], at: string, slot: Slot, o: Options, workFolder: string, more: { signal?: AbortSignal; testWarnings?: boolean; after?: string[]; env?: NodeJS.ProcessEnv } = {}): Promise<Built> {
  const l = slot.libraries, once = async (extra: NodeJS.ProcessEnv = {}) => readBuild(await start("cargo", [...command, "--message-format=json-diagnostic-rendered-ansi", "--quiet", ...more.after ?? []], { cwd: at, env: forBuilding(slot.target, { ...slot.env, ...more.env, ...extra }), seconds: buildSeconds, signal: more.signal }), slot.root, more);
  const anew = async () => { const ready = await makeReady(l!); if (!ready.ok) return; rmSync(slot.target, { recursive: true, force: true }); seedTarget(ready, slot.target); return once(); };
  let built = await once();
  // The ready-made libraries, or this place's copy of them, may have been damaged. A new copy costs little. A mistake in
  // Cargo.toml comes without a message of the compiler, so it does not lead here.
  if (l && (built.crashed || (built.doubtful && built.diagnostics.length))) { await mend(l); built = await anew() ?? built; }
  // A project may bring in more, if there is internet. Without it, the first answer names the library that is missing.
  let unreachable = false;
  if (l?.others && notHere.test(built.doubtful ?? "")) {
    const second = await once(offline(l, true));
    unreachable = noInternet.test(second.doubtful ?? "");
    if (!unreachable) built = second;
  }
  if (built.ok) lastGood = performance.now();
  if (built.ok || built.problem || more.signal?.aborted) return built;
  // Is it the code, or the computer? If a tiny program that is known to be good does not build either, it is the computer.
  const recently = performance.now() - lastGood < 60_000;
  if (built.doubtful || !recently) {
    const works = () => inTurn(`${slot.root}-trial`, () => tryOut(o, workFolder, `${relative(workFolder, slot.root)}-trial`, slot.libraries));
    let detail = await works();
    // with libraries, that has thrown them away, and new ones may be all it takes
    if (detail && l) { const again = await anew(); if (again?.ok) return again; if (again) { built = again; detail = await works(); } }
    if (detail) return { ...built, problem: { title: "Rust does not work on this computer right now", detail } };
  }
  if (built.doubtful && !built.diagnostics.some(d => d.level === "error")) { const said = cargoSays(built.doubtful, slot); if (unreachable) said.message += ". Fetching a new library needs the internet, which could not be reached"; built.diagnostics.push(said); built.origins.push(""); }
  return built;
}

const notHere = /no matching package|failed to select a version|you are in the offline mode|--offline was specified/;

// Cargo has no message in JSON for a mistake in Cargo.toml, so this one is read from its text.
function cargoSays(text: string, slot: Slot): Diagnostic {
  const l = slot.libraries, place = /^ *--> (.*Cargo\.toml):(\d+):(\d+)$/m.exec(text), causes = [...text.matchAll(/^Caused by:\n {2}(.+)/gm)].map(m => m[1]);
  // The last causes are the ones that say what is wrong. Those before them say where cargo was when it noticed.
  const absent = /failed to download `([\w-]+) v([\w.+-]+)/.exec(text);
  let says = absent ? `the library \`${absent[1]}\` ${absent[2]} is not here yet` : place ? text.slice(0, place.index).trim().split("\n").at(-1)! : /^package `.*does not have that feature/m.exec(text)?.[0] ?? (causes.slice(-2).filter((c, i, all) => i === all.length - 1 || c.startsWith("failed to parse the")).join(": ") || text.split("\n")[0]);
  const list = l && !l.others && notHere.test(text), needs = list && /no matching package named `([\w-]+)` found/.exec(text)?.[1], asks = needs && !(needs in l.list) ? /required by package `([\w-]+) v/.exec(text)?.[1] : undefined, by = asks && asks in l!.list ? asks : undefined; // by = the library that needs it. Otherwise the learner asked for it
  if (by) says = `\`${by}\` needs \`${needs}\` for the features that this line asks for, and that is not here. ${featuresOf(by, l!)}`;
  const message = says.replace(/^error: /, "").replace(/\.$/, "");
  // the line that names the library
  const name = by ?? /(?:package named|requirement|for dependency|depends on|a version for|the library) `([\w-]+)/.exec(message)?.[1], lines = existsSync(join(slot.folder, "Cargo.toml")) ? readFileSync(join(slot.folder, "Cargo.toml"), "utf8").split("\n") : [];
  const at = name ? lines.findIndex(line => line.trim().startsWith(name)) : -1, spot = (line: number, column: number, endColumn = column) => [{ path: "Cargo.toml", line, column, endLine: line, endColumn, primary: true }];
  const spans = place ? spot(+place[2], +place[3]) : at >= 0 ? spot(at + 1, 1, lines[at].length + 1) : [];
  // what cargo says about working offline and about the tests around the code would only lead away from the mistake
  const rendered = [...new Set(text.trim().split(/\n(?=error: )/))].join("\n").split("\n").filter(line => !/offline|which satisfies path dependency|els-checks/.test(line)).join("\n");
  const here = list && !by && !/feature/.test(message) ? `. The libraries here are: ${Object.keys(l.list).map(name => `${name} ${lockedVersion(name, l)}`).join(", ")}` : "";
  const shown = inPackageAll(rendered).replace(new RegExp(`\`${kept}`, "g"), "`");
  return { level: "error", message: message + here, rendered: shown, marks: [...shown.matchAll(/^error(?=:)/gm)].map(m => ({ from: m.index, to: m.index + 5, as: "bad" })), spans };
}

// the version that is really there. The course may only say "1.10", which allows newer ones
const lockedVersion = (name: string, l: Libraries) => { const e = l.list[name], wanted = typeof e === "string" ? e : e.version, all = [...l.lock.matchAll(/name = "([^"]+)"\nversion = "([^"]+)"/g)].filter(m => m[1] === name).map(m => m[2]); return all.find(v => v.split(".")[0] === wanted.split(".")[0]) ?? wanted; };
const featuresOf = (name: string, l: Libraries) => { const e = l.list[name], more = typeof e === "string" ? [] : e.features ?? []; return more.length ? `The features of \`${name}\` here are: ${more.join(", ")}` : `Here, \`${name}\` only has the features that it comes with`; };

export function writeChecks(slot: Slot, tests: CodeFile[], o: Options) {
  write(slot.root, [{ path: "Cargo.toml", content: checksManifest(slot.name, nameIn(slot.folder) ?? slot.name, o, slot.libraries) }, { path: "nothing.rs", content: "" }, ...slot.libraries ? [{ path: "Cargo.lock", content: slot.libraries.lock }] : [], track, ...tests]);
}

// Builds and tests a tiny program, with everything that a real check uses. Says what is wrong, or nothing.
export async function tryOut(o: Options, workFolder: string, slotName: string, libraries?: Libraries): Promise<string | undefined> {
  const slot = await prepare({ slot: slotName, libraries, files: [{ path: "src/lib.rs", content: "pub fn pass(text: String) -> String {\n    text\n}\n" }] }, o, workFolder);
  if ("problem" in slot) return `${slot.problem.title}. ${slot.problem.detail}`;
  writeChecks(slot, [{ path: "tests/ready.rs", content: 'mod track;\n#[test]\nfn ready() {\n    let text = String::from("ready");\n    let given = track::follow(&text);\n    assert!(given.is(&exercise::pass(text)));\n}\n' }], o);
  const done = await start("cargo", ["test", "--test", "ready", "--message-format=json", "--quiet"], { cwd: slot.root, env: forBuilding(slot.target, slot.env), seconds: buildSeconds });
  if (done.end === "exited" && done.code === 0) { lastGood = performance.now(); return; }
  if (libraries) await discard(libraries); // so that they are made anew the next time
  const built = readBuild(done, slot.root), errors = built.diagnostics.filter(d => d.level === "error").map(d => d.message);
  const said = built.problem?.detail ?? (errors.join("\n") || built.doubtful || "The app's own test program did not pass.");
  return /\blinker\b|\blinking with\b/.test(said) ? `The system linker failed. On a Mac, running \`xcode-select --install\` usually fixes this.\n\n${said}`
    : /No space left/.test(said) ? `The disk is full.\n\n${said}` : `A small program that is known to be right does not build either.\n\n${said}`;
}

const interrupted = (how: string): Problem => ({ title: "The program was interrupted", detail: `${how} Your code was not judged. Try again. If it keeps happening, close other programs, and check that your code does not keep asking for more memory.` });
export const outside = (done: Finished): Problem | undefined =>
  done.end === "missing" ? interrupted("It could not be started.")
  : done.end === "interrupted" ? interrupted(`Something outside the app ended it (${done.signal}).`)
  : done.end === "starved" ? interrupted("The computer was too busy to run it.") : undefined;

