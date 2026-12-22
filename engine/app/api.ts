export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method, headers: { "x-els": "1", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), keepalive: method === "PUT" });
  } catch { throw new Error("The app is not running any more. Start it again in Terminal with npm start, then reload this page."); }
  const data = await r.json().catch(() => ({ error: `The app gave an unexpected answer (${r.status}).` }));
  if (!r.ok) throw new Error(data.error);
  return data;
}

// reads a response that arrives line by line
export async function lines(path: string, body: unknown, each: (line: any) => void) {
  const r = await fetch(`/api/${path}`, { method: "POST", headers: { "x-els": "1", "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json()).error);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    const all = (rest + part.value).split("\n");
    rest = all.pop()!;
    for (const l of all) if (l) each(JSON.parse(l));
  }
}

export type UnitSummary = { id: string; type: string; label: string; title: string; status?: "started" | "review" | "done" | "skipped"; used?: boolean; folder?: boolean; check: "passed" | "failed" | "unchecked" };
export type CourseSummary = { id: string; title: string; summary: string; language: string; last?: string; resets: { at: string; units: string[] }[]; parts: { id: string; title: string; optional: boolean }[]; modules: { id: string; title: string; goal: string; part?: string; units: UnitSummary[] }[] };
export type UnitPage = { id: string; type: string; label: string; title: string; status?: UnitSummary["status"]; check: { state: UnitSummary["check"]; results?: { what: string; ok: boolean; detail?: string }[] }; view?: any; draft?: { path: string; content: string }[] };

// what every unit screen receives
export type ScreenProps = {
  unit: UnitPage;
  language: string;
  // runs one of the unit's actions. Gives nothing back when the app itself failed; the page then says so.
  act: <T = any>(action: string, input?: unknown) => Promise<T | undefined>;
  saveDraft: (files: { path: string; content: string }[] | null) => Promise<void>;
  reload: () => Promise<void>;
};
