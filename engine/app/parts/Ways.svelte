<script lang="ts">
  // Merge or replace, drawn as cables: what is here and what is in the file, and which of them reach the result.
  import Cord from "./Cord.svelte";
  export type Way = "merge" | "replace";
  let { way = $bindable() }: { way: Way } = $props();
  const ways: { id: Way; title: string; about: string }[] = [
    { id: "merge", title: "Merge the two", about: "Keeps every answer and finished unit from both. Where both changed the same code, the newer version stays." },
    { id: "replace", title: "Replace what is here", about: "Everything becomes as it is in the file. What is only here goes away." },
  ];
</script>

<fieldset>
  <legend class="hidden">How to bring it in</legend>
  {#each ways as w (w.id)}
    <label class={{ picked: way === w.id }}>
      <input type="radio" name="way" value={w.id} bind:group={way} class="hidden" />
      <svg viewBox="0 0 190 96" width="190" height="96" aria-hidden="true">
        {#each [[52, 24], [52, 72], [166, 48]] as [x, y]}<circle class="ring" cx={x} cy={y} r="10" /><circle class="hole" cx={x} cy={y} r="5.5" />{/each}
        <text x="34" y="28.5">here</text><text x="34" y="76.5">file</text>
        {#if w.id === "merge"}<Cord d="M52,24C92,30 118,44 166,48" core="var(--cord-3)" width={6} />{:else}<g class="loose"><Cord d="M52,24C62,46 78,50 96,38" core="var(--cord-3)" width={6} /><circle class="plug" cx="96" cy="38" r="6.500" style:fill="var(--cord-3)" /></g>{/if}
        <Cord d="M52,72C92,82 126,66 166,48" core="var(--cord-1)" width={6} pulse={way === w.id ? w.id : undefined} />
        <circle class="plug" cx="52" cy="24" r="6.500" style:fill="var(--cord-3)" /><circle class="plug" cx="52" cy="72" r="6.500" style:fill="var(--cord-1)" /><circle class="plug" cx="166" cy="48" r="6.500" style:fill={w.id === "merge" ? "#eef1f0" : "var(--cord-1)"} />
      </svg>
      <span><b><i></i>{w.title}</b>{w.about}</span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr)); gap: 14px; margin: 18px 0 0; padding: 0; border: 0 }
  label { display: flex; align-items: center; gap: 18px; padding: 12px 20px 12px 10px; border: 1px solid var(--edge); border-radius: 9px; background: linear-gradient(var(--key), var(--key2)); box-shadow: 0 3px 0 var(--edge); cursor: pointer; font-size: 16px; line-height: 1.45; transition: transform .1s var(--out), box-shadow .1s var(--out) }
  .picked { transform: translateY(3px); border-color: var(--own); box-shadow: 0 0 0 2px var(--own) } label:has(:focus-visible) { outline: 3px solid var(--foc); outline-offset: 4px }
  b { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; font-weight: 640; font-size: 17px } i { flex: none; width: 13px; height: 13px; border-radius: 50%; background: light-dark(#0b10132e, #ffffff2b); box-shadow: inset 0 1px 2px #0006; transition: background .15s } .picked i { background: var(--own); box-shadow: 0 0 9px #ff5f1f99 }
  svg { flex: none; overflow: visible } text { font: 500 12px var(--fm); font-stretch: 85%; fill: var(--mut); text-anchor: end } .ring { fill: light-dark(#9aa5a9, #59656a); stroke: light-dark(#7d888d, #363f43); stroke-width: 1.5 } .hole { fill: #07090a } .plug { stroke: #14181a; stroke-width: 1.5 } .loose { opacity: .55 }
  @media (max-width: 520px) { label { flex-direction: column; align-items: start; padding: 14px 18px } }
</style>
