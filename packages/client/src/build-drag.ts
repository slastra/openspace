import type { HullCell } from "@openspace/shared";

/**
 * Laying modules by dragging: the run of cells under the cursor since the
 * button went down, to be built when it comes up. Going back over the run
 * takes the end of it off again. Cells that can't be built on are passed over,
 * so a drag can start on the ship and run outward.
 */
export interface BuildDrag {
  readonly cells: readonly HullCell[];
  moveTo(cell: HullCell): void;
}

/**
 * `fits` says whether a module can go on a cell once `run` is built.
 * `aim` is for a finger that came down off the ship: it is still looking for
 * its spot, so only the cell it ends on counts.
 */
export function createBuildDrag(
  start: HullCell,
  aim: boolean,
  fits: (cell: HullCell, run: readonly HullCell[]) => boolean,
): BuildDrag {
  const cells: HullCell[] = [];
  let at = start;
  const visit = (c: HullCell) => {
    const back = cells.findIndex((o) => o.gx === c.gx && o.gy === c.gy);
    if (back >= 0) cells.length = back + 1;
    else if (fits(c, cells)) cells.push(c);
  };
  visit(start);
  return {
    cells,
    moveTo(to) {
      if (to.gx === at.gx && to.gy === at.gy) return;
      if (aim) {
        at = to;
        cells.length = 0;
        visit(to);
        return;
      }
      // One edge at a time, however far the cursor got since the last frame,
      // so that each cell of the run touches the one before.
      while (to.gx !== at.gx || to.gy !== at.gy) {
        const dx = to.gx - at.gx;
        const dy = to.gy - at.gy;
        at = Math.abs(dx) >= Math.abs(dy) ? { gx: at.gx + Math.sign(dx), gy: at.gy } : { gx: at.gx, gy: at.gy + Math.sign(dy) };
        visit(at);
      }
    },
  };
}
