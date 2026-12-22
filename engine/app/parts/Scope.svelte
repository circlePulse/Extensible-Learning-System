<script lang="ts">
  // The line on the display while something is being compiled or run. It is flat when nothing is.
  let { busy }: { busy: boolean } = $props();
  const wave = Array.from({ length: 121 }, (_, i) => `${i ? "L" : "M"}${i * 4} ${(20 + 13 * Math.sin(i / 40 * 2 * Math.PI * 3) * Math.sin(i / 40 * Math.PI) ** 2).toFixed(1)}`).join("");
</script>

<div class={["scope", { busy }]} aria-hidden="true"><svg viewBox="0 0 320 40" preserveAspectRatio="none"><path d={wave} /></svg></div>

<style>
  .scope { height: 40px; overflow: hidden; border-radius: 4px; background: repeating-linear-gradient(90deg, light-dark(#1a220d17, #d9ecae14) 0 1px, #0000 1px 24px), linear-gradient(light-dark(#1a220d26, #d9ecae22), light-dark(#1a220d26, #d9ecae22)) 0 50% / 100% 1px no-repeat }
  svg { width: 100%; height: 100% } path { fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; vector-effect: non-scaling-stroke; transform: scaleY(.02); transform-origin: 0 20px; transition: transform .25s } .busy path { transform: none; transition: none; animation: run .8s linear infinite } @keyframes run { to { translate: -160px 0 } }
</style>
