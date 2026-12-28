import { sfx } from "./audio.js";
import { hud } from "./hud/hudState.svelte.js";

/** Say why something the pilot asked for can't be done. */
export function refuse(text: string): void {
  hud.pushFeedEntry({ kind: "notice", text });
  sfx.play("deny");
}
