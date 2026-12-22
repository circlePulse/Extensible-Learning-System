<script lang="ts">
  // One cable: its shadow, its jacket and the light on it. Goes inside an svg.
  let { d, core, edge = "#14181a", width = 8, dash, pulse }: { d: string; core: string; edge?: string; width?: number; dash?: string; pulse?: unknown } = $props();
</script>

<path class="shade" {d} stroke-width={width + 2} />
<path {d} stroke={edge} stroke-width={width + 3} />
<path {d} stroke={core} stroke-width={width} stroke-dasharray={dash} />
{#if !dash && width > 4}<path class="shine" {d} stroke-width={width * .22} style:translate="0 {-width * .2}px" />{/if}
{#if pulse}{#key pulse}<path class="pulse" {d} pathLength="100" stroke-width={width * .5} />{/key}{/if}

<style>
  path { fill: none; stroke-linecap: round }
  .shade { stroke: #0b1013; opacity: .15; translate: 2px 6px } .shine { stroke: #fff; opacity: .42 }
  .pulse { stroke: #fffbe0; stroke-dasharray: 5 200; stroke-dashoffset: 6; animation: send .75s .5s cubic-bezier(.45, 0, .6, 1) both }
  @keyframes send { from { stroke-dashoffset: 6; opacity: 1 } 90% { opacity: 1 } to { stroke-dashoffset: -101; opacity: 0 } }
</style>
