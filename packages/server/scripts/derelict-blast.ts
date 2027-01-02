/**
 * A sandbox server that keeps putting a derelict beside the first pilot and
 * breaking its core: for watching what that costs a browser.
 *
 *   PORT=2563 bun packages/server/scripts/derelict-blast.ts   (from the repo root)
 */
import { matchMaker } from "colyseus";
import { ROOM_NAME, isPilot } from "@openspace/shared";
import { ArenaRoom } from "../src/rooms/ArenaRoom.js";

process.env.DEV_SANDBOX ??= "1";
process.env.PIRATES ??= "0";
await import("../src/index.js");

/** Seconds it stands there before it goes, and how far off it turns up. */
const STANDS = Number(process.env.STANDS ?? 6);
const AWAY = Number(process.env.AWAY ?? 650);
let since = 0;

setInterval(() => {
  void (async () => {
    const [listing] = await matchMaker.query({ name: ROOM_NAME });
    const room = listing ? matchMaker.getLocalRoomById(listing.roomId) : null;
    if (!(room instanceof ArenaRoom)) return;
    const pilot = [...room.state.players.values()].find((p) => isPilot(p.id) && p.hp > 0);
    if (!pilot) return;
    const derelict = room["derelict"];
    const now = Date.now();
    if (!derelict.ship) {
      if (now - since < (STANDS + 4) * 1000) return;
      derelict.appear({ x: pilot.x + AWAY, y: pilot.y });
      since = now;
      console.log("[blast] derelict put beside", pilot.name);
    } else if (now - since > STANDS * 1000 && derelict.ship.hp > 0) {
      derelict.ship.hp = 0;
      console.log("[blast] core broken");
    }
  })();
}, 250);
