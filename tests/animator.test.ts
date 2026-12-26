import { describe, expect, it } from "vitest";
import { buildAnimationPlan, hasBoardChanged } from "../src/client/animation-plan";
import {
  BOARD_SIZE,
  CHAMBER,
  DIR_E,
  DIR_NE,
  DIR_NW,
  coordKey,
  labelToCoord,
} from "../src/engine/board";
import { applyAction, createInitialState, resignGame } from "../src/engine/rules";
import type { Die, GameState, Player } from "../src/engine/types";

function makeCustomState(
  placements: [string, Player, number][],
  currentPlayer: Player = 1,
): GameState {
  const board: (Die | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array<Die | null>(BOARD_SIZE).fill(null),
  );
  for (const [lbl, owner, value] of placements) {
    const c = labelToCoord(lbl);
    board[c.r][c.c] = { owner, value };
  }
  return {
    board,
    currentPlayer,
    pendingAbsorption: null,
    winner: null,
    winReason: null,
    turnNumber: 1,
    positionCounts: {},
    history: [],
    lastMovePreview: null,
    lastHighlightCoords: [],
  };
}

describe("buildAnimationPlan", () => {
  it("plans a quiet exact slide with per-step segments and hidden endpoints", () => {
    const prev = createInitialState(1);
    const from = labelToCoord("A6");
    const next = applyAction(prev, { type: "move", from, dir: DIR_NW });

    const plan = buildAnimationPlan(prev, next);
    expect(plan?.kind).toBe("move");
    if (!plan || plan.kind !== "move") return;

    expect(plan.moveKind).toBe("quiet");
    expect(plan.mover.die).toEqual({ owner: 1, value: 4 });
    expect(plan.mover.segments).toHaveLength(4);
    expect(plan.bumps).toHaveLength(0);
    expect(plan.captures).toHaveLength(0);
    expect(plan.absorptions).toHaveLength(0);
    expect(plan.hiddenCoords).toContain(coordKey(from));
    expect(plan.hiddenCoords).toContain(coordKey(next.lastMovePreview!.to));
    expect(plan.totalMs).toBeGreaterThan(plan.mover.segments[3].endMs);
  });

  it("captures cylindrical wraparound and rail ricochet flags on slide steps", () => {
    const prev = makeCustomState([
      ["H9", 1, 2],
      ["A1", 1, 4],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    const next = applyAction(prev, {
      type: "move",
      from: labelToCoord("H9"),
      dir: DIR_NE,
    });

    const plan = buildAnimationPlan(prev, next);
    expect(plan?.kind).toBe("move");
    if (!plan || plan.kind !== "move") return;

    expect(plan.mover.segments).toHaveLength(2);
    expect(plan.mover.segments[0].wrapped).toBe(false);
    expect(plan.mover.segments[0].ricocheted).toBe(false);
    expect(plan.mover.segments[1].wrapped).toBe(true);
    expect(plan.mover.segments[1].goingRight).toBe(true);
    expect(plan.mover.segments[1].ricocheted).toBe(true);
  });

  it("schedules direct capture followed by defender auto-absorption", () => {
    const prev = makeCustomState([
      ["D4", 1, 2],
      ["D6", 2, 2],
      ["G1", 2, 1],
      ["G2", 2, 5],
      ["G3", 2, 5],
      ["G4", 2, 6],
      ["G5", 2, 6],
    ]);
    const next = applyAction(prev, {
      type: "move",
      from: labelToCoord("D4"),
      dir: DIR_E,
    });

    const plan = buildAnimationPlan(prev, next);
    expect(plan?.kind).toBe("move");
    if (!plan || plan.kind !== "move") return;

    expect(plan.captures).toHaveLength(1);
    expect(plan.captures[0].die).toEqual({ owner: 2, value: 2 });
    expect(plan.absorptions).toHaveLength(1);
    expect(plan.absorptions[0].coord).toEqual(labelToCoord("G1"));
    expect(plan.absorptions[0].fromValue).toBe(1);
    expect(plan.absorptions[0].toValue).toBe(3);
    expect(plan.absorptions[0].startMs).toBeGreaterThanOrEqual(
      plan.captures[0].endMs,
    );
  });

  it("plans push chains and bump-captures with staggered timing", () => {
    const prev = makeCustomState([
      ["D2", 1, 1],
      ["D3", 1, 2],
      ["D4", 1, 3],
      ["D5", 2, 2],
      ["G1", 2, 5],
      ["G2", 2, 5],
      ["G3", 2, 5],
      ["G4", 2, 4],
      ["G5", 2, 4],
    ]);
    const next = applyAction(prev, {
      type: "move",
      from: labelToCoord("D2"),
      dir: DIR_E,
    });

    const plan = buildAnimationPlan(prev, next);
    expect(plan?.kind).toBe("move");
    if (!plan || plan.kind !== "move") return;

    expect(plan.bumps).toHaveLength(2);
    expect(plan.bumps[1].segments[0].startMs).toBeGreaterThan(
      plan.bumps[0].segments[0].startMs,
    );
    expect(plan.captures).toHaveLength(1);
    expect(plan.captures[0].triggerMs).toBe(plan.bumps[1].segments[0].endMs);
  });

  it("handles full-row wraparound bump onto the moving die's starting hex", () => {
    const prev = createInitialState(1);
    const from = labelToCoord("A1");
    const next = applyAction(prev, { type: "move", from, dir: DIR_E });

    const plan = buildAnimationPlan(prev, next);
    expect(plan?.kind).toBe("move");
    if (!plan || plan.kind !== "move") return;

    expect(plan.bumps).toHaveLength(8);
    const wrappedBump = plan.bumps.find((b) => b.segments[0].wrapped);
    expect(wrappedBump).toBeDefined();
    expect(wrappedBump?.segments[0].goingRight).toBe(true);
    expect(wrappedBump?.segments[0].to).toEqual(from);
  });

  it("plans Split Core flash, L/R exit tracks, and separated exit bump chains", () => {
    const prev = makeCustomState([
      ["E2", 1, 3],
      ["F5", 1, 2],
      ["D5", 1, 2],
      ["G1", 2, 5],
      ["G2", 2, 5],
      ["G3", 2, 5],
      ["G4", 2, 5],
      ["G5", 2, 5],
    ]);
    const next = applyAction(prev, {
      type: "move",
      from: labelToCoord("E2"),
      dir: DIR_E,
    });

    const plan = buildAnimationPlan(prev, next);
    expect(plan?.kind).toBe("move");
    if (!plan || plan.kind !== "move") return;

    expect(plan.moveKind).toBe("chamber");
    expect(plan.splitFlash?.coord).toEqual(CHAMBER);
    expect(plan.splitFlash?.didSplit).toBe(true);
    expect(plan.splitFlash?.leftValue).toBe(2);
    expect(plan.splitFlash?.rightValue).toBe(1);
    expect(plan.splitExits).toHaveLength(2);
    expect(plan.splitExits[0].splitLabel).toBe("L");
    expect(plan.splitExits[1].splitLabel).toBe("R");
    expect(plan.bumps).toHaveLength(2);
    expect(plan.bumps[0].segments[0].startMs).toBe(
      plan.splitExits[0].segments[0].endMs,
    );
    expect(plan.bumps[1].segments[0].startMs).toBe(
      plan.splitExits[1].segments[0].endMs,
    );
    expect(plan.hiddenCoords).not.toContain(coordKey(CHAMBER));
  });

  it("plans normal and cylindrical wraparound pip shifts with staggered orbs", () => {
    const init = createInitialState(1);
    const normalNext = applyAction(init, {
      type: "exchange",
      from: labelToCoord("A6"),
      to: labelToCoord("A7"),
      amount: 2,
    });

    const normalPlan = buildAnimationPlan(init, normalNext);
    expect(normalPlan?.kind).toBe("exchange");
    if (!normalPlan || normalPlan.kind !== "exchange") return;
    expect(normalPlan.amount).toBe(2);
    expect(normalPlan.fromBefore).toBe(4);
    expect(normalPlan.fromAfter).toBe(2);
    expect(normalPlan.toBefore).toBe(3);
    expect(normalPlan.toAfter).toBe(5);
    expect(normalPlan.wrapped).toBe(false);
    expect(normalPlan.totalMs).toBe(
      normalPlan.orbStartMs +
        normalPlan.orbStaggerMs +
        normalPlan.orbFlightMs +
        220,
    );

    const wrapSameRow = makeCustomState([
      ["A9", 1, 4],
      ["A1", 1, 2],
    ]);
    const wrapSameNext = applyAction(wrapSameRow, {
      type: "exchange",
      from: labelToCoord("A9"),
      to: labelToCoord("A1"),
      amount: 2,
    });
    const wrapSamePlan = buildAnimationPlan(wrapSameRow, wrapSameNext);
    expect(wrapSamePlan?.kind).toBe("exchange");
    if (wrapSamePlan?.kind === "exchange") {
      expect(wrapSamePlan.wrapped).toBe(true);
      expect(wrapSamePlan.goingRight).toBe(true);
    }

    const wrapDiag = makeCustomState([
      ["C9", 1, 4],
      ["B1", 1, 2],
    ]);
    const wrapDiagNext = applyAction(wrapDiag, {
      type: "exchange",
      from: labelToCoord("C9"),
      to: labelToCoord("B1"),
      amount: 1,
    });
    const wrapDiagPlan = buildAnimationPlan(wrapDiag, wrapDiagNext);
    expect(wrapDiagPlan?.kind).toBe("exchange");
    if (wrapDiagPlan?.kind === "exchange") {
      expect(wrapDiagPlan.wrapped).toBe(true);
      expect(wrapDiagPlan.goingRight).toBe(true);
    }
  });

  it("plans manual tied absorption choices after a capture", () => {
    const prev = makeCustomState([
      ["D4", 1, 2],
      ["D6", 2, 2],
      ["G1", 2, 3],
      ["G2", 2, 3],
      ["G3", 2, 5],
      ["G4", 2, 6],
      ["G5", 2, 6],
    ]);
    const afterCapture = applyAction(prev, {
      type: "move",
      from: labelToCoord("D4"),
      dir: DIR_E,
    });
    expect(afterCapture.pendingAbsorption).not.toBeNull();

    const g1 = labelToCoord("G1");
    const afterAbsorb = applyAction(afterCapture, { type: "absorb", coord: g1 });
    expect(hasBoardChanged(afterCapture.board, afterAbsorb.board)).toBe(true);

    const plan = buildAnimationPlan(afterCapture, afterAbsorb);
    expect(plan?.kind).toBe("absorb");
    if (!plan || plan.kind !== "absorb") return;
    expect(plan.player).toBe(2);
    expect(plan.absorptions).toHaveLength(1);
    expect(plan.absorptions[0].coord).toEqual(g1);
    expect(plan.absorptions[0].fromValue).toBe(3);
    expect(plan.absorptions[0].toValue).toBe(5);
  });

  it("returns null for identical state, undo, reset, and resign transitions", () => {
    const s0 = createInitialState(1);
    const s1 = applyAction(s0, {
      type: "move",
      from: labelToCoord("A6"),
      dir: DIR_NW,
    });
    const resigned = resignGame(s1, 2);

    expect(buildAnimationPlan(s0, s0)).toBeNull();
    expect(buildAnimationPlan(s1, s0)).toBeNull();
    expect(buildAnimationPlan(s1, createInitialState(1))).toBeNull();
    expect(buildAnimationPlan(s1, resigned)).toBeNull();
  });
});
