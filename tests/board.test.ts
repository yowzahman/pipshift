import { describe, expect, it } from "vitest";
import {
  CHAMBER,
  DIR_E,
  DIR_NE,
  DIR_NW,
  DIR_SE,
  DIR_SW,
  DIR_W,
  areAdjacent,
  coordToLabel,
  getChamberExitDirs,
  isValidInitialDir,
  labelToCoord,
  stepHex,
} from "../src/engine/board";
import type { Dir } from "../src/engine/types";

function walk(startLabel: string, dir: Dir, steps: number): string {
  let cur = labelToCoord(startLabel);
  let curDir = dir;
  for (let i = 0; i < steps; i++) {
    const res = stepHex(cur, curDir);
    cur = res.next;
    curDir = res.dir;
  }
  return coordToLabel(cur);
}

describe("board geometry (official Chase rulebook examples)", () => {
  it("maps coordinates symmetrically between labels and indices", () => {
    expect(coordToLabel({ r: 0, c: 0 })).toBe("A1");
    expect(coordToLabel({ r: 4, c: 4 })).toBe("E5");
    expect(coordToLabel({ r: 8, c: 8 })).toBe("I9");
    expect(labelToCoord("E5")).toEqual(CHAMBER);
    expect(labelToCoord("d9")).toEqual({ r: 3, c: 8 });
  });

  it("matches official straight-line opening moves", () => {
    expect(walk("A3", DIR_NE, 3)).toBe("D5");
    expect(walk("A8", DIR_NW, 2)).toBe("C7");
    expect(walk("A5", DIR_NE, 5)).toBe("F8");
  });

  it("matches official top/bottom ricochet examples", () => {
    expect(walk("B1", DIR_SE, 6)).toBe("F4");
    expect(walk("F4", DIR_NW, 5)).toBe("G1");
  });

  it("matches official wraparound + ricochet example", () => {
    expect(walk("D9", DIR_SE, 6)).toBe("D3");
  });

  it("wraps cylindrical left/right adjacency seamlessly", () => {
    expect(areAdjacent(labelToCoord("A1"), labelToCoord("A9"))).toBe(true);
    expect(areAdjacent(labelToCoord("B1"), labelToCoord("B9"))).toBe(true);
    expect(areAdjacent(labelToCoord("C9"), labelToCoord("B1"))).toBe(true);
    expect(areAdjacent(labelToCoord("B1"), labelToCoord("C9"))).toBe(true);
    expect(areAdjacent(labelToCoord("A1"), labelToCoord("I1"))).toBe(false);
  });

  it("disallows initial directions heading immediately off top/bottom edges", () => {
    expect(isValidInitialDir(0, DIR_SE)).toBe(false);
    expect(isValidInitialDir(0, DIR_SW)).toBe(false);
    expect(isValidInitialDir(0, DIR_E)).toBe(true);
    expect(isValidInitialDir(0, DIR_NE)).toBe(true);
    expect(isValidInitialDir(8, DIR_NE)).toBe(false);
    expect(isValidInitialDir(8, DIR_NW)).toBe(false);
    expect(isValidInitialDir(8, DIR_SE)).toBe(true);
    expect(isValidInitialDir(8, DIR_W)).toBe(true);
  });

  it("computes official Chamber arrowhead exit pairs (Large exits Left)", () => {
    // Entering E5 from E4 heading East -> Left=F5 (NW), Right=D5 (SW)
    const fromE4 = getChamberExitDirs(DIR_E);
    expect(coordToLabel(stepHex(CHAMBER, fromE4.leftDir).next)).toBe("F5");
    expect(coordToLabel(stepHex(CHAMBER, fromE4.rightDir).next)).toBe("D5");

    // Entering E5 from F5 heading SE -> Left=F6 (NE), Right=E4 (W)
    const fromF5 = getChamberExitDirs(DIR_SE);
    expect(coordToLabel(stepHex(CHAMBER, fromF5.leftDir).next)).toBe("F6");
    expect(coordToLabel(stepHex(CHAMBER, fromF5.rightDir).next)).toBe("E4");

    // Entering E5 from D6 heading NW -> Left=D5 (SW), Right=E6 (E)
    const fromD6 = getChamberExitDirs(DIR_NW);
    expect(coordToLabel(stepHex(CHAMBER, fromD6.leftDir).next)).toBe("D5");
    expect(coordToLabel(stepHex(CHAMBER, fromD6.rightDir).next)).toBe("E6");
  });
});
