import type { CoreType } from "@openspace/shared";

/** What each type of core glows, for the HUD. Mirrors CORE_COLOR in render/palette.ts. */
export const CORE_CSS: Record<CoreType, string> = { bastion: "#aeaed1", fury: "#d8647e", rift: "#b4d4cf", harvest: "#f3be7c" };
