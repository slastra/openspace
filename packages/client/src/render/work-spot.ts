/** Where something is going on, and how much of it: what a sound that goes on
 *  needs to know. Filled anew each frame. */
export class WorkSpot {
  private n = 0;
  private sumX = 0;
  private sumY = 0;

  clear() {
    this.n = this.sumX = this.sumY = 0;
  }

  add(x: number, y: number) {
    this.n++;
    this.sumX += x;
    this.sumY += y;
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
