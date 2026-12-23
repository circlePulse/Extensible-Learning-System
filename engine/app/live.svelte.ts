// One program that the learner uses while it runs, as the page sees it.
import type { RunReport } from "../types.ts";
import { api, type ScreenProps } from "./api.ts";
import { append, empty, type Log } from "./log.ts";

export class LiveRun {
  state = $state<"none" | "building" | "running" | "over" | "lost">("none");
  log = $state.raw<Log>(empty);
  report = $state.raw<RunReport>();
  notes = $state.raw<{ code: string; note: string }[]>([]);
  #id = ""; #start: ScreenProps["live"]; #stopped = false;
  constructor(start: ScreenProps["live"]) { this.#start = start; }
  get busy() { return this.state === "building" || this.state === "running"; }

  // Is done when the program is over.
  async run(name: string, input: unknown) {
    this.state = "building"; this.log = empty; this.report = undefined; this.notes = []; this.#id = ""; this.#stopped = false;
    await this.#start(name, input, line => {
      if (line.id) { this.#id = line.id; if (this.#stopped) this.stop(); }
      if (line.started) this.state = "running";
      for (const from of ["out", "err"] as const) if (line[from]) this.log = append(this.log, { from, text: line[from] });
      if (line.done) { this.report = line.done.report; this.notes = line.done.notes; }
    });
    this.state = this.report ? "over" : "lost"; // without a report the app itself failed, and the page says why
  }
  #send(what: string, body = {}) { if (this.#id) api(`live/${this.#id}/${what}`, body).catch(() => {}); } // the run's own stream tells what became of it
  type(text: string) { this.log = append(this.log, { from: "in", text: `${text}\n` }); this.#send("type", { text: `${text}\n` }); }
  end() { this.log = append(this.log, { from: "app", text: "End of input\n" }); this.#send("end"); }
  stop() { if (this.busy) { this.#stopped = true; this.#send("stop"); } }
}
