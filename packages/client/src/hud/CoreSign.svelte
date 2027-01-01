<script lang="ts" module>
  import type { CoreType } from "@openspace/shared";
  import { CORE_CSS } from "./core-colors.js";

  /** The signs placed cores wear (drawCoreSign in render/modules.ts), so what is
   *  picked here can be found again on the ship. */
  const SIGN: Record<CoreType, string> = {
    bastion: "M-5-5H5V1L0 6-5 1Z",
    fury: "M6 0-4-5.5V5.5Z",
    rift: "M-4-5 1 0-4 5M1-5 6 0 1 5",
    harvest: "M0-6 5-1 3 5H-3L-5-1Z",
  };
</script>

<script lang="ts">
  let { type }: { type: CoreType } = $props();
</script>

<svg viewBox="-8 -8 16 16" aria-hidden="true" style:color={CORE_CSS[type]}>
  <path d={SIGN[type]} class:line={type === "rift"} />
</svg>

<style>
  svg {
    width: 14px;
    height: 14px;
    flex: none;
  }
  path {
    fill: currentColor;
  }
  .line {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }
</style>
