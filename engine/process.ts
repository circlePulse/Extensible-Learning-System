import { execFile, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

export type Finished = {
  code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; seconds: number;
  end: "exited" | "timed-out" | "too-much-output" | "too-much-memory" | "stopped"
    // these say nothing about the program: it could not be started, it never got its turn, or something outside the app ended it
    | "missing" | "starved" | "interrupted";
};

// what somebody types into a program while it runs
export type Keys = { write(text: string): void; end(): void };

const outputLimit = 8 * 1024 * 1024; // more than any honest program prints
const longestWait = 30;

// Programs run in groups of their own, so they would go on after the app is gone.
const going = new Set<() => void>();
process.on("exit", () => { for (const kill of going) kill(); });
// Lets a signal end the app in the ordinary way, so that the line above gets its turn.
export function endOnSignals() { for (const [name, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) process.on(name, () => process.exit(code)); }

type Look = { memory: number; worked: number; ready: boolean };

// Asks the system about a running program: megabytes in use, seconds of processor time, and whether it is ready to go
// on (true) or waiting for something (false). Gives nothing if the system does not say.
// With "family", it asks about everything that the program started as well, and gives the memory of the largest.
const look = (pid: number, family = false) => new Promise<Look | undefined>(resolve => execFile("ps", ["-o", "pgid=,rss=,time=,stat=", ...family ? ["-A"] : ["-p", String(pid)]], { maxBuffer: 8 * 1024 * 1024 }, (_, out) => {
  const all = (out ?? "").trim().split("\n").map(l => l.trim().split(/\s+/)).filter(([group, , time, state]) => state && /^[\d:.-]+$/.test(time) && (!family || Number(group) === pid));
  if (!all.length) return resolve(undefined);
  const seconds = (time: string) => { const [clock, days = "0"] = time.split("-").reverse(); return clock.split(":").reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86400; }; // [[days-]hours:]minutes:seconds
  resolve({ memory: Math.max(...all.map(([, memory]) => Number(memory) / 1024)), worked: all.reduce((sum, [, , time]) => sum + seconds(time), 0), ready: all.some(([, , , state]) => /^[RTU]/.test(state)) });
}));

// "seconds" is how long the program may work. On a busy computer it may not have had its turn by then, so a program
// that has hardly worked gets more time before it counts as stuck.
// "onStart" makes it a program that somebody uses: its input stays open, and it may wait for them as long as it likes.
// Only the time it really works counts then.
// "family" is for a program that lets others do the work: what those use counts too.
export function run(command: string, args: string[], o: {
  cwd: string; env?: NodeJS.ProcessEnv; seconds: number; megabytes?: number; family?: boolean; stdin?: string; signal?: AbortSignal; limit?: number;
  onOutput?: (text: string, from: "out" | "err") => void; onStart?: (keys: Keys) => void;
}): Promise<Finished> {
  return new Promise(resolve => {
    const started = performance.now(), limit = o.limit ?? outputLimit, longest = o.onStart ? Infinity : Math.max(o.seconds, longestWait);
    // its own process group, so that stopping it also stops anything it started
    const child = spawn(command, args, { cwd: o.cwd, env: o.env ?? process.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let end: Finished["end"] = "exited", size = 0, settled = false, timer: ReturnType<typeof setTimeout>;
    const out: Buffer[] = [], err: Buffer[] = [];
    const killGroup = () => { try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
    going.add(killGroup);
    const kill = (why: Finished["end"]) => {
      if (end !== "exited" || settled) return;
      end = why;
      killGroup();
    };
    const passed = () => (performance.now() - started) / 1000;
    const watch = async () => {
      const late = passed() >= o.seconds, now = late || o.megabytes ? await look(child.pid!, o.family) : undefined;
      if (settled || end !== "exited" || child.exitCode !== null) return;
      if (now && o.megabytes && now.memory > o.megabytes) return kill("too-much-memory");
      if (late && (o.onStart ? now && now.worked >= o.seconds : !now || now.worked >= o.seconds * .6)) return kill("timed-out");
      if (passed() >= longest) return kill(now?.ready ? "starved" : "timed-out");
      timer = setTimeout(watch, late ? 500 : Math.min(250, Math.max(1, (o.seconds - passed()) * 1000)));
    };
    timer = setTimeout(watch, Math.min(250, o.seconds * 1000));
    const stop = () => kill("stopped");
    o.signal?.addEventListener("abort", stop);
    if (o.signal?.aborted) stop();
    const collect = (into: Buffer[], from: "out" | "err", letters = new StringDecoder("utf8")) => (chunk: Buffer) => {
      if (size >= limit) return;
      const part = chunk.subarray(0, limit - size);
      size += part.length;
      into.push(part);
      const text = o.onOutput && letters.write(part); // a letter can arrive in two parts
      if (text) o.onOutput!(text, from);
      if (size >= limit) kill("too-much-output");
    };
    child.stdout.on("data", collect(out, "out"));
    child.stderr.on("data", collect(err, "err"));
    child.stdin.on("error", () => { /* the program closed its input early, which is fine */ });
    if (o.onStart) o.onStart({ write: text => { if (child.stdin.writable) child.stdin.write(text); }, end: () => { child.stdin.end(); } });
    else child.stdin.end(o.stdin ?? "");
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      going.delete(killGroup);
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", stop);
      // a program that goes wrong ends itself with other signals than these
      if (end === "exited" && signal && ["SIGKILL", "SIGTERM", "SIGHUP", "SIGINT"].includes(signal)) end = "interrupted";
      resolve({ code, signal, end, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), seconds: passed() });
    };
    child.on("error", () => { end = "missing"; finish(null, null); });
    // Something it started may still be running and hold on to its output. That does not make the program itself slow.
    child.on("exit", () => { clearTimeout(timer); setTimeout(() => { if (!settled) killGroup(); }, 300).unref(); });
    child.on("close", finish);
  });
}
