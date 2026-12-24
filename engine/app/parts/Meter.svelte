<script lang="ts">
  // a row of lights, one for each thing to do. Long rows are shortened, but never look finished or untouched when they are not.
  // Leave out the label if words beside it say the same.
  let { value, total, bad = 0, label, most = 40 }: { value: number; total: number; bad?: number; label?: string; most?: number } = $props();
  const lights = $derived(Math.min(total, most));
  const share = (n: number) => total <= most ? n : n && Math.min(n === total ? lights : lights - 1, Math.max(1, Math.round(n / total * lights)));
  const good = $derived(share(value)), wrong = $derived(share(bad));
</script>

<span class="meter" role={label ? "img" : undefined} aria-label={label} aria-hidden={!label}>{#each { length: lights } as _, i}<i class={{ good: i < good, wrong: i >= good && i < good + wrong }} style:--i={i}></i>{/each}</span>

<style>
  .meter { display: flex; gap: 2px; height: 12px; flex: 1; max-width: calc(var(--each, 14px) * 40) }
  i { flex: 1 1 0; max-width: var(--each, 14px); min-width: 2px; border-radius: 2px; background: var(--unlit, light-dark(#0b101326, #ffffff1c)); box-shadow: inset 0 1px 1px #0004; transition: background .25s calc(var(--i) * 28ms), box-shadow .25s calc(var(--i) * 28ms) }
  .good { background: var(--lit, var(--ok)); box-shadow: inset 0 1px #fff6, 0 0 7px color-mix(in srgb, var(--lit, var(--ok)) 55%, transparent) }
  .wrong { background: var(--err); box-shadow: inset 0 1px #fff6 }
</style>
