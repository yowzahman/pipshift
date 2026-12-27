import { BOARD_SIZE } from "../engine/board";
import type { Coord, Die } from "../engine/types";
import type {
  AbsorptionEffect,
  AnimSegment,
  BoardAnimationPlan,
  DieMoveTrack,
  ExchangeAnimationPlan,
  MoveAnimationPlan,
} from "./animation-plan";
import {
  BOARD_METRICS,
  buildDieNode,
  hexCenter,
  rawHexCenter,
  svgEl,
  transformPoint,
} from "./board-svg";

export interface ActiveAnimationHandle {
  abort(): void;
  flush(): void;
}

const DIE_SIZE = BOARD_METRICS.DIE_SIZE;
const SEAM_TWIN_DIST = 34;

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - (1 - x) ** 3;
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
}

function wrapRawX(rawX: number): number {
  let wx = rawX;
  while (wx < BOARD_METRICS.SEAM_LEFT) wx += BOARD_METRICS.BOARD_W;
  while (wx >= BOARD_METRICS.SEAM_RIGHT) wx -= BOARD_METRICS.BOARD_W;
  return wx;
}

interface SampledPoint {
  x: number;
  y: number;
  rawX: number;
  rawY: number;
  twinX?: number;
  hitRail: boolean;
  railPt?: { x: number; y: number };
}

function sampleSegment(
  seg: AnimSegment,
  uRaw: number,
  flipped: boolean,
): SampledPoint {
  const u = clamp01(uRaw);
  const rawFrom = rawHexCenter(seg.from.r, seg.from.c);
  const rawTo = rawHexCenter(seg.to.r, seg.to.c);
  const targetX = seg.wrapped
    ? seg.goingRight
      ? rawTo.x + BOARD_METRICS.BOARD_W
      : rawTo.x - BOARD_METRICS.BOARD_W
    : rawTo.x;

  let unwrappedX = rawFrom.x;
  let ry = rawFrom.y;
  let hitRail = false;
  let railPt: { x: number; y: number } | undefined;

  if (seg.ricocheted) {
    const uSplit = 0.38;
    const midX = rawFrom.x + (targetX - rawFrom.x) * uSplit;
    const railHitY =
      seg.from.r === BOARD_SIZE - 1
        ? BOARD_METRICS.TOP_Y - BOARD_METRICS.R * 0.55
        : BOARD_METRICS.BOTTOM_Y + BOARD_METRICS.R * 0.55;
    if (u <= uSplit) {
      const t = u / uSplit;
      unwrappedX = rawFrom.x + (midX - rawFrom.x) * t;
      ry = rawFrom.y + (railHitY - rawFrom.y) * t;
    } else {
      const t = (u - uSplit) / (1 - uSplit);
      unwrappedX = midX + (targetX - midX) * t;
      ry = railHitY + (rawTo.y - railHitY) * t;
      hitRail = true;
      railPt = transformPoint(wrapRawX(midX), railHitY, flipped);
    }
  } else {
    unwrappedX = rawFrom.x + (targetX - rawFrom.x) * u;
    ry = rawFrom.y + (rawTo.y - rawFrom.y) * u;
  }

  const wx = wrapRawX(unwrappedX);
  const pt = transformPoint(wx, ry, flipped);
  let twinX: number | undefined;
  if (wx - BOARD_METRICS.SEAM_LEFT < SEAM_TWIN_DIST) {
    twinX = transformPoint(wx + BOARD_METRICS.BOARD_W, ry, flipped).x;
  } else if (BOARD_METRICS.SEAM_RIGHT - wx < SEAM_TWIN_DIST) {
    twinX = transformPoint(wx - BOARD_METRICS.BOARD_W, ry, flipped).x;
  }

  return { x: pt.x, y: pt.y, rawX: wx, rawY: ry, twinX, hitRail, railPt };
}

function drawDieWithScale(
  layer: SVGGElement,
  die: Die,
  x: number,
  y: number,
  scale = 1,
  opacity = 1,
): void {
  const drawY = y + BOARD_METRICS.DIE_Y_OFFSET;
  const node = buildDieNode(die, x, drawY, DIE_SIZE, false, false);
  const scalePart =
    Math.abs(scale - 1) > 0.005 ? ` scale(${scale.toFixed(3)})` : "";
  node.setAttribute("transform", `translate(${x.toFixed(2)}, ${drawY.toFixed(2)})${scalePart}`);
  if (opacity < 0.999) {
    node.setAttribute("opacity", opacity.toFixed(3));
  }
  layer.appendChild(node);
}

function drawCoordDie(
  layer: SVGGElement,
  die: Die,
  coord: Coord,
  flipped: boolean,
  scale = 1,
  opacity = 1,
): void {
  const pt = hexCenter(coord, flipped);
  drawDieWithScale(layer, die, pt.x, pt.y, scale, opacity);
  if (coord.r % 2 === 1 && coord.c === 0) {
    const rawMirrorX = BOARD_METRICS.SEAM_LEFT + BOARD_METRICS.BOARD_W;
    const rawMirrorY =
      BOARD_METRICS.TOP_Y + (BOARD_SIZE - 1 - coord.r) * BOARD_METRICS.ROW_H;
    const mpt = transformPoint(rawMirrorX, rawMirrorY, flipped);
    drawDieWithScale(layer, die, mpt.x, mpt.y, scale, opacity * 0.52);
  }
}

function drawPulseRing(
  layer: SVGGElement,
  x: number,
  y: number,
  radius: number,
  color: string,
  strokeWidth: number,
  opacity: number,
): void {
  if (opacity <= 0.01) return;
  layer.appendChild(
    svgEl("circle", {
      cx: x.toFixed(2),
      cy: y.toFixed(2),
      r: radius.toFixed(2),
      fill: "none",
      stroke: color,
      "stroke-width": strokeWidth.toFixed(2),
      opacity: opacity.toFixed(3),
    }),
  );
}

function drawPill(
  layer: SVGGElement,
  x: number,
  y: number,
  text: string,
  fill: string,
  stroke: string,
  textColor: string,
  opacity = 1,
): void {
  if (opacity <= 0.01) return;
  const width = Math.max(40, Math.round(text.length * 7.2 + 16));
  const halfW = width / 2;
  const safeY = Math.max(18, Math.min(BOARD_METRICS.VIEW_H - 18, y));
  const safeX = Math.max(
    halfW + 6,
    Math.min(BOARD_METRICS.VIEW_W - halfW - 6, x),
  );

  const g = svgEl("g", {
    transform: `translate(${safeX.toFixed(2)}, ${safeY.toFixed(2)})`,
    opacity: opacity.toFixed(3),
  });
  g.appendChild(
    svgEl("rect", {
      x: -halfW,
      y: -11,
      width,
      height: 22,
      rx: 11,
      fill,
      stroke,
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
    fill: textColor,
  });
  label.textContent = text;
  g.appendChild(label);
  layer.appendChild(g);
}

function renderAbsorptionEffects(
  clippedLayer: SVGGElement,
  overlayLayer: SVGGElement,
  absorptions: AbsorptionEffect[],
  elapsed: number,
  flipped: boolean,
  drawIdleDie: boolean,
): void {
  for (const abs of absorptions) {
    const pt = hexCenter(abs.coord, flipped);
    if (elapsed < abs.startMs) {
      if (drawIdleDie) {
        drawCoordDie(
          clippedLayer,
          { owner: abs.owner, value: abs.fromValue },
          abs.coord,
          flipped,
        );
      }
      continue;
    }

    const dur = abs.endMs - abs.startMs;
    const t = clamp01((elapsed - abs.startMs) / dur);
    const popped = t >= 0.16;
    const shownValue = popped ? abs.toValue : abs.fromValue;

    const bounceScale =
      t < 0.16
        ? 1 - 0.1 * (t / 0.16)
        : t < 0.56
          ? 1 + 0.22 * (1 - easeOutBack((t - 0.16) / 0.4))
          : 1;

    drawCoordDie(
      clippedLayer,
      { owner: abs.owner, value: shownValue },
      abs.coord,
      flipped,
      Math.max(0.86, bounceScale),
    );

    const ringRadius = 21 + 19 * easeOutCubic(t);
    drawPulseRing(
      overlayLayer,
      pt.x,
      pt.y,
      ringRadius,
      "#F59E0B",
      3.4 * (1 - t * 0.65),
      1 - t,
    );

    const pillAlpha =
      t < 0.15 ? t / 0.15 : t > 0.72 ? (1 - t) / 0.28 : 1;
    const floatOffset = 28 + 14 * easeOutCubic(t);
    const delta = abs.toValue - abs.fromValue;
    drawPill(
      overlayLayer,
      pt.x,
      pt.y - floatOffset,
      `+${delta}  ${abs.fromValue}→${abs.toValue}`,
      "#B45309",
      "#FDE68A",
      "#FFFFFF",
      pillAlpha,
    );
  }
}

function renderExchangeFrame(
  clippedLayer: SVGGElement,
  overlayLayer: SVGGElement,
  plan: ExchangeAnimationPlan,
  elapsed: number,
  flipped: boolean,
): void {
  const rawFrom = rawHexCenter(plan.from.r, plan.from.c);
  const rawTo = rawHexCenter(plan.to.r, plan.to.c);
  const targetX = plan.wrapped
    ? plan.goingRight
      ? rawTo.x + BOARD_METRICS.BOARD_W
      : rawTo.x - BOARD_METRICS.BOARD_W
    : rawTo.x;

  const dx = targetX - rawFrom.x;
  const dy = rawTo.y - rawFrom.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  // Bow arc gently upward in screen space for horizontal/shallow transfers.
  const screenNy = flipped ? -ny : ny;
  if (screenNy > 0.15) {
    nx = -nx;
    ny = -ny;
  }
  const bow = 18;
  const ctrlX = (rawFrom.x + targetX) / 2 + nx * bow;
  const ctrlY = (rawFrom.y + rawTo.y) / 2 + ny * bow;

  const sampleArc = (t: number) => {
    const u = clamp01(t);
    const inv = 1 - u;
    const rx = inv * inv * rawFrom.x + 2 * inv * u * ctrlX + u * u * targetX;
    const ry = inv * inv * rawFrom.y + 2 * inv * u * ctrlY + u * u * rawTo.y;
    const wx = wrapRawX(rx);
    const pt = transformPoint(wx, ry, flipped);
    let twinX: number | undefined;
    if (wx - BOARD_METRICS.SEAM_LEFT < SEAM_TWIN_DIST) {
      twinX = transformPoint(wx + BOARD_METRICS.BOARD_W, ry, flipped).x;
    } else if (BOARD_METRICS.SEAM_RIGHT - wx < SEAM_TWIN_DIST) {
      twinX = transformPoint(wx - BOARD_METRICS.BOARD_W, ry, flipped).x;
    }
    return { x: pt.x, y: pt.y, rawX: wx, rawY: ry, twinX };
  };

  // Compute orb progress for dynamic die face ticks & bounce impulses
  let launchedCount = 0;
  let arrivedCount = 0;
  let donorRecoil = 0;
  let recipientPop = 0;
  let recipientRipple = 0;

  for (let i = 0; i < plan.amount; i++) {
    const start = plan.orbStartMs + i * plan.orbStaggerMs;
    const end = start + plan.orbFlightMs;
    if (elapsed >= start) {
      launchedCount++;
      const sinceLaunch = elapsed - start;
      if (sinceLaunch < 130) {
        donorRecoil = Math.max(donorRecoil, 1 - sinceLaunch / 130);
      }
    }
    if (elapsed >= end) {
      arrivedCount++;
      const sinceArrive = elapsed - end;
      if (sinceArrive < 190) {
        recipientPop = Math.max(
          recipientPop,
          1 - easeOutBack(sinceArrive / 190) * 0.85,
        );
        recipientRipple = Math.max(recipientRipple, 1 - sinceArrive / 190);
      }
    }
  }

  const fromPt = hexCenter(plan.from, flipped);
  const toPt = hexCenter(plan.to, flipped);
  const globalT = clamp01(elapsed / plan.totalMs);
  const beamAlpha =
    globalT < 0.14
      ? globalT / 0.14
      : globalT > 0.82
        ? (1 - globalT) / 0.18
        : 1;

  // Indigo pulse rings under both participating hexes
  drawPulseRing(
    overlayLayer,
    fromPt.x,
    fromPt.y,
    24 + 8 * Math.sin(globalT * Math.PI),
    "#4F46E5",
    3.2,
    0.72 * beamAlpha,
  );
  drawPulseRing(
    overlayLayer,
    toPt.x,
    toPt.y,
    24 + 8 * Math.sin(globalT * Math.PI),
    "#4F46E5",
    3.2,
    0.85 * beamAlpha,
  );

  // Curved glowing energy beam connecting donor -> recipient (split cleanly on wraparound)
  const samples = 20;
  let currentPts: string[] = [];
  let prevRawX: number | null = null;
  const flushBeam = () => {
    if (currentPts.length < 2) return;
    clippedLayer.appendChild(
      svgEl("polyline", {
        points: currentPts.join(" "),
        fill: "none",
        stroke: "#818CF8",
        "stroke-width": 7,
        "stroke-linecap": "round",
        opacity: (0.28 * beamAlpha).toFixed(3),
      }),
    );
    clippedLayer.appendChild(
      svgEl("polyline", {
        points: currentPts.join(" "),
        fill: "none",
        stroke: "#4F46E5",
        "stroke-width": 2.8,
        "stroke-dasharray": "6 5",
        "stroke-linecap": "round",
        opacity: (0.85 * beamAlpha).toFixed(3),
      }),
    );
    currentPts = [];
  };
  for (let s = 0; s <= samples; s++) {
    const p = sampleArc(s / samples);
    if (
      prevRawX !== null &&
      Math.abs(p.rawX - prevRawX) > BOARD_METRICS.BOARD_W / 2
    ) {
      flushBeam();
    }
    currentPts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
    prevRawX = p.rawX;
  }
  flushBeam();

  if (plan.wrapped) {
    const midY = (rawFrom.y + rawTo.y) / 2;
    const pL = transformPoint(BOARD_METRICS.SEAM_LEFT, midY, flipped);
    const pR = transformPoint(BOARD_METRICS.SEAM_RIGHT, midY, flipped);
    drawPulseRing(overlayLayer, pL.x, pL.y, 10, "#06B6D4", 2.5, beamAlpha);
    drawPulseRing(overlayLayer, pR.x, pR.y, 10, "#06B6D4", 2.5, beamAlpha);
  }

  // Donor and recipient dice morphing step-by-step as pips leave and land
  const donorVal = Math.max(plan.fromAfter, plan.fromBefore - launchedCount);
  const recipientVal = Math.min(plan.toAfter, plan.toBefore + arrivedCount);
  const donorScale = 1 - 0.1 * donorRecoil;
  const recipientScale = 1 + 0.18 * Math.max(0, recipientPop);

  drawCoordDie(
    clippedLayer,
    { owner: plan.player, value: donorVal },
    plan.from,
    flipped,
    donorScale,
  );
  drawCoordDie(
    clippedLayer,
    { owner: plan.player, value: recipientVal },
    plan.to,
    flipped,
    recipientScale,
  );

  if (recipientRipple > 0.01) {
    drawPulseRing(
      overlayLayer,
      toPt.x,
      toPt.y,
      20 + 20 * (1 - recipientRipple),
      "#6366F1",
      3.5 * recipientRipple,
      recipientRipple,
    );
  }

  // Staggered glowing pip orbs flying along the arc
  const drawOrb = (x: number, y: number, r: number, alpha: number) => {
    clippedLayer.appendChild(
      svgEl("circle", {
        cx: x.toFixed(2),
        cy: y.toFixed(2),
        r: (r * 2).toFixed(2),
        fill: "#6366F1",
        opacity: (0.42 * alpha).toFixed(3),
      }),
    );
    clippedLayer.appendChild(
      svgEl("circle", {
        cx: x.toFixed(2),
        cy: y.toFixed(2),
        r: r.toFixed(2),
        fill: "#FFFFFF",
        stroke: "#3730A3",
        "stroke-width": 1.6,
        opacity: alpha.toFixed(3),
      }),
    );
  };

  for (let i = 0; i < plan.amount; i++) {
    const start = plan.orbStartMs + i * plan.orbStaggerMs;
    const end = start + plan.orbFlightMs;
    if (elapsed < start || elapsed > end) continue;
    const u = easeInOutCubic((elapsed - start) / plan.orbFlightMs);
    const orbPt = sampleArc(u);
    const trailU = Math.max(0, u - 0.12);
    const trailPt = sampleArc(trailU);

    drawOrb(trailPt.x, trailPt.y, 2.8, 0.55);
    if (trailPt.twinX !== undefined) {
      drawOrb(trailPt.twinX, trailPt.y, 2.8, 0.38);
    }

    drawOrb(orbPt.x, orbPt.y, 4.8, 1);
    if (orbPt.twinX !== undefined) {
      drawOrb(orbPt.twinX, orbPt.y, 4.8, 0.72);
    }
  }

  // High-contrast floating delta pills above donor and recipient
  const pillAlpha =
    globalT < 0.12 ? globalT / 0.12 : globalT > 0.8 ? (1 - globalT) / 0.2 : 1;
  const floatUp = 6 * easeOutCubic(globalT);
  drawPill(
    overlayLayer,
    fromPt.x,
    fromPt.y - 30 - floatUp,
    `−${plan.amount}  ${plan.fromBefore}→${plan.fromAfter}`,
    "#172033",
    "#F43F5E",
    "#FFFFFF",
    pillAlpha,
  );
  drawPill(
    overlayLayer,
    toPt.x,
    toPt.y - 30 - floatUp,
    `+${plan.amount}  ${plan.toBefore}→${plan.toAfter}`,
    "#4F46E5",
    "#E0E7FF",
    "#FFFFFF",
    pillAlpha,
  );
}

function drawTrackMotion(
  clippedLayer: SVGGElement,
  overlayLayer: SVGGElement,
  track: DieMoveTrack,
  elapsed: number,
  flipped: boolean,
  isPrimaryMover: boolean,
  showAfterEnd: boolean,
): void {
  const segs = track.segments;
  if (segs.length === 0) return;

  const firstStart = segs[0].startMs;
  const lastEnd = segs[segs.length - 1].endMs;

  if (elapsed < firstStart) {
    if (!isPrimaryMover) return;
    drawCoordDie(clippedLayer, track.die, segs[0].from, flipped);
    return;
  }

  if (elapsed >= lastEnd) {
    if (!showAfterEnd) return;
    const since = elapsed - lastEnd;
    const settle = since < 140 ? 1 + 0.11 * (1 - easeOutBack(since / 140)) : 1;
    drawCoordDie(
      clippedLayer,
      track.die,
      segs[segs.length - 1].to,
      flipped,
      settle,
    );
    return;
  }

  // Draw fading motion trail for primary mover across visited path segments
  if (isPrimaryMover) {
    const trailColor = track.die.owner === 1 ? "#FF6B00" : "#7C3AED";
    for (const s of segs) {
      if (elapsed < s.startMs) break;
      const segU =
        elapsed >= s.endMs ? 1 : clamp01((elapsed - s.startMs) / (s.endMs - s.startMs));
      const steps = s.ricocheted ? 8 : 4;
      let pts: string[] = [];
      let prevRawX: number | null = null;
      const flushTrail = () => {
        if (pts.length < 2) return;
        clippedLayer.appendChild(
          svgEl("polyline", {
            points: pts.join(" "),
            fill: "none",
            stroke: trailColor,
            "stroke-width": 4.2,
            "stroke-linecap": "round",
            opacity: "0.34",
          }),
        );
        pts = [];
      };
      for (let i = 0; i <= steps; i++) {
        const sp = sampleSegment(s, (segU * i) / steps, flipped);
        if (
          prevRawX !== null &&
          Math.abs(sp.rawX - prevRawX) > BOARD_METRICS.BOARD_W / 2
        ) {
          flushTrail();
        }
        pts.push(`${sp.x.toFixed(1)},${sp.y.toFixed(1)}`);
        prevRawX = sp.rawX;
      }
      flushTrail();
    }
  }

  const activeSeg =
    segs.find((s) => elapsed >= s.startMs && elapsed < s.endMs) ??
    segs[segs.length - 1];
  const rawU = clamp01(
    (elapsed - activeSeg.startMs) / (activeSeg.endMs - activeSeg.startMs),
  );
  const easedU = isPrimaryMover ? rawU : easeOutCubic(rawU);
  const sp = sampleSegment(activeSeg, easedU, flipped);
  const liftScale = isPrimaryMover ? 1.07 : 1.04;

  // Cyan portal pulses while crossing wraparound seams
  if (activeSeg.wrapped && rawU > 0.15 && rawU < 0.85) {
    const midY =
      (rawHexCenter(activeSeg.from.r, activeSeg.from.c).y +
        rawHexCenter(activeSeg.to.r, activeSeg.to.c).y) /
      2;
    const pAlpha = 1 - Math.abs(rawU - 0.5) / 0.35;
    const pL = transformPoint(BOARD_METRICS.SEAM_LEFT, midY, flipped);
    const pR = transformPoint(BOARD_METRICS.SEAM_RIGHT, midY, flipped);
    drawPulseRing(
      overlayLayer,
      pL.x,
      pL.y,
      8 + 14 * (1 - pAlpha),
      "#06B6D4",
      2.8,
      pAlpha,
    );
    drawPulseRing(
      overlayLayer,
      pR.x,
      pR.y,
      8 + 14 * (1 - pAlpha),
      "#06B6D4",
      2.8,
      pAlpha,
    );
  }

  // Gold bounce spark ring when deflecting off top/bottom rail
  if (sp.hitRail && sp.railPt) {
    const sparkT = clamp01((rawU - 0.38) / 0.5);
    drawPulseRing(
      overlayLayer,
      sp.railPt.x,
      sp.railPt.y,
      6 + 18 * easeOutCubic(sparkT),
      "#FFB800",
      3.2 * (1 - sparkT * 0.6),
      1 - sparkT,
    );
  }

  drawDieWithScale(clippedLayer, track.die, sp.x, sp.y, liftScale);
  if (sp.twinX !== undefined) {
    drawDieWithScale(clippedLayer, track.die, sp.twinX, sp.y, liftScale, 0.58);
  }
}

function renderMoveFrame(
  clippedLayer: SVGGElement,
  overlayLayer: SVGGElement,
  plan: MoveAnimationPlan,
  elapsed: number,
  flipped: boolean,
): void {
  // Draw waiting bump dice at their starting positions before their push begins
  for (const bump of plan.bumps) {
    if (elapsed < bump.segments[0].startMs) {
      drawCoordDie(clippedLayer, bump.die, bump.segments[0].from, flipped);
    }
  }

  // Draw waiting captured enemy dice before impact
  for (const cap of plan.captures) {
    if (elapsed < cap.triggerMs) {
      drawCoordDie(clippedLayer, cap.die, cap.coord, flipped);
    }
  }

  // Draw waiting absorber dice before their absorption bounce
  renderAbsorptionEffects(
    clippedLayer,
    overlayLayer,
    plan.absorptions,
    elapsed,
    flipped,
    true,
  );

  // Mover slides into destination (hides once inside Split Core)
  drawTrackMotion(
    clippedLayer,
    overlayLayer,
    plan.mover,
    elapsed,
    flipped,
    true,
    !plan.splitFlash,
  );

  // Split Core flash & dual exit fans
  if (plan.splitFlash) {
    const sf = plan.splitFlash;
    if (elapsed >= sf.startMs && elapsed <= sf.endMs + 240) {
      const t = clamp01((elapsed - sf.startMs) / 360);
      const chPt = hexCenter(sf.coord, flipped);
      drawPulseRing(
        overlayLayer,
        chPt.x,
        chPt.y,
        14 + 34 * easeOutCubic(t),
        "#00B8D4",
        4.2 * (1 - t * 0.65),
        1 - t,
      );
      const pillAlpha = t < 0.15 ? t / 0.15 : t > 0.72 ? (1 - t) / 0.28 : 1;
      const text = sf.didSplit
        ? `${sf.originalValue} → ${sf.leftValue} + ${sf.rightValue}`
        : `Exit ${sf.leftValue}`;
      drawPill(
        overlayLayer,
        chPt.x,
        chPt.y - 30 - 8 * easeOutCubic(t),
        text,
        "#0E7490",
        "#A5F3FC",
        "#FFFFFF",
        pillAlpha,
      );
    }

    for (const exitTrack of plan.splitExits) {
      drawTrackMotion(
        clippedLayer,
        overlayLayer,
        exitTrack,
        elapsed,
        flipped,
        false,
        true,
      );
    }
  }

  // Bump chain domino slides + contact rings
  for (const bump of plan.bumps) {
    const start = bump.segments[0].startMs;
    const end = bump.segments[0].endMs;
    if (elapsed >= start && elapsed <= start + 220) {
      const rt = clamp01((elapsed - start) / 220);
      const fromPt = hexCenter(bump.segments[0].from, flipped);
      drawPulseRing(
        overlayLayer,
        fromPt.x,
        fromPt.y,
        18 + 16 * easeOutCubic(rt),
        "#0284C7",
        3 * (1 - rt * 0.6),
        0.9 * (1 - rt),
      );
    }
    if (elapsed >= start) {
      drawTrackMotion(
        clippedLayer,
        overlayLayer,
        bump,
        elapsed,
        flipped,
        false,
        elapsed >= end,
      );
    }
  }

  // Capture impact ring, shrink/fade out, and rose callout pill
  for (const cap of plan.captures) {
    if (elapsed < cap.triggerMs || elapsed > cap.endMs) continue;
    const t = clamp01((elapsed - cap.triggerMs) / (cap.endMs - cap.triggerMs));
    const pt = hexCenter(cap.coord, flipped);
    drawPulseRing(
      overlayLayer,
      pt.x,
      pt.y,
      18 + 26 * easeOutCubic(t),
      "#E11D74",
      4 * (1 - t * 0.65),
      1 - t,
    );
    drawCoordDie(
      clippedLayer,
      cap.die,
      cap.coord,
      flipped,
      Math.max(0.25, 1 - 0.72 * t),
      1 - t,
    );
    drawPill(
      overlayLayer,
      pt.x,
      pt.y - 26 - 16 * easeOutCubic(t),
      `×${cap.die.value}`,
      "#BE123C",
      "#FECDD3",
      "#FFFFFF",
      1 - Math.max(0, (t - 0.55) / 0.45),
    );
  }
}

export function playBoardAnimation(
  svg: SVGSVGElement,
  plan: BoardAnimationPlan,
  flipped: boolean,
  onDone: () => void,
): ActiveAnimationHandle {
  const animLayer = svg.querySelector("g.anim-layer") as SVGGElement | null;
  if (!animLayer) {
    onDone();
    return { abort() {}, flush() {} };
  }

  const clippedLayer = svgEl("g", {
    "clip-path": "url(#board-cylinder-clip)",
  });
  const overlayLayer = svgEl("g");
  animLayer.replaceChildren(clippedLayer, overlayLayer);

  let rafId = 0;
  let finished = false;
  const startTime = performance.now();

  const cleanup = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    animLayer.replaceChildren();
  };

  const renderAt = (elapsed: number) => {
    clippedLayer.replaceChildren();
    overlayLayer.replaceChildren();
    if (plan.kind === "exchange") {
      renderExchangeFrame(clippedLayer, overlayLayer, plan, elapsed, flipped);
    } else if (plan.kind === "move") {
      renderMoveFrame(clippedLayer, overlayLayer, plan, elapsed, flipped);
    } else {
      renderAbsorptionEffects(
        clippedLayer,
        overlayLayer,
        plan.absorptions,
        elapsed,
        flipped,
        true,
      );
    }
  };

  const complete = () => {
    if (finished) return;
    finished = true;
    cleanup();
    onDone();
  };

  const tick = (now: number) => {
    if (finished) return;
    const elapsed = now - startTime;
    if (elapsed >= plan.totalMs) {
      complete();
      return;
    }
    renderAt(elapsed);
    rafId = requestAnimationFrame(tick);
  };

  // Paint frame 0 synchronously so there is no blank-hex flicker.
  renderAt(0);
  rafId = requestAnimationFrame(tick);

  return {
    abort() {
      if (finished) return;
      finished = true;
      cleanup();
    },
    flush() {
      complete();
    },
  };
}
