import type { Tool } from "../assist.ts";

export const toolNames: Record<Tool, string> = { test: "Run tests", format: "Format", style: "Check style" };
export const toolsBusy: Record<Tool, string> = { test: "Testing…", format: "Formatting…", style: "Checking…" };
