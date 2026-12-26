import { describe, expect, it } from "vitest";
import {
  decodeActionLog,
  deserializeAutoSave,
  encodeActionLog,
  MAX_COOKIE_VALUE_LEN,
  serializeAutoSave,
} from "../src/client/autosave";
import { labelToCoord } from "../src/engine/board";
import {
  applyAction,
  createInitialState,
  getAllLegalActions,
  getLegalExchangesForDie,
  getLegalMovesForDie,
} from "../src/engine/rules";
import type { GameAction, GameState, MoveAction } from "../src/engine/types";

const SAFE_RE = /^[A-Za-z0-9._-]+$/;

function playSequence(actions: GameAction[]): GameState {
  let state = createInitialState(1);
  for (const action of actions) {
    state = applyAction(state, action);
  }
  return state;
}

describe("cookie auto-save serialization", () => {
  it("round-trips move, exchange, and absorb actions through encodeActionLog/decodeActionLog", () => {
    const actions: GameAction[] = [
      { type: "move", from: { r: 0, c: 5 }, dir: 4 },
      { type: "exchange", from: { r: 0, c: 5 }, to: { r: 0, c: 6 }, amount: 2 },
      { type: "absorb", coord: { r: 8, c: 1 } },
    ];
    const encoded = encodeActionLog(actions);
    expect(encoded).toBe("m054e05062a81");
    expect(encoded).toMatch(SAFE_RE);
    expect(decodeActionLog(encoded)).toEqual(actions);
    expect(decodeActionLog("m05")).toBeNull();
    expect(decodeActionLog("x001")).toBeNull();
    expect(decodeActionLog("e01029")).toBeNull();
  });

  it("round-trips a Local 2P game with moves, pip shifts, captures, and absorption", () => {
    let state = createInitialState(1);
    const actions: GameAction[] = [];

    const push = (action: GameAction) => {
      state = applyAction(state, action);
      actions.push(action);
    };

    // P1 pip shift A6 -> A7 by 2
    const p1Shift = getLegalExchangesForDie(state, labelToCoord("A6")).find(
      (ex) => ex.to.r === 0 && ex.to.c === 6 && ex.amount === 2,
    )!;
    expect(p1Shift).toBeDefined();
    push(p1Shift);

    // P2 slide, then search deterministically for a capture sequence + absorption
    let sawCapture = false;
    let sawAbsorb = false;
    for (let step = 0; step < 60 && state.winner === null; step++) {
      const legal = getAllLegalActions(state);
      expect(legal.length).toBeGreaterThan(0);

      let chosen: GameAction = legal[0];
      if (state.pendingAbsorption) {
        sawAbsorb = true;
        chosen = legal[0];
      } else {
        const moveCap = legal.find((a) => {
          if (a.type !== "move") return false;
          const m = getLegalMovesForDie(state, a.from).find((mv) => mv.dir === a.dir);
          return m && m.captures.length > 0;
        });
        if (moveCap) {
          sawCapture = true;
          chosen = moveCap;
        } else {
          // Pick alternating legal moves to advance toward captures
          chosen = legal[step % legal.length];
        }
      }
      push(chosen);
      if (sawCapture && sawAbsorb && !state.pendingAbsorption) {
        break;
      }
    }

    expect(sawCapture).toBe(true);

    const raw = serializeAutoSave({
      mode: "local",
      difficulty: "medium",
      flipped: true,
      state,
      actionLog: actions,
    });
    expect(raw.startsWith("v1.L.lo.m.1.")).toBe(true);
    expect(raw).toMatch(SAFE_RE);

    const restored = deserializeAutoSave(raw);
    expect(restored).not.toBeNull();
    expect(restored?.kind).toBe("local");
    if (!restored || restored.kind !== "local") return;

    expect(restored.mode).toBe("local");
    expect(restored.difficulty).toBe("medium");
    expect(restored.flipped).toBe(true);
    expect(restored.fromSnapshot).toBe(false);
    expect(restored.actionLog).toEqual(actions);
    expect(restored.state.board).toEqual(state.board);
    expect(restored.state.currentPlayer).toBe(state.currentPlayer);
    expect(restored.state.turnNumber).toBe(state.turnNumber);
    expect(restored.state.positionCounts).toEqual(state.positionCounts);
    expect(restored.state.history).toEqual(state.history);
    expect(restored.state.lastMovePreview).toEqual(state.lastMovePreview);
    expect(restored.state.lastHighlightCoords).toEqual(state.lastHighlightCoords);
    expect(restored.undoStack.length).toBe(actions.length);
  });

  it("tracks only Player 1 turns in undoStack for vs. AI including mid-AI-turn saves", () => {
    const p1Move: MoveAction = {
      type: "move",
      from: labelToCoord("A6"),
      dir: 4,
    };
    const s1 = applyAction(createInitialState(1), p1Move);
    expect(s1.currentPlayer).toBe(2);

    // Save mid-AI turn
    const midRaw = serializeAutoSave({
      mode: "ai",
      difficulty: "hard",
      flipped: false,
      state: s1,
      actionLog: [p1Move],
    });
    expect(midRaw).toMatch(SAFE_RE);

    const midRestored = deserializeAutoSave(midRaw);
    expect(midRestored?.kind).toBe("local");
    if (!midRestored || midRestored.kind !== "local") return;
    expect(midRestored.mode).toBe("ai");
    expect(midRestored.difficulty).toBe("hard");
    expect(midRestored.state.currentPlayer).toBe(2);
    expect(midRestored.undoStack).toHaveLength(1);
    expect(midRestored.undoStack[0].actionCount).toBe(0);

    // Add AI response + second P1 move
    const aiAction = getAllLegalActions(s1)[0];
    const s2 = applyAction(s1, aiAction);
    const p1Second = getAllLegalActions(s2)[0];
    const s3 = applyAction(s2, p1Second);
    const actions = [p1Move, aiAction, p1Second];

    const fullRaw = serializeAutoSave({
      mode: "ai",
      difficulty: "easy",
      flipped: false,
      state: s3,
      actionLog: actions,
    });
    const fullRestored = deserializeAutoSave(fullRaw);
    expect(fullRestored?.kind).toBe("local");
    if (!fullRestored || fullRestored.kind !== "local") return;

    expect(fullRestored.actionLog).toEqual(actions);
    expect(fullRestored.undoStack.map((u) => u.actionCount)).toEqual([0, 2]);
    expect(fullRestored.undoStack[1].state.board).toEqual(s2.board);
  });

  it("falls back to compact snapshot for forceSnapshot or oversized action logs", () => {
    const base = createInitialState(1);
    const pendingState: GameState = {
      ...base,
      turnNumber: 12,
      currentPlayer: 1,
      pendingAbsorption: {
        player: 2,
        remaining: 2,
        eligibleMinValue: 1,
        eligibleCoords: [labelToCoord("I1"), labelToCoord("I9")],
      },
    };

    const forced = serializeAutoSave({
      mode: "local",
      difficulty: "medium",
      flipped: false,
      state: pendingState,
      actionLog: [],
      forceSnapshot: true,
    });
    expect(forced.startsWith("v1.S.lo.m.0.12.1.0._.2-2-1-8088.")).toBe(true);
    expect(forced.length).toBeLessThan(250);
    expect(forced).toMatch(SAFE_RE);

    const restoredPending = deserializeAutoSave(forced);
    expect(restoredPending?.kind).toBe("local");
    if (!restoredPending || restoredPending.kind !== "local") return;
    expect(restoredPending.fromSnapshot).toBe(true);
    expect(restoredPending.state.board).toEqual(pendingState.board);
    expect(restoredPending.state.turnNumber).toBe(12);
    expect(restoredPending.state.currentPlayer).toBe(1);
    expect(restoredPending.state.pendingAbsorption).toEqual(
      pendingState.pendingAbsorption,
    );
    expect(restoredPending.undoStack).toEqual([]);
    expect(restoredPending.actionLog).toEqual([]);

    // Winner / winReason preservation
    const finishedState: GameState = {
      ...base,
      turnNumber: 24,
      winner: 2,
      winReason: "attrition",
      pendingAbsorption: null,
    };
    const finishedRaw = serializeAutoSave({
      mode: "ai",
      difficulty: "hard",
      flipped: true,
      state: finishedState,
      actionLog: [],
      forceSnapshot: true,
    });
    const finishedRestored = deserializeAutoSave(finishedRaw);
    expect(finishedRestored?.kind).toBe("local");
    if (!finishedRestored || finishedRestored.kind !== "local") return;
    expect(finishedRestored.state.winner).toBe(2);
    expect(finishedRestored.state.winReason).toBe("attrition");

    // Oversized action log triggers snapshot fallback automatically
    const hugeActions: GameAction[] = Array.from(
      { length: Math.ceil((MAX_COOKIE_VALUE_LEN + 200) / 4) },
      () => ({ type: "move", from: { r: 0, c: 5 }, dir: 4 }),
    );
    const oversized = serializeAutoSave({
      mode: "local",
      difficulty: "medium",
      flipped: false,
      state: playSequence([]),
      actionLog: hugeActions,
    });
    expect(oversized.startsWith("v1.S.")).toBe(true);
    expect(oversized.length).toBeLessThan(250);
    expect(oversized).toMatch(SAFE_RE);
  });

  it("round-trips online room pointers", () => {
    const raw = serializeAutoSave({
      mode: "online",
      roomCode: "ab23cd",
      difficulty: "hard",
      flipped: true,
    });
    expect(raw).toBe("v1.O.AB23CD.h.1");
    expect(raw).toMatch(SAFE_RE);
    expect(deserializeAutoSave(raw)).toEqual({
      kind: "online",
      roomCode: "AB23CD",
      difficulty: "hard",
      flipped: true,
    });
  });

  it("returns null without throwing for corrupted, invalid, or illegal saves", () => {
    expect(deserializeAutoSave("")).toBeNull();
    expect(deserializeAutoSave("v2.L.lo.m.0.")).toBeNull();
    expect(deserializeAutoSave("v1.L.lo.m.0.m000;evil")).toBeNull();
    expect(deserializeAutoSave("v1.L.lo.m.0.m444")).toBeNull(); // illegal move from empty E5
    expect(deserializeAutoSave("v1.O.bad!.m.0")).toBeNull();
    expect(deserializeAutoSave("v1.O.AB.m.0")).toBeNull(); // room code too short
    expect(deserializeAutoSave("v1.S.lo.m.0.1.1.0._.-.short")).toBeNull();
    // Winner null with non-null winReason
    expect(
      deserializeAutoSave(
        `v1.S.lo.m.0.1.1.0.a.-.${"_".repeat(81)}`,
      ),
    ).toBeNull();
    // Too many dice (>10) for player 1
    expect(
      deserializeAutoSave(
        `v1.S.lo.m.0.1.1.0._.-.${"1".repeat(11)}${"_".repeat(70)}`,
      ),
    ).toBeNull();
    // Invalid absorption pointing to empty cell
    expect(
      deserializeAutoSave(
        `v1.S.lo.m.0.1.1.0._.1-2-1-44.${"_".repeat(81)}`,
      ),
    ).toBeNull();
  });
});
