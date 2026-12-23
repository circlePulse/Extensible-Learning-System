<script lang="ts">
  import { colour, language as load, type Piece } from "../highlight.ts";
  let { code, language, line, label = "Code" }: { code: string; language: string; line?: number; label?: string } = $props();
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
    {#each rows as row, i}<li class={{ on: line === i + 1 }} aria-current={line === i + 1 ? "step" : undefined}><i>{i + 1}</i><span>{#each row as p}<span class={p.style}>{p.text}</span>{/each}</span></li>{/each}
  </ol>
  </div>
</div>

<style>
  .listing { background: var(--code); color: var(--code-name); font: 400 14px/1.4 var(--fm); font-stretch: 80%; overflow-x: auto; padding: 12px 0; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--hair), inset 0 3px 7px #000a, 0 1px var(--shine) }
  .rows { position: relative; width: max-content; min-width: 100% } .bar { position: absolute; inset: 0 0 auto; height: 28px; background: linear-gradient(90deg, #ff5f1f 0 4px, var(--hl) 4px); transition: translate .32s var(--out) }
  li { position: relative; display: flex; min-height: 28px; align-items: center; padding-right: 10px; white-space: pre }
  li > i { flex: none; width: 46px; padding-right: 15px; text-align: right; font-style: normal; font-size: 12.5px; color: var(--com) } .on > i { color: #fff }
</style>
