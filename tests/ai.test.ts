import { describe, expect, it } from "vitest";
import { chooseAiAction } from "../src/engine/ai";
import { BOARD_SIZE, labelToCoord } from "../src/engine/board";
import { applyAction, createInitialState } from "../src/engine/rules";
import type { Die, GameState, Player } from "../src/engine/types";

function makeState(
  placements: [string, Player, number][],
  currentPlayer: Player = 2,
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

describe("AI opponent", () => {
  it("returns legal moves for all difficulties on the opening position", () => {
    const state = createInitialState(2);
    for (const diff of ["easy", "medium", "hard"] as const) {
      const action = chooseAiAction(state, diff, () => 0.25);
      const next = applyAction(state, action);
      expect(next).toBeDefined();
    }
  });

  it("takes an immediate winning capture on medium and hard", () => {
    const state = makeState([
      // Cobalt 2 at D5 can capture Coral 5 at F6 (Wait: NE from D5: E5=Chamber? No! NE from D5 (3,4) odd -> E5 (4,4) wait no, NW is E4, NE is E5!)
      // Use direct East capture: Cobalt 2 at C3 captures Coral 5 at C5.
      ["C3", 2, 2],
      ["I1", 2, 6],
      ["I2", 2, 6],
      ["I3", 2, 6],
      ["I4", 2, 5],
      ["C5", 1, 5],
      ["A1", 1, 5],
      ["A2", 1, 5],
      ["A3", 1, 5],
      ["A4", 1, 5],
    ]);

    for (const diff of ["medium", "hard"] as const) {
      const action = chooseAiAction(state, diff, () => 0.5);
      const next = applyAction(state, action);
      expect(next.winner).toBe(2);
    }
  });

  it("chooses a legal absorption target when tied", () => {
    const base = makeState([
      ["E2", 1, 3],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 5],
      ["A4", 1, 5],
      ["F5", 2, 2],
      ["I1", 2, 4],
      ["I2", 2, 4],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ], 1);
    const pending = applyAction(base, {
      type: "move",
      from: labelToCoord("E2"),
      dir: 0,
    });
    // Wait: F5 is left exit of E5 for East move! Captured 2 pips, tied across I1(4) and I2(4).
    expect(pending.pendingAbsorption?.player).toBe(2);
    const action = chooseAiAction(pending, "hard", () => 0.5);
    expect(action.type).toBe("absorb");
    const resolved = applyAction(pending, action);
    expect(resolved.pendingAbsorption).toBeNull();
  });

  it("responds quickly on hard difficulty", () => {
    const state = createInitialState(2);
    const t0 = Date.now();
    const action = chooseAiAction(state, "hard", () => 0.5);
    const elapsed = Date.now() - t0;
    expect(applyAction(state, action)).toBeDefined();
    expect(elapsed).toBeLessThan(800);
  });
});
