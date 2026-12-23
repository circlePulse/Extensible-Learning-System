// What every program of the Rust tools is started with.
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { CodeFile } from "../../engine/types.ts";

export const options = z.strictObject({
  edition: z.enum(["2021", "2024"]).default("2024"),
});
export type Options = z.infer<typeof options>;

export const buildSeconds = 180; // a build that takes this long is the app's problem, not the learner's
export const megabytes = 1024; // a program that needs more is probably in an endless loop

// Rust may have been installed after this terminal was opened, so look in the usual places too.
const places = () => [join(homedir(), ".cargo/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
// Settings of this computer that change what the compiler accepts must not decide what is right, so they are left out.
export const environment = (more: NodeJS.ProcessEnv = {}, keep = /^(CARGO_HOME|RUSTUP_\w+)$/): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CARGO|RUST|CLIPPY)/.test(name) || /^(CARGO_HOME|RUSTUP_\w+)$/.test(name) || keep.test(name))),
  PATH: [process.env.PATH, ...places()].filter(Boolean).join(":"),
  RUST_BACKTRACE: "0", ...more,
});
export const forBuilding = (target: string, more: NodeJS.ProcessEnv = {}) => environment({ CARGO_TERM_COLOR: "never", RUSTFLAGS: "", RUSTDOCFLAGS: "", CARGO_TARGET_DIR: target, ...more });
// what cargo gives a program that it runs, and as much stack in a test as "main" has
export const forRunning = (name: string, folder: string, more: NodeJS.ProcessEnv = {}) => environment({ CARGO_MANIFEST_DIR: folder, CARGO_PKG_NAME: name, CARGO_PKG_VERSION: "0.1.0", RUST_MIN_STACK: String(8 * 1024 * 1024), ...more });

export const write = (folder: string, files: CodeFile[]) => { for (const f of files) { mkdirSync(dirname(join(folder, f.path)), { recursive: true }); writeFileSync(join(folder, f.path), f.content); } };
