<script lang="ts" module>
  // each unit folder brings its own icon
  const icons = import.meta.glob<string>("../../../units/*/icon.svg", { eager: true, query: "?raw", import: "default" });
  const plain = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="6"/></svg>';
</script>
<script lang="ts">
  let { type, size = 18 }: { type: string; size?: number } = $props();
</script>

<span class="glyph" style:--size="{size}px" aria-hidden="true">{@html icons[`../../../units/${type}/icon.svg`] ?? plain}</span>

<style>
  .glyph { flex: none; display: inline-grid; width: var(--size); height: var(--size) } .glyph :global(svg) { width: 100%; height: 100%; display: block }
</style>
