import { spawn } from "node:child_process";
import { join } from "node:path";
import { root } from "../engine/registry.ts";

// Rebuilds the app and restarts the server whenever a file changes.
const go = (args: string[]) => spawn(process.execPath, args, { cwd: root, stdio: "inherit" });
go([join(root, "node_modules/vite/bin/vite.js"), "build", "--watch", "--logLevel", "warn"]);
go(["--watch-path=engine", "--watch-path=units", "--watch-path=diagrams", "--watch-path=runners", "scripts/start.ts", "--no-open", ...process.argv.slice(2)]);
