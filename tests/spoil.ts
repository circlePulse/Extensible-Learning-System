// Every memory diagram that differs from a true one in a single place, with a few words on what was changed. A check that
// lets one of these pass would also miss the same slip in a real course.
export function* spoilt(d: any): Generator<[string, any]> {
  const more = (s: string) => s.replace(/\d+/, n => String(Number(n) + 1)), other = (s: string) => /\d/.test(s) ? more(s) : /^'.'$/.test(s) ? "'~'" : `${s}x`;
  const edit = function* (what: string, get: (d: any) => any, key: string, values: unknown[]): Generator<[string, any]> {
    const now = get(d)[key];
    for (const v of values) { if (JSON.stringify(v) === JSON.stringify(now)) continue; const x = structuredClone(d); if (v === undefined) delete get(x)[key]; else get(x)[key] = v; yield [`${what}.${key}: ${JSON.stringify(now)} -> ${JSON.stringify(v)}`, x]; }
  };
  for (const [i, s] of d.steps.entries()) {
    const at = (path: (scene: any) => any) => (x: any) => path(x.steps[i].scene), name = `step ${i + 1}`, scene = s.scene;
    const ids = [...scene.stack.flatMap((f: any) => f.slots.flatMap((x: any) => [x.id, ...(x.fields ?? []).map((y: any) => y.id)])), ...[...scene.heap ?? [], ...scene.static ?? []].flatMap((b: any) => [b.id, ...(b.cells ?? []).map((c: any) => c.id)])];
    const refs = new Set(JSON.stringify(scene).match(/"(pointsTo|to|via)":"[^"]*"/g)?.map(m => m.split('":"')[1].slice(0, -1)));
    const cell = function* (what: string, c: any, get: (x: any) => any): Generator<[string, any]> {
      if (c.value !== undefined) yield* edit(what, get, "value", [other(c.value), undefined]);
      if (c.pointsTo !== undefined) {
        const p = typeof c.pointsTo === "string" ? { to: c.pointsTo, kind: "owns" } : { kind: "owns", ...c.pointsTo };
        yield* edit(what, get, "pointsTo", [undefined, ...ids.filter(x => x !== p.to && x !== c.id).map(to => ({ ...p, to })), ...["owns", "shared", "exclusive", "raw", "weak"].filter(k => k !== p.kind).map(kind => ({ ...p, kind }))]);
        if (p.range) yield* edit(what, get, "pointsTo", [[p.range[0] + 1, p.range[1]], [p.range[0], p.range[1] - 1], [p.range[0] - 1, p.range[1]], [p.range[0], p.range[1] + 1]].filter(([a, b]) => a >= 0 && a < b).map(range => ({ ...p, range })));
      }
    };
    yield* edit(name, x => x.steps[i], "output", [`${s.output ?? ""}?\n`]);
    for (const [f, frame] of scene.stack.entries()) {
      yield* edit(`${name} frame`, at(x => x.stack[f]), "frame", ["other"]);
      if (scene.stack.length > 1 && !frame.slots.some((x: any) => refs.has(x.id))) { const x = structuredClone(d); x.steps[i].scene.stack.splice(f, 1); yield [`${name} without frame ${frame.frame}`, x]; }
      { const x = structuredClone(d); x.steps[i].scene.stack[f].slots.push({ id: "ghost", name: "ghost", value: "1", state: "live" }); yield [`${name} with a ghost in ${frame.frame}`, x]; }
      for (const [n, slot] of frame.slots.entries()) {
        const what = `${name} ${slot.name}`, get = at(x => x.stack[f].slots[n]);
        yield* cell(what, slot, get);
        yield* edit(what, get, "name", [`${slot.name}2`]);
        yield* edit(what, get, "state", ["live", "moved", "dropped"].filter(x => x !== (slot.state ?? "live")));
        if (slot.type) yield* edit(what, get, "type", ["u16", `${slot.type}<u16>`]);
        if (!refs.has(slot.id)) { const x = structuredClone(d); x.steps[i].scene.stack[f].slots.splice(n, 1); yield [`${what} left out`, x]; }
        for (const [k, field] of (slot.fields ?? []).entries()) { yield* cell(`${what}.${field.name ?? k}`, field, at(x => x.stack[f].slots[n].fields[k])); yield* edit(`${what}.${field.name ?? k}`, at(x => x.stack[f].slots[n].fields[k]), "state", [undefined, "moved", "unused"].filter(x => x !== field.state)); if (field.name) yield* edit(`${what}.${field.name}`, at(x => x.stack[f].slots[n].fields[k]), "name", [`${field.name}2`]); }
      }
    }
    for (const where of ["heap", "static"]) for (const [n, b] of (scene[where] ?? []).entries()) {
      const what = `${name} block ${b.id}`, get = at(x => x[where][n]);
      if (b.value !== undefined) yield* edit(what, get, "value", [other(b.value), b.value.slice(1), undefined]);
      if (where === "heap") yield* edit(what, get, "state", ["live", "freed"].filter(x => x !== (b.state ?? "live")));
      if (b.label && /\d/.test(b.label)) yield* edit(what, get, "label", [more(b.label), ...(/ in use/.test(b.label) ? [b.label.replace(/(\d+)( in use)/, (_: string, x: string, y: string) => Number(x) + 1 + y)] : [])]);
      for (const k of Object.keys(b.counts ?? {})) yield* edit(what, at(x => x[where][n].counts), k, [b.counts[k] + 1]);
      for (const [k, c] of (b.cells ?? []).entries()) { yield* cell(`${what}[${k}]`, c, at(x => x[where][n].cells[k])); if (!refs.has(c.id)) { const x = structuredClone(d); x.steps[i].scene[where][n].cells.splice(k, 1); yield [`${what}[${k}] left out`, x]; } }
      if (!refs.has(b.id) && !(b.cells ?? []).some((c: any) => refs.has(c.id))) { const x = structuredClone(d); x.steps[i].scene[where].splice(n, 1); yield [`${what} left out`, x]; }
    }
    if (i && JSON.stringify([s.line, s.scene]) !== JSON.stringify([d.steps[i - 1].line, d.steps[i - 1].scene])) { const x = structuredClone(d); [x.steps[i], x.steps[i - 1]] = [x.steps[i - 1], x.steps[i]]; yield [`${name} before the one in front of it`, x]; }
  }
}
