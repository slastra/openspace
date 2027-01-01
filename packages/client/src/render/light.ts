import type { Graphics } from "pixi.js";

/** Toward the light: up and to the left, on everything in the world. */
export const LIGHT = { x: -0.6, y: -0.8 };

type Point = readonly [x: number, y: number];

/** How much light the edge from `a` to `b` of a shape drawn clockwise on
 *  screen catches, from -1 (turned away) to 1 (facing it). */
export function facing(a: Point, b: Point): number {
  const nx = b[1] - a[1];
  const ny = a[0] - b[0];
  return (nx * LIGHT.x + ny * LIGHT.y) / (Math.hypot(nx, ny) || 1);
}

/** Rim a shape drawn clockwise: bright where it faces the light, dark where
 *  it is turned away. `turn` is how far the shape itself has been turned. */
export function rim(g: Graphics, points: readonly Point[], bright: number, width: number, turn = 0) {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const turned = points.map(([x, y]) => [x * cos - y * sin, x * sin + y * cos] as const);
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    const lit = facing(turned[i]!, turned[j]!);
    g.moveTo(points[i]![0], points[i]![1])
      .lineTo(points[j]![0], points[j]![1])
      .stroke({ color: lit > 0 ? bright : 0x000000, width, alpha: lit > 0 ? 0.45 + 0.55 * lit : 0.5, cap: "round" });
  }
}
