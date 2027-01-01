/** Where something is going on, and how much of it: what a sound that goes on
 *  needs to know. Filled anew each frame. */
export class WorkSpot {
  private n = 0;
  private sumX = 0;
  private sumY = 0;
  private readonly marks = new Map<string, { x: number; y: number; until: number }>();

  clear() {
    this.n = this.sumX = this.sumY = 0;
  }

  add(x: number, y: number) {
    this.n++;
    this.sumX += x;
    this.sumY += y;
  }

  /** Something that comes in strokes, a saw's bites for one: it counts for
   *  as long as `ms` after each. */
  mark(id: string, x: number, y: number, ms: number) {
    this.marks.set(id, { x, y, until: performance.now() + ms });
  }

  /** Count the strokes that still last: once a frame, in place of clear(). */
  settle() {
    this.clear();
    const now = performance.now();
    for (const [id, m] of this.marks) {
      if (m.until < now) this.marks.delete(id);
      else this.add(m.x, m.y);
    }
  }

  /** 0 for none, half for two, toward 1 for many. */
  get strength(): number {
    return 1 - 0.7 ** this.n;
  }

  get x(): number {
    return this.n > 0 ? this.sumX / this.n : 0;
  }

  get y(): number {
    return this.n > 0 ? this.sumY / this.n : 0;
  }
}
