import { describe, expect, it } from "vitest";
import {
  BOARD_SIZE,
  DIR_E,
  DIR_NE,
  DIR_NW,
  DIR_SE,
  DIR_W,
  labelToCoord,
} from "../src/engine/board";
import {
  TARGET_SUM,
  applyAction,
  createInitialState,
  getAllLegalActions,
  getPlayerStats,
  getPreviewExchangesForDie,
  getPreviewMovesForDie,
  simulateMove,
  timeoutGame,
} from "../src/engine/rules";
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

describe("Chase exact rules engine", () => {
  it("sets up 9 dice totaling 25 on each home row with 1 spare", () => {
    const state = createInitialState(1);
    const p1 = getPlayerStats(state.board, 1);
    const p2 = getPlayerStats(state.board, 2);
    expect(p1.onBoardCount).toBe(9);
    expect(p1.reserveCount).toBe(1);
    expect(p1.totalPips).toBe(25);
    expect(p2.onBoardCount).toBe(9);
    expect(p2.reserveCount).toBe(1);
    expect(p2.totalPips).toBe(25);
  });

  it("executes the full-row 9-dice wraparound bump on turn 1", () => {
    const state = createInitialState(1);
    const next = applyAction(state, {
      type: "move",
      from: labelToCoord("A1"),
      dir: DIR_E,
    });
    expect(next.board[0][0]?.value).toBe(1); // A9 bumped into vacated A1
    expect(next.board[0][1]?.value).toBe(1); // original A1 landed on A2
    expect(next.board[0][2]?.value).toBe(2);
    expect(next.board[0][5]?.value).toBe(5);
    expect(getPlayerStats(next.board, 1).totalPips).toBe(25);
    expect(next.currentPlayer).toBe(2);
  });

  it("blocks movement through another die or through the Chamber", () => {
    const blockedByDie = makeCustomState([
      ["C2", 1, 4],
      ["C4", 2, 1],
    ]);
    expect(simulateMove(blockedByDie, labelToCoord("C2"), DIR_E)).toBeNull();

    const blockedByChamber = makeCustomState([
      ["E3", 1, 4],
    ]);
    expect(simulateMove(blockedByChamber, labelToCoord("E3"), DIR_E)).toBeNull();

    // Landing on Chamber by exact count IS legal
    const landsOnChamber = makeCustomState([
      ["E3", 1, 2],
    ]);
    expect(simulateMove(landsOnChamber, labelToCoord("E3"), DIR_E)).not.toBeNull();
  });

  it("forbids bumping any friendly die into the Chamber", () => {
    const state = makeCustomState([
      ["E3", 1, 1],
      ["E4", 1, 2],
    ]);
    expect(simulateMove(state, labelToCoord("E3"), DIR_E)).toBeNull();
  });

  it("handles bump chain capturing an enemy die", () => {
    const state = makeCustomState([
      ["C2", 1, 1],
      ["C3", 1, 4],
      ["C4", 2, 3],
      ["I1", 2, 6],
      ["I2", 2, 6],
      ["I3", 2, 6],
      ["I4", 2, 4],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 6],
      ["A4", 1, 2],
    ]);
    // C2(1) bumps C3(4) into C4(enemy 3)
    const next = applyAction(state, {
      type: "move",
      from: labelToCoord("C2"),
      dir: DIR_E,
    });
    expect(next.board[2][2]?.owner).toBe(1);
    expect(next.board[2][2]?.value).toBe(1);
    expect(next.board[2][3]?.owner).toBe(1);
    expect(next.board[2][3]?.value).toBe(4);
    expect(next.winner).toBe(1); // P2 dropped to 4 dice
    expect(next.winReason).toBe("attrition");
  });

  it("splits odd dice in the Chamber with larger half exiting LEFT", () => {
    const state = makeCustomState([
      ["C5", 1, 5],
      ["A1", 1, 5],
      ["A2", 1, 5],
      ["A3", 1, 5],
      ["A4", 1, 5],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    // Verify entering E5 from E2 heading East with 3 splits 2 left (F5) and 1 right (D5)
    const eastSplit = makeCustomState([
      ["E2", 1, 3],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 6],
      ["A4", 1, 4],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    const res = applyAction(eastSplit, {
      type: "move",
      from: labelToCoord("E2"),
      dir: DIR_E,
    });
    expect(res.board[5][4]?.value).toBe(2); // F5 (left)
    expect(res.board[3][4]?.value).toBe(1); // D5 (right)
    expect(getPlayerStats(res.board, 1).onBoardCount).toBe(6);
    expect(getPlayerStats(res.board, 1).totalPips).toBe(25);
    void state;
  });

  it("handles unsplit Chamber entry for a 1-pip die or 10-dice player", () => {
    const oneDie = makeCustomState([
      ["E4", 1, 1],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 6],
      ["A4", 1, 6],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    const res1 = applyAction(oneDie, {
      type: "move",
      from: labelToCoord("E4"),
      dir: DIR_E,
    });
    expect(res1.board[5][4]?.value).toBe(1); // F5 (left)
    expect(res1.board[3][4]).toBeNull(); // D5 empty

    // 10 dice already on board -> no spare to split
    const tenDice = makeCustomState([
      ["E3", 1, 2],
      ["A1", 1, 1],
      ["A2", 1, 2],
      ["A3", 1, 2],
      ["A4", 1, 3],
      ["A5", 1, 3],
      ["A6", 1, 3],
      ["A7", 1, 3],
      ["A8", 1, 3],
      ["A9", 1, 3],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    const res10 = applyAction(tenDice, {
      type: "move",
      from: labelToCoord("E3"),
      dir: DIR_E,
    });
    expect(res10.board[5][4]?.value).toBe(2); // exits unchanged to left (F5)
    expect(res10.board[3][4]).toBeNull();
    expect(getPlayerStats(res10.board, 1).onBoardCount).toBe(10);
  });

  it("supports double capture from Chamber split and triggers absorption overflow", () => {
    const state = makeCustomState([
      ["E2", 1, 3],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 5],
      ["A4", 1, 5],
      // Two enemy dice sitting at Chamber exits F5 and D5!
      ["F5", 2, 3],
      ["D5", 2, 3],
      ["I1", 2, 3],
      ["I2", 2, 4],
      ["I3", 2, 4],
      ["I4", 2, 4],
      ["I5", 2, 4],
    ]);
    const afterSplit = applyAction(state, {
      type: "move",
      from: labelToCoord("E2"),
      dir: DIR_E,
    });
    // Captured 3 + 3 = 6 pips from P2.
    // Unique lowest I1(3) auto-absorbs 3->6, leaving deficit 3 across four tied 4's (I2,I3,I4,I5).
    expect(afterSplit.board[8][0]?.value).toBe(6);
    expect(afterSplit.pendingAbsorption).not.toBeNull();
    expect(afterSplit.pendingAbsorption?.player).toBe(2);
    expect(afterSplit.pendingAbsorption?.remaining).toBe(3);
    expect(afterSplit.pendingAbsorption?.eligibleMinValue).toBe(4);
    expect(afterSplit.pendingAbsorption?.eligibleCoords.length).toBe(4);

    // Absorb +2 on I2 (4->6), leaving deficit 1 among I3, I4, I5
    const step2 = applyAction(afterSplit, {
      type: "absorb",
      coord: labelToCoord("I2"),
    });
    expect(step2.board[8][1]?.value).toBe(6);
    expect(step2.pendingAbsorption?.remaining).toBe(1);

    // Absorb +1 on I3 (4->5), turn completes and P2 moves!
    const step3 = applyAction(step2, {
      type: "absorb",
      coord: labelToCoord("I3"),
    });
    expect(step3.pendingAbsorption).toBeNull();
    expect(getPlayerStats(step3.board, 2).totalPips).toBe(25);
    expect(step3.currentPlayer).toBe(2);
  });

  it("supports adjacent pip transfer including cylindrical wraparound adjacency", () => {
    const state = makeCustomState([
      ["C9", 1, 5],
      ["B1", 1, 2],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 6],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    const next = applyAction(state, {
      type: "exchange",
      from: labelToCoord("C9"),
      to: labelToCoord("B1"),
      amount: 2,
    });
    expect(next.board[2][8]?.value).toBe(3);
    expect(next.board[1][0]?.value).toBe(4);
    expect(getPlayerStats(next.board, 1).totalPips).toBe(25);
    expect(next.currentPlayer).toBe(2);
  });

  it("detects draw by threefold repetition", () => {
    let state = makeCustomState([
      ["A1", 1, 5],
      ["A3", 1, 5],
      ["A5", 1, 5],
      ["A7", 1, 5],
      ["A9", 1, 5],
      ["I1", 2, 5],
      ["I3", 2, 5],
      ["I5", 2, 5],
      ["I7", 2, 5],
      ["I9", 2, 5],
    ]);
    // Exchange isn't possible (isolated); bounce back and forth via simple moves?
    // Give both sides an adjacent pair on E-W to shuttle a 1-pip die back & forth:
    state = makeCustomState([
      ["A1", 1, 1],
      ["A3", 1, 6],
      ["A4", 1, 6],
      ["A5", 1, 6],
      ["A6", 1, 6],
      ["I1", 2, 1],
      ["I3", 2, 6],
      ["I4", 2, 6],
      ["I5", 2, 6],
      ["I6", 2, 6],
    ]);
    // Repeat back and forth until draw triggers on the 3rd occurrence of the same position.
    for (let i = 0; i < 4 && state.winner === null; i++) {
      state = applyAction(state, { type: "move", from: labelToCoord("A1"), dir: DIR_E });
      if (state.winner !== null) break;
      state = applyAction(state, { type: "move", from: labelToCoord("I1"), dir: DIR_E });
      if (state.winner !== null) break;
      state = applyAction(state, { type: "move", from: labelToCoord("A2"), dir: DIR_W });
      if (state.winner !== null) break;
      state = applyAction(state, { type: "move", from: labelToCoord("I2"), dir: DIR_W });
    }
    expect(state.winner).toBe("draw");
    expect(state.winReason).toBe("repetition");
  });

  it("preserves exact 25-pip invariant across 150 random legal plies", () => {
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    let state = createInitialState(1);
    for (let ply = 0; ply < 150 && state.winner === null; ply++) {
      const actions = getAllLegalActions(state);
      expect(actions.length).toBeGreaterThan(0);
      const action = actions[Math.floor(rand() * actions.length)];
      state = applyAction(state, action);

      if (state.winner === null && state.pendingAbsorption === null) {
        expect(getPlayerStats(state.board, 1).totalPips).toBe(TARGET_SUM);
        expect(getPlayerStats(state.board, 2).totalPips).toBe(TARGET_SUM);
        expect(getPlayerStats(state.board, 1).onBoardCount).toBeGreaterThanOrEqual(5);
        expect(getPlayerStats(state.board, 2).onBoardCount).toBeGreaterThanOrEqual(5);
        expect(getPlayerStats(state.board, 1).onBoardCount).toBeLessThanOrEqual(10);
        expect(getPlayerStats(state.board, 2).onBoardCount).toBeLessThanOrEqual(10);
      }
    }
    void DIR_NE;
    void DIR_NW;
    void DIR_SE;
  });

  it("previews moves and exchanges for either side while waiting or absorbing, except after game over", () => {
    const start = createInitialState(1);
    const p1Moves = getPreviewMovesForDie(start, labelToCoord("A2"));
    const p2Moves = getPreviewMovesForDie(start, labelToCoord("I2"));
    expect(p1Moves.length).toBeGreaterThan(0);
    expect(p2Moves.length).toBeGreaterThan(0);

    const p2Exchanges = getPreviewExchangesForDie(start, labelToCoord("I5"));
    expect(p2Exchanges.length).toBeGreaterThan(0);

    // During pendingAbsorption, preview still returns legal slides/exchanges for either side
    const splitState = makeCustomState([
      ["E2", 1, 3],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 5],
      ["A4", 1, 5],
      ["F5", 2, 3],
      ["D5", 2, 3],
      ["I1", 2, 3],
      ["I2", 2, 4],
      ["I3", 2, 4],
      ["I4", 2, 4],
      ["I5", 2, 4],
    ]);
    const absorbing = applyAction(splitState, {
      type: "move",
      from: labelToCoord("E2"),
      dir: DIR_E,
    });
    expect(absorbing.pendingAbsorption).not.toBeNull();
    expect(getPreviewMovesForDie(absorbing, labelToCoord("A1")).length).toBeGreaterThan(0);
    expect(getPreviewExchangesForDie(absorbing, labelToCoord("I2")).length).toBeGreaterThan(0);

    // After winner is decided, preview helpers return empty arrays
    const finished: GameState = { ...start, winner: 1, winReason: "resign" };
    expect(getPreviewMovesForDie(finished, labelToCoord("A2"))).toEqual([]);
    expect(getPreviewExchangesForDie(finished, labelToCoord("A5"))).toEqual([]);
  });

  it("tracks lastAbsorbed across auto absorption, manual tied boosts, and clears on next move", () => {
    // Auto absorption: P1 C2(2) captures P2 C4(3); P2 has unique lowest die I1(2) -> I1 becomes 5
    const autoState = makeCustomState([
      ["C2", 1, 2],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 6],
      ["A4", 1, 5],
      ["C4", 2, 3],
      ["I1", 2, 2],
      ["I2", 2, 5],
      ["I3", 2, 5],
      ["I4", 2, 5],
      ["I5", 2, 5],
    ]);
    const afterAuto = applyAction(autoState, {
      type: "move",
      from: labelToCoord("C2"),
      dir: DIR_E,
    });
    expect(afterAuto.pendingAbsorption).toBeNull();
    expect(afterAuto.lastAbsorbed).toEqual([
      { coord: labelToCoord("I1"), owner: 2, fromValue: 2, toValue: 5 },
    ]);
    expect(afterAuto.lastHighlightCoords).toContainEqual(labelToCoord("I1"));

    // Next non-capture move clears lastAbsorbed
    const afterQuiet = applyAction(afterAuto, {
      type: "exchange",
      from: labelToCoord("I2"),
      to: labelToCoord("I1"),
      amount: 1,
    });
    expect(afterQuiet.lastAbsorbed).toEqual([]);

    // Manual tied absorption merging two boosts on the same move
    const tieState = makeCustomState([
      ["E2", 1, 3],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 5],
      ["A4", 1, 5],
      ["F5", 2, 3],
      ["D5", 2, 3],
      ["I1", 2, 3],
      ["I2", 2, 4],
      ["I3", 2, 4],
      ["I4", 2, 4],
      ["I5", 2, 4],
    ]);
    const s1 = applyAction(tieState, {
      type: "move",
      from: labelToCoord("E2"),
      dir: DIR_E,
    });
    expect(s1.pendingAbsorption?.remaining).toBe(3);
    const s2 = applyAction(s1, { type: "absorb", coord: labelToCoord("I2") });
    expect(s2.pendingAbsorption?.remaining).toBe(1);
    const s3 = applyAction(s2, { type: "absorb", coord: labelToCoord("I3") });
    expect(s3.pendingAbsorption).toBeNull();
    expect(s3.lastAbsorbed).toEqual([
      { coord: labelToCoord("I1"), owner: 2, fromValue: 3, toValue: 6 },
      { coord: labelToCoord("I2"), owner: 2, fromValue: 4, toValue: 6 },
      { coord: labelToCoord("I3"), owner: 2, fromValue: 4, toValue: 5 },
    ]);
    expect(s3.lastHighlightCoords).toContainEqual(labelToCoord("I1"));
    expect(s3.lastHighlightCoords).toContainEqual(labelToCoord("I2"));
    expect(s3.lastHighlightCoords).toContainEqual(labelToCoord("I3"));
  });

  it("marks opponent winner with timeout reason via timeoutGame", () => {
    const start = createInitialState(1);
    const timedOut = timeoutGame(start, 1);
    expect(timedOut.winner).toBe(2);
    expect(timedOut.winReason).toBe("timeout");
    expect(timedOut.pendingAbsorption).toBeNull();
  });
});
