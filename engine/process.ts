import { spawn } from "node:child_process";

export type Finished = {
  code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; seconds: number;
  end: "exited" | "timed-out" | "too-much-output" | "stopped" | "missing";
};

const outputLimit = 256 * 1024;

export function run(command: string, args: string[], o: {
  cwd: string; env?: NodeJS.ProcessEnv; seconds: number; stdin?: string; signal?: AbortSignal; limit?: number; onOutput?: (text: string) => void;
}): Promise<Finished> {
  return new Promise(resolve => {
    const started = performance.now(), limit = o.limit ?? outputLimit;
    // its own process group, so that stopping it also stops anything it started
    const child = spawn(command, args, { cwd: o.cwd, env: o.env ?? process.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let end: Finished["end"] = "exited", size = 0, settled = false;
    const out: Buffer[] = [], err: Buffer[] = [];
    const kill = (why: Finished["end"]) => {
      if (end !== "exited" || settled) return;
      end = why;
      try { process.kill(-child.pid!, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    };
    const timer = setTimeout(() => kill("timed-out"), o.seconds * 1000);
    const stop = () => kill("stopped");
    o.signal?.addEventListener("abort", stop);
    if (o.signal?.aborted) stop();
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      if (size >= limit) return;
      const part = chunk.subarray(0, limit - size);
      size += part.length;
      into.push(part);
      o.onOutput?.(part.toString("utf8"));
      if (size >= limit) kill("too-much-output");
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    child.stdin.on("error", () => { /* the program closed its input early, which is fine */ });
    child.stdin.end(o.stdin ?? "");
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", stop);
      resolve({ code, signal, end, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), seconds: (performance.now() - started) / 1000 });
    };
    child.on("error", () => { end = "missing"; finish(null, null); });
    child.on("close", finish);
  });
}
