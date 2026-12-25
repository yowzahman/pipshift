import type { Coord, Dir } from "./types";

export const BOARD_SIZE = 9;
export const CHAMBER: Coord = { r: 4, c: 4 };

export const DIR_E: Dir = 0;
export const DIR_SE: Dir = 1;
export const DIR_SW: Dir = 2;
export const DIR_W: Dir = 3;
export const DIR_NW: Dir = 4;
export const DIR_NE: Dir = 5;

export const ALL_DIRS: readonly Dir[] = [
  DIR_E,
  DIR_SE,
  DIR_SW,
  DIR_W,
  DIR_NW,
  DIR_NE,
];

export const DIR_NAMES: Record<Dir, string> = {
  0: "E",
  1: "SE",
  2: "SW",
  3: "W",
  4: "NW",
  5: "NE",
};

const ROW_LETTERS = "ABCDEFGHI";

export function isChamber(coord: Coord): boolean {
  return coord.r === CHAMBER.r && coord.c === CHAMBER.c;
}

export function isInsideRows(r: number): boolean {
  return r >= 0 && r < BOARD_SIZE;
}

export function wrapCol(c: number): number {
  return ((c % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
}

export function sameCoord(a: Coord, b: Coord): boolean {
  return a.r === b.r && a.c === b.c;
}

export function coordKey(coord: Coord): string {
  return `${coord.r},${coord.c}`;
}

export function coordToLabel(coord: Coord): string {
  const row = ROW_LETTERS[coord.r];
  if (!row || coord.c < 0 || coord.c >= BOARD_SIZE) {
    throw new Error(`Invalid coordinate: (${coord.r}, ${coord.c})`);
  }
  return `${row}${coord.c + 1}`;
}

export function labelToCoord(label: string): Coord {
  const clean = label.trim().toUpperCase();
  if (!/^[A-I][1-9]$/.test(clean)) {
    throw new Error(`Invalid label: ${label}`);
  }
  return {
    r: ROW_LETTERS.indexOf(clean[0]),
    c: Number(clean[1]) - 1,
  };
}

/**
 * Top edge (row I, r=8) reflects NE->SE and NW->SW.
 * Bottom edge (row A, r=0) reflects SE->NE and SW->NW.
 */
export function reflectDirIfEdge(r: number, dir: Dir): Dir {
  if (r === BOARD_SIZE - 1) {
    if (dir === DIR_NE) return DIR_SE;
    if (dir === DIR_NW) return DIR_SW;
  } else if (r === 0) {
    if (dir === DIR_SE) return DIR_NE;
    if (dir === DIR_SW) return DIR_NW;
  }
  return dir;
}

/**
 * Starting moves cannot immediately point off the top or bottom edge on step 0.
 * Pieces already on A or I can still move sideways or inward; pieces hitting A or I
 * mid-move ricochet on the subsequent step.
 */
export function isValidInitialDir(r: number, dir: Dir): boolean {
  if (r === 0 && (dir === DIR_SE || dir === DIR_SW)) return false;
  if (r === BOARD_SIZE - 1 && (dir === DIR_NE || dir === DIR_NW)) return false;
  return true;
}

export interface StepResult {
  next: Coord;
  dir: Dir;
  wrapped: boolean;
  ricocheted: boolean;
}

/**
 * Single hex step with cylindrical wraparound (left/right) and edge ricochet (top/bottom).
 * Even 0-indexed rows (A, C, E, G, I) are shifted right by +0.5 hex width.
 * Odd 0-indexed rows (B, D, F, H) sit half a hex left (with B1, D1, F1, H1 wrapping).
 */
export function stepHex(coord: Coord, dir: Dir): StepResult {
  const effDir = reflectDirIfEdge(coord.r, dir);
  const ricocheted = effDir !== dir;
  const evenRow = coord.r % 2 === 0;

  let nr = coord.r;
  let rawC = coord.c;

  switch (effDir) {
    case DIR_E:
      rawC += 1;
      break;
    case DIR_W:
      rawC -= 1;
      break;
    case DIR_NE:
      nr += 1;
      rawC += evenRow ? 1 : 0;
      break;
    case DIR_NW:
      nr += 1;
      rawC += evenRow ? 0 : -1;
      break;
    case DIR_SE:
      nr -= 1;
      rawC += evenRow ? 1 : 0;
      break;
    case DIR_SW:
      nr -= 1;
      rawC += evenRow ? 0 : -1;
      break;
  }

  const wrapped = rawC < 0 || rawC >= BOARD_SIZE;
  const nc = wrapCol(rawC);

  return {
    next: { r: nr, c: nc },
    dir: effDir,
    wrapped,
    ricocheted,
  };
}

export interface NeighborInfo {
  coord: Coord;
  dir: Dir;
  wrapped: boolean;
}

export function getNeighbors(coord: Coord): NeighborInfo[] {
  const neighbors: NeighborInfo[] = [];
  for (const dir of ALL_DIRS) {
    if (!isValidInitialDir(coord.r, dir)) continue;
    const step = stepHex(coord, dir);
    neighbors.push({ coord: step.next, dir: step.dir, wrapped: step.wrapped });
  }
  return neighbors;
}

export function areAdjacent(a: Coord, b: Coord): boolean {
  if (sameCoord(a, b)) return false;
  return getNeighbors(a).some((n) => sameCoord(n.coord, b));
}

/**
 * Arrowhead reflection out of the Chamber (E5).
 * Relative to the direction of travel into E5, left exits counter-clockwise back out
 * and right exits clockwise back out onto the two hexes adjacent to both entry and E5.
 */
export function getChamberExitDirs(entryDir: Dir): {
  leftDir: Dir;
  rightDir: Dir;
} {
  return {
    leftDir: ((entryDir + 4) % 6) as Dir,
    rightDir: ((entryDir + 2) % 6) as Dir,
  };
}
