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
<div class="listing" tabindex="0" role="region" aria-label={label}>
  <ol>
    {#each rows as row, i}<li class={{ on: line === i + 1 }} aria-current={line === i + 1 ? "step" : undefined}><i>{i + 1}</i><span>{#each row as p}<span class={p.style}>{p.text}</span>{/each}</span></li>{/each}
  </ol>
</div>

<style>
  .listing { background: var(--code); color: var(--cink); font: 15px/1.4 var(--fm); overflow-x: auto; padding: 12px 0; border-radius: 7px; box-shadow: inset 0 3px 6px #000a, 0 1px #fff }
  ol { width: max-content; min-width: 100% }
  li { display: flex; min-height: 28px; align-items: center; padding-right: 16px; white-space: pre; transition: background .2s }
  li > i { flex: none; width: 40px; padding-right: 13px; text-align: right; font-style: normal; font-size: 13px; color: var(--com) }
  .on { background: var(--hl) }
</style>
