import {
  BOARD_SIZE,
  CHAMBER,
  DIR_E,
  DIR_NE,
  DIR_SE,
  coordKey,
  coordToLabel,
  getNeighbors,
  isChamber,
  sameCoord,
} from "../engine/board";
import { PLAYER_NAMES } from "../engine/brand";
import type {
  Coord,
  Die,
  GameState,
  LastAbsorptionHighlight,
  MovePreview,
  Player,
} from "../engine/types";

const SVG_NS = "http://www.w3.org/2000/svg";

const R = 36;
const HEX_W = Math.sqrt(3) * R; // ~62.354
const ROW_H = 1.5 * R; // 54
const SEAM_LEFT = 56;
const SEAM_RIGHT = SEAM_LEFT + BOARD_SIZE * HEX_W;
const TOP_Y = 50;
const BOTTOM_Y = TOP_Y + (BOARD_SIZE - 1) * ROW_H;
const BOARD_MID_X = (SEAM_LEFT + SEAM_RIGHT) / 2;
const BOARD_MID_Y = (TOP_Y + BOTTOM_Y) / 2;
const VIEW_W = SEAM_RIGHT + 58;
const VIEW_H = BOTTOM_Y + 66;
const DIE_SIZE = 34;
const DIE_Y_OFFSET = -2.5;

export const BOARD_METRICS = {
  R,
  HEX_W,
  ROW_H,
  SEAM_LEFT,
  SEAM_RIGHT,
  BOARD_W: SEAM_RIGHT - SEAM_LEFT,
  TOP_Y,
  BOTTOM_Y,
  BOARD_MID_X,
  BOARD_MID_Y,
  VIEW_W,
  VIEW_H,
  DIE_SIZE,
  DIE_Y_OFFSET,
} as const;

const ROW_LETTERS = "ABCDEFGHI";

const PIP_LAYOUTS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [
    [-0.5, -0.5],
    [0.5, 0.5],
  ],
  3: [
    [-0.5, -0.5],
    [0, 0],
    [0.5, 0.5],
  ],
  4: [
    [-0.5, -0.5],
    [0.5, -0.5],
    [-0.5, 0.5],
    [0.5, 0.5],
  ],
  5: [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0, 0],
    [-0.5, 0.5],
    [0.5, 0.5],
  ],
  6: [
    [-0.5, -0.56],
    [0.5, -0.56],
    [-0.5, 0],
    [0.5, 0],
    [-0.5, 0.56],
    [0.5, 0.56],
  ],
};

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

const el = svgEl;

export function rawHexCenter(r: number, c: number): { x: number; y: number } {
  const rowOffset = r % 2 === 0 ? 0.5 * HEX_W : 0;
  return {
    x: SEAM_LEFT + rowOffset + c * HEX_W,
    y: TOP_Y + (BOARD_SIZE - 1 - r) * ROW_H,
  };
}

export function transformPoint(
  x: number,
  y: number,
  flipped: boolean,
): { x: number; y: number } {
  if (!flipped) return { x, y };
  return {
    x: 2 * BOARD_MID_X - x,
    y: 2 * BOARD_MID_Y - y,
  };
}

export function hexCenter(
  coord: Coord,
  flipped: boolean,
): { x: number; y: number } {
  const raw = rawHexCenter(coord.r, coord.c);
  return transformPoint(raw.x, raw.y, flipped);
}

function hexPoints(cx: number, cy: number, radius = R): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(
      `${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`,
    );
  }
  return pts.join(" ");
}

export function buildDieNode(
  die: Die,
  cx: number,
  cy: number,
  size: number,
  isSelected: boolean,
  isMirror: boolean,
): SVGGElement {
  const g = el("g", {
    class: "die-group",
    transform: `translate(${cx.toFixed(2)}, ${cy.toFixed(2)})${isSelected ? " scale(1.08)" : ""}`,
    opacity: isMirror ? 0.52 : 1,
    "pointer-events": "none",
  });

  const half = size / 2;
  const radius = size * 0.24;
  const fill = die.owner === 1 ? "#FF6B00" : "#7C3AED";
  const bevel = die.owner === 1 ? "#C74B00" : "#5B21B6";
  const rim = isSelected ? "#172033" : bevel;

  // Drop bevel underneath for tactile die thickness
  g.appendChild(
    el("rect", {
      x: -half,
      y: -half + 3.2,
      width: size,
      height: size,
      rx: radius,
      fill: bevel,
      opacity: 0.9,
    }),
  );

  // Main face
  g.appendChild(
    el("rect", {
      x: -half,
      y: -half,
      width: size,
      height: size,
      rx: radius,
      fill,
      stroke: rim,
      "stroke-width": isSelected ? 2.6 : 1.5,
    }),
  );

  // Subtle top sheen
  g.appendChild(
    el("rect", {
      x: -half + 3,
      y: -half + 2.5,
      width: size - 6,
      height: size * 0.36,
      rx: radius * 0.7,
      fill: "#FFFFFF",
      opacity: 0.16,
    }),
  );

  // Pips
  const pips = PIP_LAYOUTS[die.value] ?? [];
  const spread = size * 0.44;
  const pipR = die.value === 1 ? size * 0.135 : size * 0.1;
  for (const [px, py] of pips) {
    g.appendChild(
      el("circle", {
        cx: (px * spread).toFixed(2),
        cy: (py * spread).toFixed(2),
        r: pipR.toFixed(2),
        fill: "#FFFFFF",
      }),
    );
  }

  return g;
}

export type BoardConfirmOverlay =
  | { type: "exchange"; from: Coord; to: Coord }
  | { type: "absorb"; coord: Coord; delta: number };

function drawTrimmedSegment(
  layer: SVGGElement,
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  segColor: string,
  strokeWidth: number,
  opacity: number,
  dash: string,
  arrowEnd: boolean,
  startTrim = 0,
  endTrim = 0,
  ah = 10,
  aw = 6,
): void {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len <= startTrim + endTrim + 2) return;

  const ux = dx / len;
  const uy = dy / len;
  const sx = p1.x + ux * startTrim;
  const sy = p1.y + uy * startTrim;
  const tipX = p2.x - ux * endTrim;
  const tipY = p2.y - uy * endTrim;

  // When drawing an arrowhead, stop the line cleanly inside the arrowhead base
  // so rounded stroke caps never poke past the tip or onto a die face.
  const lineEndX = arrowEnd ? tipX - ux * (ah * 0.72) : tipX;
  const lineEndY = arrowEnd ? tipY - uy * (ah * 0.72) : tipY;

  if ((lineEndX - sx) * ux + (lineEndY - sy) * uy > 0.5) {
    const attrs: Record<string, string | number> = {
      x1: sx.toFixed(2),
      y1: sy.toFixed(2),
      x2: lineEndX.toFixed(2),
      y2: lineEndY.toFixed(2),
      stroke: segColor,
      "stroke-width": strokeWidth,
      "stroke-linecap": arrowEnd ? "butt" : "round",
      opacity,
    };
    if (dash) attrs["stroke-dasharray"] = dash;
    layer.appendChild(el("line", attrs));
  }

  if (arrowEnd) {
    const bx = tipX - ux * ah;
    const by = tipY - uy * ah;
    layer.appendChild(
      el("polygon", {
        points: `${tipX.toFixed(2)},${tipY.toFixed(2)} ${(bx - uy * aw).toFixed(2)},${(by + ux * aw).toFixed(2)} ${(bx + uy * aw).toFixed(2)},${(by - ux * aw).toFixed(2)}`,
        fill: segColor,
        opacity,
      }),
    );
  }
}

function drawPreviewOverlay(
  layer: SVGGElement,
  state: GameState,
  preview: MovePreview,
  flipped: boolean,
  isLastMove: boolean,
): void {
  const color =
    preview.kind === "chamber"
      ? "#D97706"
      : preview.kind === "capture"
        ? "#E11D74"
        : preview.kind === "bump"
          ? "#0284C7"
          : "#059669";

  const strokeWidth = isLastMove ? 3.2 : 4.2;
  const opacity = isLastMove ? 0.62 : 0.92;
  const dash = isLastMove ? "6 5" : "";
  const isOccupied = (coord: Coord): boolean =>
    Boolean(state.board[coord.r]?.[coord.c]);

  const drawSegment = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    segColor: string,
    arrowEnd: boolean,
    startTrim = 0,
    endTrim = 0,
  ) => {
    drawTrimmedSegment(
      layer,
      p1,
      p2,
      segColor,
      strokeWidth,
      opacity,
      dash,
      arrowEnd,
      startTrim,
      endTrim,
      10,
      6,
    );
  };

  let curCoord = preview.from;
  for (let i = 0; i < preview.path.length; i++) {
    const step = preview.path[i];
    const isFirst = i === 0;
    const isFinal = i === preview.path.length - 1;
    const raw1 = rawHexCenter(curCoord.r, curCoord.c);
    const raw2 = rawHexCenter(step.coord.r, step.coord.c);
    const startTrim = isFirst && isOccupied(curCoord) ? 21 : 0;
    const endTrim =
      isFinal
        ? isLastMove || isOccupied(step.coord)
          ? 22
          : isChamber(step.coord)
            ? 14
            : 8
        : 0;

    if (step.wrapped) {
      const goingRight =
        step.dir === DIR_E || step.dir === DIR_NE || step.dir === DIR_SE;
      const exitX = goingRight ? SEAM_RIGHT : SEAM_LEFT;
      const enterX = goingRight ? SEAM_LEFT : SEAM_RIGHT;
      const midY = (raw1.y + raw2.y) / 2;

      const t1 = transformPoint(raw1.x, raw1.y, flipped);
      const tExit = transformPoint(exitX, midY, flipped);
      const tEnter = transformPoint(enterX, midY, flipped);
      const t2 = transformPoint(raw2.x, raw2.y, flipped);

      drawSegment(t1, tExit, color, false, startTrim, 0);
      layer.appendChild(
        el("circle", {
          cx: tExit.x.toFixed(2),
          cy: tExit.y.toFixed(2),
          r: 4.5,
          fill: "#06B6D4",
          stroke: "#FFFFFF",
          "stroke-width": 1.5,
        }),
      );
      layer.appendChild(
        el("circle", {
          cx: tEnter.x.toFixed(2),
          cy: tEnter.y.toFixed(2),
          r: 4.5,
          fill: "#06B6D4",
          stroke: "#FFFFFF",
          "stroke-width": 1.5,
        }),
      );
      drawSegment(tEnter, t2, color, isFinal, 0, endTrim);
    } else {
      const t1 = transformPoint(raw1.x, raw1.y, flipped);
      const t2 = transformPoint(raw2.x, raw2.y, flipped);
      drawSegment(t1, t2, color, isFinal, startTrim, endTrim);
    }

    if (step.ricocheted && !isLastMove) {
      const rawPt = rawHexCenter(curCoord.r, curCoord.c);
      const bounceY = curCoord.r === BOARD_SIZE - 1 ? rawPt.y - R * 0.78 : rawPt.y + R * 0.78;
      const pt = transformPoint(rawPt.x, bounceY, flipped);
      layer.appendChild(
        el("circle", {
          cx: pt.x.toFixed(2),
          cy: pt.y.toFixed(2),
          r: 5.5,
          fill: "#FFB800",
          stroke: "#FFFFFF",
          "stroke-width": 1.8,
        }),
      );
    }

    curCoord = step.coord;
  }

  // Draw bump chain arrows
  for (const bump of preview.bumps) {
    const raw1 = rawHexCenter(bump.from.r, bump.from.c);
    const raw2 = rawHexCenter(bump.to.r, bump.to.c);
    const bumpColor = bump.captured ? "#E11D74" : "#0284C7";
    const startTrim = isOccupied(bump.from) ? 21 : 0;
    const endTrim = isLastMove || isOccupied(bump.to) ? 22 : 8;

    if (bump.wrapped) {
      const goingRight = raw2.x < raw1.x;
      const exitX = goingRight ? SEAM_RIGHT : SEAM_LEFT;
      const enterX = goingRight ? SEAM_LEFT : SEAM_RIGHT;
      const midY = (raw1.y + raw2.y) / 2;
      drawSegment(
        transformPoint(raw1.x, raw1.y, flipped),
        transformPoint(exitX, midY, flipped),
        bumpColor,
        false,
        startTrim,
        0,
      );
      drawSegment(
        transformPoint(enterX, midY, flipped),
        transformPoint(raw2.x, raw2.y, flipped),
        bumpColor,
        true,
        0,
        endTrim,
      );
    } else {
      drawSegment(
        transformPoint(raw1.x, raw1.y, flipped),
        transformPoint(raw2.x, raw2.y, flipped),
        bumpColor,
        true,
        startTrim,
        endTrim,
      );
    }
  }

  // Chamber split arrowhead badges showing exact resulting values
  if (preview.chamberSplit && !isLastMove) {
    const chCenter = hexCenter(CHAMBER, flipped);
    const drawSplitBadge = (target: Coord, val: number, label: string) => {
      const pt = hexCenter(target, flipped);
      drawSegment(
        chCenter,
        pt,
        "#D97706",
        true,
        0,
        isOccupied(target) ? 22 : 8,
      );

      const pill = el("g", {
        transform: `translate(${pt.x.toFixed(2)}, ${(pt.y - 24).toFixed(2)})`,
      });
      pill.appendChild(
        el("rect", {
          x: -24,
          y: -11,
          width: 48,
          height: 20,
          rx: 10,
          fill: "#172033",
          stroke: "#FFB800",
          "stroke-width": 1.6,
        }),
      );
      const txt = el("text", {
        x: 0,
        y: 3.5,
        "text-anchor": "middle",
        "font-family": "Plus Jakarta Sans, sans-serif",
        "font-size": 11,
        "font-weight": 700,
        fill: "#FFFFFF",
      });
      txt.textContent = `${label} ${val}`;
      pill.appendChild(txt);
      layer.appendChild(pill);
    };

    drawSplitBadge(preview.chamberSplit.leftCoord, preview.chamberSplit.leftValue, "L:");
    if (preview.chamberSplit.didSplit && preview.chamberSplit.rightCoord && preview.chamberSplit.rightValue) {
      drawSplitBadge(preview.chamberSplit.rightCoord, preview.chamberSplit.rightValue, "R:");
    }
  }
}

function drawLastExchangeOverlay(
  layer: SVGGElement,
  from: Coord,
  to: Coord,
  flipped: boolean,
  isPreview = false,
): void {
  const segColor = "#4F46E5";
  const strokeWidth = isPreview ? 4.2 : 3.2;
  const opacity = isPreview ? 0.92 : 0.62;
  const dash = isPreview ? "" : "5 4";

  const drawSeg = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    arrowEnd: boolean,
    startTrim = 0,
    endTrim = 0,
  ) => {
    drawTrimmedSegment(
      layer,
      p1,
      p2,
      segColor,
      strokeWidth,
      opacity,
      dash,
      arrowEnd,
      startTrim,
      endTrim,
      9,
      5.5,
    );
  };

  const neighbor = getNeighbors(from).find((n) => sameCoord(n.coord, to));
  const raw1 = rawHexCenter(from.r, from.c);
  const raw2 = rawHexCenter(to.r, to.c);

  if (neighbor?.wrapped) {
    const goingRight =
      neighbor.dir === DIR_E ||
      neighbor.dir === DIR_NE ||
      neighbor.dir === DIR_SE;
    const exitX = goingRight ? SEAM_RIGHT : SEAM_LEFT;
    const enterX = goingRight ? SEAM_LEFT : SEAM_RIGHT;
    const midY = (raw1.y + raw2.y) / 2;

    const t1 = transformPoint(raw1.x, raw1.y, flipped);
    const tExit = transformPoint(exitX, midY, flipped);
    const tEnter = transformPoint(enterX, midY, flipped);
    const t2 = transformPoint(raw2.x, raw2.y, flipped);

    drawSeg(t1, tExit, false, 21, 0);
    layer.appendChild(
      el("circle", {
        cx: tExit.x.toFixed(2),
        cy: tExit.y.toFixed(2),
        r: 4,
        fill: "#06B6D4",
        stroke: "#FFFFFF",
        "stroke-width": 1.4,
      }),
    );
    layer.appendChild(
      el("circle", {
        cx: tEnter.x.toFixed(2),
        cy: tEnter.y.toFixed(2),
        r: 4,
        fill: "#06B6D4",
        stroke: "#FFFFFF",
        "stroke-width": 1.4,
      }),
    );
    drawSeg(tEnter, t2, true, 0, 21);
  } else {
    drawSeg(
      transformPoint(raw1.x, raw1.y, flipped),
      transformPoint(raw2.x, raw2.y, flipped),
      true,
      21,
      21,
    );
  }
}

function drawAbsorbConfirmOverlay(
  layer: SVGGElement,
  coord: Coord,
  delta: number,
  flipped: boolean,
): void {
  const pt = hexCenter(coord, flipped);
  layer.appendChild(
    el("circle", {
      cx: pt.x.toFixed(2),
      cy: (pt.y + DIE_Y_OFFSET).toFixed(2),
      r: 23.5,
      fill: "none",
      stroke: "#F59E0B",
      "stroke-width": 3.8,
      opacity: 0.96,
    }),
  );
  const pill = el("g", {
    transform: `translate(${(pt.x + 15.5).toFixed(1)}, ${(pt.y - 20.5).toFixed(1)})`,
  });
  pill.appendChild(
    el("rect", {
      x: -14,
      y: -8.5,
      width: 28,
      height: 17,
      rx: 8.5,
      fill: "#B45309",
      stroke: "#FEF3C7",
      "stroke-width": 1.6,
    }),
  );
  const txt = el("text", {
    x: 0,
    y: 3.5,
    "text-anchor": "middle",
    "font-family": "Plus Jakarta Sans, sans-serif",
    "font-size": 10,
    "font-weight": 800,
    fill: "#FFFFFF",
  });
  txt.textContent = `+${delta}`;
  pill.appendChild(txt);
  layer.appendChild(pill);
}

export function shouldTriggerHoverPreview(pointerType: string): boolean {
  return pointerType === "mouse";
}

function renderPreviewLayers(
  lastMoveLayer: SVGGElement,
  previewLayer: SVGGElement,
  state: GameState,
  hoveredPreview: MovePreview | null,
  flipped: boolean,
  hideLastMoveOverlay: boolean,
  confirmOverlay: BoardConfirmOverlay | null = null,
): void {
  if (!hideLastMoveOverlay && !hoveredPreview && !confirmOverlay) {
    if (state.lastMovePreview) {
      drawPreviewOverlay(lastMoveLayer, state, state.lastMovePreview, flipped, true);
    } else {
      const lastEntry = state.history[state.history.length - 1];
      if (lastEntry?.action.type === "exchange") {
        drawLastExchangeOverlay(
          lastMoveLayer,
          lastEntry.action.from,
          lastEntry.action.to,
          flipped,
          false,
        );
      }
    }
  }
  if (hoveredPreview) {
    drawPreviewOverlay(previewLayer, state, hoveredPreview, flipped, false);
  }
  if (confirmOverlay) {
    if (confirmOverlay.type === "exchange") {
      drawLastExchangeOverlay(
        previewLayer,
        confirmOverlay.from,
        confirmOverlay.to,
        flipped,
        true,
      );
    } else {
      drawAbsorbConfirmOverlay(
        previewLayer,
        confirmOverlay.coord,
        confirmOverlay.delta,
        flipped,
      );
    }
  }
}

export function updateBoardHoverPreview(
  svg: SVGSVGElement,
  state: GameState,
  hoveredPreview: MovePreview | null,
  flipped: boolean,
  hideLastMoveOverlay = false,
  confirmOverlay: BoardConfirmOverlay | null = null,
): void {
  const lastMoveLayer = svg.querySelector("g.last-move-layer") as SVGGElement | null;
  const previewLayer = svg.querySelector("g.preview-layer") as SVGGElement | null;
  if (!previewLayer) return;
  lastMoveLayer?.replaceChildren();
  previewLayer.replaceChildren();
  renderPreviewLayers(
    lastMoveLayer ?? previewLayer,
    previewLayer,
    state,
    hoveredPreview,
    flipped,
    hideLastMoveOverlay,
    confirmOverlay,
  );
}

export interface BoardRenderOptions {
  state: GameState;
  selectedCoord: Coord | null;
  legalMoves: MovePreview[];
  exchangePartners: Coord[];
  hoveredPreview: MovePreview | null;
  confirmOverlay?: BoardConfirmOverlay | null;
  flipped: boolean;
  interactivePlayer: Player | null;
  playerNames?: Record<Player, string>;
  allowInspectAllDice?: boolean;
  hiddenDieCoords?: ReadonlySet<string>;
  hideLastMoveOverlay?: boolean;
  draggableGiverCoords?: ReadonlySet<string>;
  onHexClick: (coord: Coord) => void;
  onHexHover: (preview: MovePreview | null) => void;
}

export function renderHexBoard(
  container: HTMLElement,
  opts: BoardRenderOptions,
): SVGSVGElement {
  const {
    state,
    selectedCoord,
    legalMoves,
    exchangePartners,
    hoveredPreview,
    confirmOverlay = null,
    flipped,
    interactivePlayer,
    playerNames = PLAYER_NAMES,
    allowInspectAllDice = false,
    hiddenDieCoords,
    hideLastMoveOverlay = false,
    draggableGiverCoords,
    onHexClick,
    onHexHover,
  } = opts;

  const svg = el("svg", {
    class: "board-svg",
    viewBox: `0 0 ${VIEW_W.toFixed(1)} ${VIEW_H.toFixed(1)}`,
    role: "img",
    "aria-label": "9 by 9 cylindrical hexagonal game board",
  });

  // Clip animated portal-wrapping dice cleanly inside cylinder region before row labels
  const defs = el("defs");
  const clipPath = el("clipPath", { id: "board-cylinder-clip" });
  clipPath.appendChild(
    el("rect", {
      x: (SEAM_LEFT - 26).toFixed(1),
      y: (TOP_Y - R - 20).toFixed(1),
      width: (SEAM_RIGHT - SEAM_LEFT + 52).toFixed(1),
      height: (BOTTOM_Y - TOP_Y + 2 * R + 40).toFixed(1),
    }),
  );
  defs.appendChild(clipPath);
  svg.appendChild(defs);

  // Rail bars for top & bottom ricochet edges
  const topRailY = TOP_Y - R - 7;
  const bottomRailY = BOTTOM_Y + R + 1;
  svg.appendChild(
    el("rect", {
      x: SEAM_LEFT - 12,
      y: topRailY,
      width: SEAM_RIGHT - SEAM_LEFT + 24,
      height: 7,
      rx: 3.5,
      fill: "#FFB800",
    }),
  );
  svg.appendChild(
    el("rect", {
      x: SEAM_LEFT - 12,
      y: bottomRailY,
      width: SEAM_RIGHT - SEAM_LEFT + 24,
      height: 7,
      rx: 3.5,
      fill: "#FFB800",
    }),
  );

  // Subtle background plate behind grid
  svg.appendChild(
    el("rect", {
      x: SEAM_LEFT,
      y: TOP_Y - R,
      width: SEAM_RIGHT - SEAM_LEFT,
      height: BOTTOM_Y - TOP_Y + 2 * R,
      fill: "#EBF2FC",
      opacity: 0.45,
    }),
  );

  const hexLayer = el("g", { class: "hex-layer" });
  const seamLayer = el("g", { class: "seam-layer", "pointer-events": "none" });
  const lastMoveLayer = el("g", { class: "last-move-layer", "pointer-events": "none" });
  const diceLayer = el("g", { class: "dice-layer", "pointer-events": "none" });
  const previewLayer = el("g", { class: "preview-layer", "pointer-events": "none" });
  const labelLayer = el("g", { class: "label-layer", "pointer-events": "none" });

  // Index interactive sets
  const moveByDest = new Map<string, MovePreview>();
  for (const m of legalMoves) {
    moveByDest.set(coordKey(m.to), m);
  }
  const exchangeSet = new Set(exchangePartners.map(coordKey));
  const eligibleAbsorbSet = new Set(
    (state.pendingAbsorption?.eligibleCoords ?? []).map(coordKey),
  );
  const lastHighlightSet = new Set(state.lastHighlightCoords.map(coordKey));
  const lastAbsorbedMap = new Map<string, LastAbsorptionHighlight>();
  for (const abs of state.lastAbsorbed ?? []) {
    lastAbsorbedMap.set(coordKey(abs.coord), abs);
  }

  const renderCell = (coord: Coord, drawX: number, drawY: number, isMirror: boolean) => {
    const key = coordKey(coord);
    const die = state.board[coord.r][coord.c];
    const isCh = isChamber(coord);
    const isSel = selectedCoord !== null && sameCoord(coord, selectedCoord);
    const moveTarget = moveByDest.get(key) ?? null;
    const isChamberTarget = isCh && moveTarget?.kind === "chamber";
    const isExPartner = exchangeSet.has(key);
    const isAbsorbTarget =
      state.pendingAbsorption !== null &&
      eligibleAbsorbSet.has(key) &&
      interactivePlayer === state.pendingAbsorption.player;
    const isLast = lastHighlightSet.has(key);
    const absorbedInfo =
      die && !hiddenDieCoords?.has(key) ? (lastAbsorbedMap.get(key) ?? null) : null;

    const canSelectDie =
      state.winner === null &&
      die !== null &&
      ((!state.pendingAbsorption &&
        interactivePlayer !== null &&
        die.owner === interactivePlayer) ||
        allowInspectAllDice);

    const clickable = Boolean(moveTarget || isAbsorbTarget || canSelectDie || isExPartner);

    let fill = (coord.r + coord.c) % 2 === 0 ? "#FFFFFF" : "#F3F7FD";
    let stroke = "#C8D7EC";
    let strokeWidth = 1.4;

    if (isCh) {
      fill = "#E0FAFF";
      stroke = "#0891B2";
      strokeWidth = 2.6;
    } else if (absorbedInfo && !moveTarget && !isSel && !isAbsorbTarget) {
      fill = "#FEF3C7";
      stroke = "#D97706";
      strokeWidth = 3;
    } else if (isLast && !moveTarget && !isSel) {
      fill = "#FFF7ED";
      stroke = "#F59E0B";
      strokeWidth = 2;
    }

    if (isExPartner && !moveTarget) {
      fill = "#EEF2FF";
      stroke = "#4F46E5";
      strokeWidth = 2.8;
    }

    if (isAbsorbTarget) {
      fill = "#FFFBEB";
      stroke = "#D97706";
      strokeWidth = 3.2;
    }

    if (moveTarget) {
      if (moveTarget.kind === "chamber") {
        fill = "#FDE047";
        stroke = "#B45309";
        strokeWidth = 4.2;
      } else if (moveTarget.kind === "capture") {
        fill = "#FFE4EE";
        stroke = "#E11D74";
        strokeWidth = 3;
      } else if (moveTarget.kind === "bump") {
        fill = "#E0F2FE";
        stroke = "#0284C7";
        strokeWidth = 3;
      } else {
        fill = "#DCFCE7";
        stroke = "#059669";
        strokeWidth = 3;
      }
    }

    if (isSel) {
      stroke = "#172033";
      strokeWidth = 3.2;
    }

    const label = coordToLabel(coord);
    let aria = `${label}`;
    if (isCh) aria += ", Split Core";
    if (die) aria += `, ${playerNames[die.owner]} die ${die.value}`;
    if (absorbedInfo) {
      const delta = absorbedInfo.toValue - absorbedInfo.fromValue;
      aria += `, boosted from ${absorbedInfo.fromValue} to ${absorbedInfo.toValue} (+${delta})`;
    }
    if (isAbsorbTarget) aria += ", click to reassign captured pips";
    else if (moveTarget) aria += `, ${moveTarget.kind} target`;

    const isDraggable = Boolean(draggableGiverCoords?.has(key));
    const cellGroup = el("g", {
      class: `hex-cell${clickable ? " is-clickable" : ""}${isDraggable ? " is-draggable" : ""}${isChamberTarget ? " is-chamber-target" : ""}${absorbedInfo && !moveTarget && !isSel && !isAbsorbTarget ? " is-absorbed-highlight" : ""}`,
      "data-coord": label,
      "data-r": coord.r,
      "data-c": coord.c,
      "data-mirror": isMirror ? "1" : "0",
      "aria-label": aria,
      opacity: isMirror ? 0.62 : 1,
    });

    if (clickable && !isMirror) {
      cellGroup.setAttribute("role", "button");
      cellGroup.setAttribute("tabindex", "0");
    }

    const poly = el("polygon", {
      class: "hex-poly",
      points: hexPoints(drawX, drawY, R - 1.1),
      fill,
      stroke,
      "stroke-width": strokeWidth,
      "stroke-linejoin": "round",
    });
    if (isMirror) {
      poly.setAttribute("stroke-dasharray", "4 3");
    }
    cellGroup.appendChild(poly);

    // Sunburst emblem inside Split Core
    if (isCh) {
      if (isChamberTarget) {
        cellGroup.appendChild(
          el("polygon", {
            class: "chamber-target-ring",
            points: hexPoints(drawX, drawY, R - 5.2),
            fill: "none",
            stroke: "#F59E0B",
            "stroke-width": 2.8,
            "stroke-linejoin": "round",
            "pointer-events": "none",
          }),
        );
      }
      const starPts: string[] = [];
      for (let i = 0; i < 12; i++) {
        const ang = (Math.PI / 6) * i - Math.PI / 2;
        const rad = isChamberTarget
          ? i % 2 === 0
            ? 19.5
            : 10
          : i % 2 === 0
            ? 15
            : 7.5;
        starPts.push(
          `${(drawX + rad * Math.cos(ang)).toFixed(1)},${(drawY + rad * Math.sin(ang)).toFixed(1)}`,
        );
      }
      cellGroup.appendChild(
        el("polygon", {
          points: starPts.join(" "),
          fill: isChamberTarget ? "#F59E0B" : "#00B8D4",
          opacity: isChamberTarget ? 0.68 : 0.34,
          "pointer-events": "none",
        }),
      );
      const chText = el("text", {
        x: drawX.toFixed(1),
        y: (drawY + 4).toFixed(1),
        "text-anchor": "middle",
        "font-family": "Space Grotesk, sans-serif",
        "font-size": isChamberTarget ? 11 : 10.5,
        "font-weight": isChamberTarget ? 800 : 700,
        fill: isChamberTarget ? "#78350F" : "#0E7490",
        "pointer-events": "none",
      });
      chText.textContent = "SPLIT";
      cellGroup.appendChild(chText);
    }

    // Small target dot for empty quiet move targets
    if (moveTarget && !die && !isCh) {
      cellGroup.appendChild(
        el("circle", {
          cx: drawX.toFixed(1),
          cy: drawY.toFixed(1),
          r: 7,
          fill: "#059669",
          opacity: 0.88,
          "pointer-events": "none",
        }),
      );
    }

    // Golden boost halo ring around dice that absorbed captured pips on the latest move
    if (absorbedInfo && die && !isAbsorbTarget) {
      cellGroup.appendChild(
        el("circle", {
          class: "absorbed-ring",
          cx: drawX.toFixed(1),
          cy: (drawY + DIE_Y_OFFSET).toFixed(1),
          r: 22.5,
          fill: "none",
          stroke: "#F59E0B",
          "stroke-width": 3,
          opacity: 0.92,
          "pointer-events": "none",
        }),
      );
    }

    // Reassignment ring badge for defender tie choice
    if (isAbsorbTarget && die) {
      cellGroup.appendChild(
        el("circle", {
          cx: drawX.toFixed(1),
          cy: (drawY + DIE_Y_OFFSET).toFixed(1),
          r: 23.5,
          fill: "none",
          stroke: "#D97706",
          "stroke-width": 3,
          "stroke-dasharray": "5 3",
          "pointer-events": "none",
        }),
      );
    }

    // Always-visible coordinate label inside every non-mirror hex (including occupied & E5)
    if (!isMirror) {
      const labelX =
        coord.r % 2 === 1 && coord.c === 0
          ? drawX + (flipped ? -6.8 : 6.8)
          : drawX;
      const coordTxt = el("text", {
        class: "cell-coord-label",
        "data-cell-label": label,
        x: labelX.toFixed(1),
        y: (drawY + 27.5).toFixed(1),
        "text-anchor": "middle",
        "font-family": "Plus Jakarta Sans, sans-serif",
        "font-size": 9.2,
        "font-weight": 700,
        fill: isChamberTarget ? "#78350F" : isCh ? "#0E7490" : "#475569",
        opacity: die ? 0.92 : isChamberTarget ? 0.96 : 0.78,
        "pointer-events": "none",
      });
      coordTxt.textContent = label;
      labelLayer.appendChild(coordTxt);

      if (absorbedInfo) {
        const delta = absorbedInfo.toValue - absorbedInfo.fromValue;
        const badge = el("g", {
          class: "absorbed-badge",
          "data-absorbed-coord": label,
          transform: `translate(${(drawX + 15.5).toFixed(1)}, ${(drawY - 20.5).toFixed(1)})`,
          "pointer-events": "none",
        });
        badge.appendChild(
          el("rect", {
            x: -12,
            y: -7.5,
            width: 24,
            height: 15,
            rx: 7.5,
            fill: "#B45309",
            stroke: "#FEF3C7",
            "stroke-width": 1.4,
          }),
        );
        const badgeTxt = el("text", {
          x: 0,
          y: 3,
          "text-anchor": "middle",
          "font-family": "Plus Jakarta Sans, sans-serif",
          "font-size": 9,
          "font-weight": 800,
          fill: "#FFFFFF",
        });
        badgeTxt.textContent = `+${delta}`;
        badge.appendChild(badgeTxt);
        labelLayer.appendChild(badge);
      }
    }

    if (clickable) {
      cellGroup.addEventListener("click", () => onHexClick(coord));
      if (!isMirror) {
        cellGroup.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onHexClick(coord);
          }
        });
      }
      if (moveTarget) {
        cellGroup.addEventListener("pointerenter", (e) => {
          if (shouldTriggerHoverPreview(e.pointerType)) {
            onHexHover(moveTarget);
          }
        });
        cellGroup.addEventListener("pointerleave", (e) => {
          if (shouldTriggerHoverPreview(e.pointerType)) {
            onHexHover(null);
          }
        });
      }
    }

    hexLayer.appendChild(cellGroup);

    if (die && !hiddenDieCoords?.has(key)) {
      diceLayer.appendChild(
        buildDieNode(die, drawX, drawY + DIE_Y_OFFSET, DIE_SIZE, isSel, isMirror),
      );
    }
  };

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const coord: Coord = { r, c };
      const pt = hexCenter(coord, flipped);
      renderCell(coord, pt.x, pt.y, false);

      // Render mirrored ghost hex for odd-row col 0 (B1, D1, F1, H1) on opposite seam
      if (r % 2 === 1 && c === 0) {
        const rawMirrorX = SEAM_LEFT + BOARD_SIZE * HEX_W;
        const rawMirrorY = TOP_Y + (BOARD_SIZE - 1 - r) * ROW_H;
        const mpt = transformPoint(rawMirrorX, rawMirrorY, flipped);
        renderCell(coord, mpt.x, mpt.y, true);
      }
    }
  }

  // Row labels (A..I) along left outer gutter
  for (let r = 0; r < BOARD_SIZE; r++) {
    const rawY = TOP_Y + (BOARD_SIZE - 1 - r) * ROW_H;
    const y = flipped ? 2 * BOARD_MID_Y - rawY : rawY;
    const txt = el("text", {
      class: "axis-label axis-row-label",
      x: 13,
      y: (y + 4.5).toFixed(1),
      "text-anchor": "middle",
      "font-family": "Space Grotesk, sans-serif",
      "font-size": 12.5,
      "font-weight": 700,
      fill: "#475569",
    });
    txt.textContent = ROW_LETTERS[r];
    labelLayer.appendChild(txt);
  }

  // Column labels (1..9) along bottom outer gutter
  for (let c = 0; c < BOARD_SIZE; c++) {
    const rawX = SEAM_LEFT + 0.5 * HEX_W + c * HEX_W;
    const x = flipped ? 2 * BOARD_MID_X - rawX : rawX;
    const txt = el("text", {
      class: "axis-label axis-col-label",
      x: x.toFixed(1),
      y: (bottomRailY + 21).toFixed(1),
      "text-anchor": "middle",
      "font-family": "Space Grotesk, sans-serif",
      "font-size": 12.5,
      "font-weight": 700,
      fill: "#475569",
    });
    txt.textContent = String(c + 1);
    labelLayer.appendChild(txt);
  }

  // Cylindrical turquoise wraparound seams
  for (const sx of [SEAM_LEFT, SEAM_RIGHT]) {
    seamLayer.appendChild(
      el("line", {
        x1: sx.toFixed(1),
        y1: TOP_Y - R,
        x2: sx.toFixed(1),
        y2: BOTTOM_Y + R,
        stroke: "#06B6D4",
        "stroke-width": 2.4,
        "stroke-dasharray": "6 5",
        opacity: 0.78,
      }),
    );
  }

  // Last move subtle trajectory (below dice), active hover/confirm overlay (above dice)
  renderPreviewLayers(
    lastMoveLayer,
    previewLayer,
    state,
    hoveredPreview,
    flipped,
    Boolean(hideLastMoveOverlay),
    confirmOverlay,
  );

  const dragLayer = el("g", { class: "drag-layer", "pointer-events": "none" });
  const animLayer = el("g", { class: "anim-layer", "pointer-events": "none" });

  svg.appendChild(hexLayer);
  svg.appendChild(seamLayer);
  svg.appendChild(lastMoveLayer);
  svg.appendChild(diceLayer);
  svg.appendChild(previewLayer);
  svg.appendChild(labelLayer);
  svg.appendChild(dragLayer);
  svg.appendChild(animLayer);

  container.replaceChildren(svg);
  return svg;
}
