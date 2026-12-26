import { expect, test } from "bun:test";
import { waterCells } from "../src/world-detail";
import { coveredSquare } from "../src/ground-overlay";
import { placeholderPixels } from "../src/satellite";

const box = (a: number, b: number, c: number, d: number) => new Float32Array([a, b, c, b, c, d, a, d, a, b]);
const layer = (...rings: Float32Array[][]) => ({ extent: 4096, features: rings.map((r) => ({ type: 3 as const, properties: {}, rings: r })) });

test("open sea is wet everywhere, and a dry tile has no mask", () => {
  const wet = waterCells(layer([box(-64, -64, 4160, 4160)]), 4096)!;
  for (const [x, y] of [[0, 0], [2048, 2048], [4095, 4095], [4096, 0]]) expect(wet(x, y)).toBe(true);
  expect(waterCells(undefined, 4096)).toBeNull();
});
test("islands stay dry and overlapping water stays wet", () => {
  const wet = waterCells(layer([box(0, 0, 2048, 4096), box(512, 512, 1024, 1024)], [box(1500, 0, 3000, 4096)]), 4096)!;
  expect(wet(768, 768)).toBe(false); expect(wet(256, 256)).toBe(true); expect(wet(1800, 2000)).toBe(true); expect(wet(3500, 2000)).toBe(false);
});
test("the grey no-data card is told apart from sea, snow and cloud", () => {
  const flat = (r: number, g: number, b: number) => Array.from({ length: 1024 }, () => [r, g, b, 255]).flat();
  expect(placeholderPixels(flat(204, 204, 204))).toBe(true);
  for (const c of [[8, 26, 38], [250, 250, 250], [190, 198, 210]] as const) expect(placeholderPixels(flat(...c))).toBe(false);
});
test("the mapped square grows only while every tile in it is loaded", () => {
  const grid = (k: number) => { const out = []; for (let x = -k; x <= k; x++) for (let y = -k; y <= k; y++) out.push({ x: 100 + x, y: 50 + y }); return out; };
  expect(coveredSquare(100, 50, grid(2))).toEqual([98, 48, 5]);
  expect(coveredSquare(100, 50, grid(2).filter((t) => t.x !== 102 || t.y !== 52))).toEqual([99, 49, 3]);
  expect(coveredSquare(100, 50, [])).toEqual([0, 0, 0]);
});
