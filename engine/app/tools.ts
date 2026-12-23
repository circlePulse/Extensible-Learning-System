import type { Tool } from "../assist.ts";

export const toolNames: Record<Tool, string> = { test: "Run tests", format: "Format", style: "Check style", watch: "Deep check", expand: "Expand code" };
// what the page says meanwhile
export const toolsSay: Record<Tool, string> = { test: "Compiling and testing your code", format: "Tidying up your code", style: "Asking the linter about your code", watch: "Running your code slowly, and watching every step", expand: "Asking the compiler what it makes of your code" };
export const toolsBusy: Record<Tool, string> = { test: "Testing…", format: "Formatting…", style: "Checking…", watch: "Watching…", expand: "Expanding…" };
