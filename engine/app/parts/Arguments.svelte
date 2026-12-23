<script lang="ts">
  import { split } from "../arguments.ts";
  let { value = $bindable(), onrun }: { value: string; onrun: () => void } = $props();
  const id = $props.id(), open = $derived(!split(value));
</script>

<span class="arguments">
  <label for={id}>Arguments</label>
  <input {id} bind:value autocomplete="off" autocapitalize="off" spellcheck="false" aria-invalid={open} aria-describedby={open ? `${id}-why` : undefined} onkeydown={e => { if (e.key === "Enter" && !e.isComposing) onrun(); }} />
  {#if open}<span class="no" id="{id}-why">A quotation mark is not closed.</span>{/if}
</span>

<style>
  .arguments { display: inline-flex; align-items: center; gap: 6px 10px; flex: 1 1 260px; flex-wrap: wrap } label { font-size: 15px; color: var(--mut) }
  input { flex: 1 1 120px; min-height: 44px; padding: 0 12px; border: 1px solid var(--edge); border-radius: 7px; background: var(--key); font: 400 14px/1.4 var(--fm); font-stretch: 80% } .no { font-size: 15px }
</style>
