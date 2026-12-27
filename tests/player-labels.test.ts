import { describe, expect, it } from "vitest";
import { DIR_E, DIR_NE, labelToCoord } from "../src/engine/board";
import type { RoomPlayers } from "../src/engine/protocol";
import { applyAction, createInitialState } from "../src/engine/rules";
import type { Die, GameState, Player } from "../src/engine/types";
import {
  describeActionForConfirm,
  formatPlayerStripName,
  localizePlayerNamesInText,
  resolvePlayerName,
} from "../src/client/player-labels";

function customState(
  placements: [string, Player, number][],
  currentPlayer: Player = 1,
): GameState {
  const board: (Die | null)[][] = Array.from({ length: 9 }, () =>
    Array<Die | null>(9).fill(null),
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

describe("player labels and confirmation copy", () => {
  const onlinePlayers: RoomPlayers = {
    1: { name: "Bill", connected: true, joined: true },
    2: { name: "Tonya", connected: true, joined: true },
  };

  it("uses registered online names directly without palette suffixes", () => {
    expect(resolvePlayerName(1, "online", onlinePlayers)).toBe("Bill");
    expect(resolvePlayerName(2, "online", onlinePlayers)).toBe("Tonya");
    expect(resolvePlayerName(1, "online", {
      1: { name: "   ", connected: true, joined: true },
      2: { name: "Tonya", connected: true, joined: true },
    })).toBe("Tangerine");
    expect(resolvePlayerName(1, "local", onlinePlayers)).toBe("Tangerine");
    expect(resolvePlayerName(2, "ai", onlinePlayers)).toBe("Violet");
  });

  it("formats player strip names across modes and waiting-for-seat-2 state", () => {
    expect(formatPlayerStripName(1, "online", "medium", onlinePlayers, 1)).toBe(
      "Bill (You)",
    );
    expect(formatPlayerStripName(2, "online", "medium", onlinePlayers, 1)).toBe(
      "Tonya",
    );
    expect(
      formatPlayerStripName(
        2,
        "online",
        "medium",
        {
          1: { name: "Bill", connected: true, joined: true },
          2: { name: "Violet", connected: false, joined: false },
        },
        1,
      ),
    ).toBe("Waiting for player");
    expect(formatPlayerStripName(1, "ai", "hard", null, 0)).toBe("Tangerine (You)");
    expect(formatPlayerStripName(2, "ai", "hard", null, 0)).toBe("Violet (AI · Hard)");
    expect(formatPlayerStripName(1, "local", "easy", null, 0)).toBe("Tangerine");
  });

  it("localizes palette names inside history notes in a single pass", () => {
    expect(
      localizePlayerNamesInText(
        "Captured Violet 2 at G3; Tangerine A1 1→3",
        { 1: "Violet", 2: "Tangerine" },
      ),
    ).toBe("Captured Tangerine 2 at G3; Violet A1 1→3");
  });

  it("describes quiet slides, pushes, captures, core splits, pip shifts, and absorptions", () => {
    const start = createInitialState(1);
    const quiet = describeActionForConfirm(
      start,
      { type: "move", from: labelToCoord("A2"), dir: DIR_NE },
      { 1: "Bill", 2: "Tonya" },
    );
    expect(quiet.title).toBe("Confirm slide");
    expect(quiet.summary).toBe("Slide 2 from A2 → C3");
    expect(quiet.detail).toContain("Exact slide to an empty hex");

    const push = describeActionForConfirm(
      start,
      { type: "move", from: labelToCoord("A1"), dir: DIR_E },
      { 1: "Bill", 2: "Tonya" },
    );
    expect(push.title).toBe("Confirm push");
    expect(push.detail).toContain("Pushes");

    const shift = describeActionForConfirm(
      start,
      {
        type: "exchange",
        from: labelToCoord("A6"),
        to: labelToCoord("A7"),
        amount: 2,
      },
      { 1: "Bill", 2: "Tonya" },
    );
    expect(shift.title).toBe("Confirm pip shift");
    expect(shift.summary).toBe("Shift 2 pips: A6 → A7");
    expect(shift.detail).toBe("A6 becomes 2 (was 4); A7 becomes 5 (was 3).");

    const capState = customState([
      ["C2", 1, 2],
      ["C4", 2, 3],
      ["A1", 1, 6],
      ["A2", 1, 6],
      ["A3", 1, 6],
      ["A4", 1, 5],
      ["I1", 2, 5],
      ["I2", 2, 5],
      ["I3", 2, 4],
      ["I4", 2, 4],
      ["I5", 2, 4],
    ]);
    const cap = describeActionForConfirm(
      capState,
      { type: "move", from: labelToCoord("C2"), dir: DIR_E },
      { 1: "Bill", 2: "Tonya" },
    );
    expect(cap.title).toBe("Confirm capture");
    expect(cap.summary).toBe("Slide 2 from C2 → C4");
    expect(cap.detail).toBe("Captures Tonya's 3 at C4.");

    const splitState = customState([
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
    const split = describeActionForConfirm(
      splitState,
      { type: "move", from: labelToCoord("E2"), dir: DIR_E },
      { 1: "Bill", 2: "Tonya" },
    );
    expect(split.title).toBe("Confirm core split");
    expect(split.detail).toContain("Splits in E5 into 2 at F5 and 1 at D5");
    expect(split.detail).toContain("Tonya's 3");

    const afterSplit = applyAction(splitState, {
      type: "move",
      from: labelToCoord("E2"),
      dir: DIR_E,
    });
    const absorb = describeActionForConfirm(
      afterSplit,
      { type: "absorb", coord: labelToCoord("I2") },
      { 1: "Bill", 2: "Tonya" },
    );
    expect(absorb.title).toBe("Confirm pip boost");
    expect(absorb.summary).toBe("Add 2 captured pips to I2");
    expect(absorb.detail).toBe("I2 changes from 4 → 6.");
  });
});
