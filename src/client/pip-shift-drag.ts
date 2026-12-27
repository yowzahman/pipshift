import {
  BOARD_SIZE,
  DIR_E,
  DIR_NE,
  DIR_SE,
  coordKey,
  coordToLabel,
  getNeighbors,
  sameCoord,
} from "../engine/board";
import { getLegalExchangesForDie } from "../engine/rules";
import type { Coord, ExchangeAction, GameState, Player } from "../engine/types";
import {
  BOARD_METRICS,
  hexCenter,
  rawHexCenter,
  svgEl,
  transformPoint,
} from "./board-svg";

export interface DropTargetMatch {
  coord: Coord;
  anchorPt: { x: number; y: number };
  wrapped: boolean;
  goingRight: boolean;
}

export function findPipShiftDropTarget(
  fromCoord: Coord,
  validTargets: readonly Coord[],
  svgPt: { x: number; y: number },
  flipped: boolean,
  hitRadius = BOARD_METRICS.R * 1.18,
): DropTargetMatch | null {
  let best: { match: DropTargetMatch; dist: number } | null = null;
  const neighbors = getNeighbors(fromCoord);

  for (const target of validTargets) {
    const neighbor = neighbors.find((n) => sameCoord(n.coord, target));
    const wrapped = neighbor?.wrapped ?? false;
    const goingRight = neighbor
      ? neighbor.dir === DIR_E ||
        neighbor.dir === DIR_NE ||
        neighbor.dir === DIR_SE
      : false;

    const rawTo = rawHexCenter(target.r, target.c);
    const candidates: { x: number; y: number }[] = [
      hexCenter(target, flipped),
    ];

    // Odd-row col-0 hexes (B1, D1, F1, H1) also render a mirror copy on the right seam.
    if (target.r % 2 === 1 && target.c === 0) {
      candidates.push(
        transformPoint(
          BOARD_METRICS.SEAM_LEFT + BOARD_METRICS.BOARD_W,
          rawTo.y,
          flipped,
        ),
      );
    }

    // For wrapped neighbors, accept dropping across the adjacent seam (e.g. A9 -> right edge for A1).
    if (wrapped) {
      const acrossX = goingRight
        ? rawTo.x + BOARD_METRICS.BOARD_W
        : rawTo.x - BOARD_METRICS.BOARD_W;
      candidates.push(transformPoint(acrossX, rawTo.y, flipped));
    }

    for (const anchorPt of candidates) {
      const dist = Math.hypot(svgPt.x - anchorPt.x, svgPt.y - anchorPt.y);
      if (dist <= hitRadius && (!best || dist < best.dist)) {
        best = {
          dist,
          match: {
            coord: target,
            anchorPt,
            wrapped,
            goingRight,
          },
        };
      }
    }
  }

  return best ? best.match : null;
}

export interface DragControllerHandle {
  cancel(): void;
}

export interface PipShiftDragOptions {
  svg: SVGSVGElement;
  state: GameState;
  flipped: boolean;
  interactivePlayer: Player | null;
  isBlocked: () => boolean;
  onDrop: (from: Coord, to: Coord, actions: ExchangeAction[]) => void;
}

function clientToSvgPoint(
  svg: SVGSVGElement,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const ctm = svg.getScreenCTM();
  if (ctm) {
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  }
  const rect = svg.getBoundingClientRect();
  const scaleX = rect.width > 0 ? BOARD_METRICS.VIEW_W / rect.width : 1;
  const scaleY = rect.height > 0 ? BOARD_METRICS.VIEW_H / rect.height : 1;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
  };
}

function drawDragPill(
  layer: SVGGElement,
  x: number,
  y: number,
  text: string,
): void {
  const width = Math.max(66, Math.round(text.length * 7.2 + 18));
  const halfW = width / 2;
  const safeX = Math.max(
    halfW + 6,
    Math.min(BOARD_METRICS.VIEW_W - halfW - 6, x),
  );
  const safeY = Math.max(18, Math.min(BOARD_METRICS.VIEW_H - 18, y));

  const g = svgEl("g", {
    transform: `translate(${safeX.toFixed(2)}, ${safeY.toFixed(2)})`,
  });
  g.appendChild(
    svgEl("rect", {
      x: -halfW,
      y: -11,
      width,
      height: 22,
      rx: 11,
      fill: "#312E81",
      stroke: "#E0E7FF",
      "stroke-width": 1.8,
    }),
  );
  const label = svgEl("text", {
    x: 0,
    y: 4,
    "text-anchor": "middle",
    "font-family": "Plus Jakarta Sans, sans-serif",
    "font-size": 11.5,
    "font-weight": 700,
    fill: "#FFFFFF",
  });
  label.textContent = text;
  g.appendChild(label);
  layer.appendChild(g);
}

function drawArrowTether(
  layer: SVGGElement,
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  snapped: boolean,
): void {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);

  if (len > 4) {
    layer.appendChild(
      svgEl("line", {
        x1: p1.x.toFixed(2),
        y1: p1.y.toFixed(2),
        x2: p2.x.toFixed(2),
        y2: p2.y.toFixed(2),
        stroke: "#818CF8",
        "stroke-width": snapped ? 8 : 6,
        "stroke-linecap": "round",
        opacity: snapped ? "0.38" : "0.28",
      }),
    );
    layer.appendChild(
      svgEl("line", {
        x1: p1.x.toFixed(2),
        y1: p1.y.toFixed(2),
        x2: p2.x.toFixed(2),
        y2: p2.y.toFixed(2),
        stroke: "#4F46E5",
        "stroke-width": 3.2,
        "stroke-linecap": "round",
        "stroke-dasharray": snapped ? "" : "6 5",
        opacity: "0.95",
      }),
    );

    const ux = dx / len;
    const uy = dy / len;
    const ah = 10;
    const aw = 6;
    const tipX = p2.x - ux * (snapped ? 16 : 6);
    const tipY = p2.y - uy * (snapped ? 16 : 6);
    const bx = tipX - ux * ah;
    const by = tipY - uy * ah;
    layer.appendChild(
      svgEl("polygon", {
        points: `${tipX.toFixed(2)},${tipY.toFixed(2)} ${(bx - uy * aw).toFixed(2)},${(by + ux * aw).toFixed(2)} ${(bx + uy * aw).toFixed(2)},${(by - ux * aw).toFixed(2)}`,
        fill: "#4F46E5",
      }),
    );
  }

  // Glowing white-core pip orb traveling with the drag pointer
  layer.appendChild(
    svgEl("circle", {
      cx: p2.x.toFixed(2),
      cy: p2.y.toFixed(2),
      r: snapped ? "11" : "9.5",
      fill: "#6366F1",
      opacity: "0.4",
    }),
  );
  layer.appendChild(
    svgEl("circle", {
      cx: p2.x.toFixed(2),
      cy: p2.y.toFixed(2),
      r: "5.2",
      fill: "#FFFFFF",
      stroke: "#3730A3",
      "stroke-width": 1.8,
    }),
  );
}

const MOUSE_DRAG_THRESHOLD_PX = 8;
const TOUCH_DRAG_THRESHOLD_PX = 14;

export function getDragThresholdPx(pointerType: string): number {
  return pointerType === "touch"
    ? TOUCH_DRAG_THRESHOLD_PX
    : MOUSE_DRAG_THRESHOLD_PX;
}

export function attachPipShiftDrag(
  opts: PipShiftDragOptions,
): DragControllerHandle {
  const { svg, state, flipped, interactivePlayer, isBlocked, onDrop } = opts;
  const dragLayer = svg.querySelector("g.drag-layer") as SVGGElement | null;
  if (
    !dragLayer ||
    interactivePlayer === null ||
    state.pendingAbsorption !== null ||
    state.winner !== null
  ) {
    return { cancel() {} };
  }

  let suppressNextClick = false;
  let suppressTimer: number | null = null;
  let cleanupCurrent: (() => void) | null = null;

  const scheduleSuppressReset = () => {
    if (suppressTimer !== null) {
      window.clearTimeout(suppressTimer);
    }
    suppressTimer = window.setTimeout(() => {
      suppressTimer = null;
      suppressNextClick = false;
    }, 200);
  };

  const onClickCapture = (e: MouseEvent) => {
    if (suppressNextClick) {
      e.preventDefault();
      e.stopPropagation();
      suppressNextClick = false;
      if (suppressTimer !== null) {
        window.clearTimeout(suppressTimer);
        suppressTimer = null;
      }
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (isBlocked()) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    const targetEl = e.target as Element | null;
    const cell = targetEl?.closest?.(".hex-cell[data-r][data-c]") as SVGGElement | null;
    if (!cell) return;

    const r = Number(cell.dataset.r);
    const c = Number(cell.dataset.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) return;

    const fromCoord: Coord = { r, c };
    const die = state.board[r]?.[c];
    if (!die || die.owner !== interactivePlayer) return;

    const exchanges = getLegalExchangesForDie(state, fromCoord);
    if (exchanges.length === 0) return;

    cleanupCurrent?.();

    const targetMap = new Map<string, ExchangeAction[]>();
    const validTargets: Coord[] = [];
    for (const ex of exchanges) {
      const k = coordKey(ex.to);
      const list = targetMap.get(k);
      if (list) {
        list.push(ex);
      } else {
        targetMap.set(k, [ex]);
        validTargets.push(ex.to);
      }
    }

    const isMirror = cell.dataset.mirror === "1";
    const originPt = isMirror
      ? transformPoint(
          BOARD_METRICS.SEAM_LEFT + BOARD_METRICS.BOARD_W,
          BOARD_METRICS.TOP_Y + (BOARD_SIZE - 1 - r) * BOARD_METRICS.ROW_H,
          flipped,
        )
      : hexCenter(fromCoord, flipped);

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const isTouch = e.pointerType === "touch";
    let active = false;
    let currentMatch: DropTargetMatch | null = null;

    const drawOverlay = (svgPt: { x: number; y: number }) => {
      dragLayer.replaceChildren();
      currentMatch = findPipShiftDropTarget(
        fromCoord,
        validTargets,
        svgPt,
        flipped,
      );

      // Highlight origin hex
      dragLayer.appendChild(
        svgEl("circle", {
          cx: originPt.x.toFixed(2),
          cy: originPt.y.toFixed(2),
          r: 25,
          fill: "none",
          stroke: "#4F46E5",
          "stroke-width": 3.2,
        }),
      );

      // Light up all valid receiver hexes (including odd-row col-0 mirror copies)
      for (const t of validTargets) {
        const pts: { x: number; y: number }[] = [hexCenter(t, flipped)];
        if (t.r % 2 === 1 && t.c === 0) {
          pts.push(
            transformPoint(
              BOARD_METRICS.SEAM_LEFT + BOARD_METRICS.BOARD_W,
              rawHexCenter(t.r, t.c).y,
              flipped,
            ),
          );
        }
        for (const p of pts) {
          dragLayer.appendChild(
            svgEl("circle", {
              cx: p.x.toFixed(2),
              cy: p.y.toFixed(2),
              r: 27,
              fill: "#EEF2FF",
              "fill-opacity": "0.52",
              stroke: "#4F46E5",
              "stroke-width": 2.4,
              "stroke-dasharray": "5 4",
            }),
          );
        }
      }

      const endPt = currentMatch ? currentMatch.anchorPt : svgPt;
      drawArrowTether(dragLayer, originPt, endPt, currentMatch !== null);

      if (currentMatch) {
        const primaryPt = hexCenter(currentMatch.coord, flipped);
        const ringPts = [currentMatch.anchorPt];
        if (
          Math.hypot(
            primaryPt.x - currentMatch.anchorPt.x,
            primaryPt.y - currentMatch.anchorPt.y,
          ) > 4
        ) {
          ringPts.push(primaryPt);
        }
        for (const rp of ringPts) {
          dragLayer.appendChild(
            svgEl("circle", {
              cx: rp.x.toFixed(2),
              cy: rp.y.toFixed(2),
              r: 26,
              fill: "none",
              stroke: "#4F46E5",
              "stroke-width": 4,
            }),
          );
        }

        drawDragPill(
          dragLayer,
          currentMatch.anchorPt.x,
          currentMatch.anchorPt.y - 34,
          `${coordToLabel(fromCoord)} → ${coordToLabel(currentMatch.coord)}`,
        );
      }
    };

    const onTouchMove = (te: TouchEvent) => {
      if (active) {
        te.preventDefault();
      }
    };

    const onMove = (me: PointerEvent) => {
      if (me.pointerId !== pointerId) return;
      if (isBlocked()) {
        finish(false);
        return;
      }
      if (!active) {
        if (Math.hypot(me.clientX - startX, me.clientY - startY) < getDragThresholdPx(me.pointerType)) {
          return;
        }
        active = true;
        suppressNextClick = true;
        svg.classList.add("is-dragging");
        try {
          svg.setPointerCapture(pointerId);
        } catch {
          // Ignore pointer capture errors (e.g. synthetic events).
        }
      }
      drawOverlay(clientToSvgPoint(svg, me.clientX, me.clientY));
    };

    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (isTouch) {
        window.removeEventListener("touchmove", onTouchMove);
      }
      cleanupCurrent = null;
      dragLayer.replaceChildren();
      svg.classList.remove("is-dragging");
      try {
        if (svg.hasPointerCapture(pointerId)) {
          svg.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore release errors.
      }
      if (active) {
        scheduleSuppressReset();
      }
      if (commit && active && currentMatch) {
        const actions = targetMap.get(coordKey(currentMatch.coord)) ?? [];
        if (actions.length > 0) {
          onDrop(fromCoord, currentMatch.coord, actions);
        }
      }
    };

    const onUp = (ue: PointerEvent) => {
      if (ue.pointerId !== pointerId) return;
      if (active) {
        currentMatch = findPipShiftDropTarget(
          fromCoord,
          validTargets,
          clientToSvgPoint(svg, ue.clientX, ue.clientY),
          flipped,
        );
      }
      finish(true);
    };

    const onCancel = (ce: PointerEvent) => {
      if (ce.pointerId !== pointerId) return;
      finish(false);
    };

    cleanupCurrent = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    if (isTouch) {
      window.addEventListener("touchmove", onTouchMove, { passive: false });
    }
  };

  svg.addEventListener("click", onClickCapture, true);
  svg.addEventListener("pointerdown", onPointerDown);

  return {
    cancel() {
      cleanupCurrent?.();
      svg.removeEventListener("click", onClickCapture, true);
      svg.removeEventListener("pointerdown", onPointerDown);
      if (suppressTimer !== null) {
        window.clearTimeout(suppressTimer);
        suppressTimer = null;
      }
      dragLayer.replaceChildren();
      svg.classList.remove("is-dragging");
    },
  };
}
