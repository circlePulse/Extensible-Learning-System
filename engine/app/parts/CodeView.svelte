<script lang="ts">
  import { colour, language as load, type Piece } from "../highlight.ts";
  // waiting: the calls that wait for another one to return, the oldest first
  let { code, language, line, waiting = [], label = "Code" }: { code: string; language: string; line?: number; waiting?: { line: number; name: string }[]; label?: string } = $props();
  const waits = $derived(Map.groupBy(waiting, w => w.line));
  // What a line says about them stays until it has faded
  const said = new Map<number, { names: string; rest: string }>();
  function face(n: number) {
    const w = waits.get(n), names = [...new Set(w?.map(x => x.name))];
    if (w) said.set(n, { names: names.join(", "), rest: names.length < w.length ? `${w.length} calls waiting` : "waiting" });
    return said.get(n);
  }
  let rows = $state<Piece[][]>([]);
  $effect(() => {
    const text = code.replace(/\n$/, "");
    rows = colour(text);
    load(language).then(l => { if (text === code.replace(/\n$/, "")) rows = colour(text, l); });
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls sideways, so the keyboard has to reach it) -->
<div class="listing" tabindex="0" role="group" aria-label={label}>
  <div class="rows">
  {#if line}<div class="bar" style:translate="0 {(line - 1) * 28}px"></div>{/if}
  <ol>
    {#each rows as row, i}{const f = $derived(face(i + 1))}<li class={{ on: line === i + 1, waits: waits.has(i + 1) }} aria-current={line === i + 1 ? "step" : undefined}><i>{i + 1}</i><span>{#each row as p}<span class={p.style}>{p.text}</span>{/each}</span>{#if f}<b class="tag"><span><code>{f.names}</code> {f.rest}</span></b>{/if}</li>{/each}
  </ol>
  </div>
</div>

<style>
  .listing { background: var(--code); color: var(--code-name); font: 400 14px/1.4 var(--fm); font-stretch: 80%; overflow-x: auto; padding: 12px 0; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--hair), inset 0 3px 7px #000a, 0 1px var(--shine) }
  .rows { position: relative; width: max-content; min-width: 100% } .bar { position: absolute; inset: 0 0 auto; height: 28px; background: linear-gradient(90deg, #ff5f1f 0 4px, var(--hl) 4px); transition: translate .32s var(--out) }
  li { position: relative; display: flex; min-height: 28px; align-items: center; padding-right: 10px; white-space: pre }
  li > i { flex: none; width: 46px; padding-right: 15px; text-align: right; font-style: normal; font-size: 12.5px; color: var(--com); transition: color .3s } .on > i, .waits > i { color: #fff } li > * { position: relative }
  /* A line where a call waits has the mark of the line that runs, without its colour, and says who waits in the words of the stack */
  li::before { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, #8d989c 0 4px, light-dark(#ffffff0b, #ffffff12) 4px); opacity: 0; transition: opacity .3s } .waits:not(.on)::before { opacity: 1 }
  /* The lamp comes first, so the words are what goes to the next row when a line leaves no room for them. Nobody sees that row, but screen readers read it */
  .tag { flex: 1; contain: inline-size; min-width: 21px; height: 28px; overflow: hidden; display: flex; flex-flow: row-reverse wrap; align-content: flex-start; column-gap: 8px; padding-left: 8px; font: 500 12.5px/28px var(--f); color: #b4bec1; opacity: 0; visibility: hidden; transition: opacity .3s, visibility 0s .3s } .waits > .tag { opacity: 1; visibility: visible; transition: opacity .3s }
  .tag::before { content: ""; width: 9px; height: 9px; margin-block: 9.5px; border-radius: 50%; background: #7d888c } .tag code { font-size: 11.3px; margin-right: 2px; color: #e9edec; overflow-wrap: normal }
</style>
