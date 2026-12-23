const gone = "The app is not running any more. Start it again in Terminal with npm start, then reload this page.";

// While the app starts again after an update, nobody answers for a moment. A request that reached nobody did nothing, so it is sent again.
async function reach(path: string, init: RequestInit): Promise<Response> {
  for (const until = performance.now() + 12_000;;) {
    try { return await fetch(`/api/${path}`, init); } catch { if (performance.now() > until) throw new Error(gone); }
    await new Promise(r => setTimeout(r, 200));
  }
}

// the body is sent as JSON, except for a file or a form, which are sent as they are
export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST", version?: string): Promise<T> {
  const raw = body instanceof Blob || body instanceof FormData;
  const r = await reach(path, { method, headers: { "x-els": "1", ...raw ? {} : { "content-type": "application/json" }, ...version && { "x-els-unit": version } }, body: raw ? body : body === undefined ? undefined : JSON.stringify(body), keepalive: method === "PUT" });
  const data = await r.json().catch(() => ({ error: `The app gave an unexpected answer (${r.status}).` }));
  if (!r.ok) throw new Error(data.error);
  return data;
}

// fetches a file from the app and hands it to the browser, which saves it with the other downloads
export async function download(path: string, name: string) {
  const r = await reach(path, { headers: { "x-els": "1" } });
  if (!r.ok) throw new Error((await r.json()).error);
  const link = document.createElement("a"), url = URL.createObjectURL(await r.blob());
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// reads a response that arrives line by line
export async function lines(path: string, body: unknown, each: (line: any) => void, version?: string) {
  const r = await reach(path, { method: "POST", headers: { "x-els": "1", "content-type": "application/json", ...version && { "x-els-unit": version } }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json()).error);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  const next = () => reader.read().catch(() => { throw new Error(gone); });
  for (let part = await next(); !part.done; part = await next()) {
    const all = (rest + part.value).split("\n");
    rest = all.pop()!;
    for (const l of all) if (l) each(JSON.parse(l));
  }
}

export type UnitSummary = { id: string; type: string; label: string; title: string; status?: "started" | "review" | "done" | "skipped"; used?: boolean; folder?: boolean; check: "passed" | "failed" | "unchecked" };
export type CourseSummary = { id: string; title: string; summary: string; language: string; last?: string; resets: { at: string; units: string[] }[]; parts: { id: string; title: string; optional: boolean }[]; modules: { id: string; title: string; goal: string; part?: string; units: UnitSummary[] }[] };
export type UnitPage = { id: string; type: string; label: string; title: string; version: string; status?: UnitSummary["status"]; optional?: true; missing?: { title: string; detail: string }; check: { state: UnitSummary["check"]; results?: { what: string; ok: boolean; detail?: string; note?: boolean }[] }; view?: any; draft?: { path: string; content: string }[] };

// what every unit screen receives
export type ScreenProps = {
  unit: UnitPage;
  language: string;
  // runs one of the unit's actions. Gives nothing back when the app itself failed; the page then says so.
  act: <T = any>(action: string, input?: unknown) => Promise<T | undefined>;
  // starts a program that the learner uses while it runs, and is done when the program is
  live: (name: string, input: unknown, each: (line: any) => void) => Promise<void>;
  saveDraft: (files: { path: string; content: string }[] | null) => Promise<void>;
  reload: () => Promise<void>;
};
