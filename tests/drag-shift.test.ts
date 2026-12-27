import { describe, expect, it } from "vitest";
import {
  BOARD_METRICS,
  hexCenter,
  rawHexCenter,
  shouldTriggerHoverPreview,
  transformPoint,
} from "../src/client/board-svg";
import {
  findPipShiftDropTarget,
  getDragThresholdPx,
} from "../src/client/pip-shift-drag";
import { labelToCoord } from "../src/engine/board";

describe("findPipShiftDropTarget", () => {
  it("snaps when dropped on an adjacent friendly receiver", () => {
    const from = labelToCoord("A6");
    const target = labelToCoord("A7");
    const pt = hexCenter(target, false);

    const match = findPipShiftDropTarget(from, [target], pt, false);
    expect(match).not.toBeNull();
    expect(match?.coord).toEqual(target);
    expect(match?.wrapped).toBe(false);
    expect(match?.anchorPt).toEqual(pt);
  });

  it("returns null when dropped on the origin hex or far away", () => {
    const from = labelToCoord("A6");
    const target = labelToCoord("A7");

    expect(
      findPipShiftDropTarget(from, [target], hexCenter(from, false), false),
    ).toBeNull();
    expect(
      findPipShiftDropTarget(
        from,
        [target],
        hexCenter(labelToCoord("E5"), false),
        false,
      ),
    ).toBeNull();
  });

  it("snaps from C9 onto B1's right-seam mirror and vice versa", () => {
    const c9 = labelToCoord("C9");
    const b1 = labelToCoord("B1");
    const b1Mirror = transformPoint(
      BOARD_METRICS.SEAM_LEFT + BOARD_METRICS.BOARD_W,
      rawHexCenter(b1.r, b1.c).y,
      false,
    );

    const matchToB1 = findPipShiftDropTarget(c9, [b1], b1Mirror, false);
    expect(matchToB1).not.toBeNull();
    expect(matchToB1?.coord).toEqual(b1);
    expect(matchToB1?.wrapped).toBe(true);
    expect(matchToB1?.goingRight).toBe(true);
    expect(matchToB1?.anchorPt).toEqual(b1Mirror);

    const c9AcrossLeft = transformPoint(
      rawHexCenter(c9.r, c9.c).x - BOARD_METRICS.BOARD_W,
      rawHexCenter(c9.r, c9.c).y,
      false,
    );
    const matchToC9 = findPipShiftDropTarget(b1, [c9], c9AcrossLeft, false);
    expect(matchToC9).not.toBeNull();
    expect(matchToC9?.coord).toEqual(c9);
    expect(matchToC9?.wrapped).toBe(true);
    expect(matchToC9?.goingRight).toBe(false);
  });

  it("snaps across the right seam from A9 to A1", () => {
    const a9 = labelToCoord("A9");
    const a1 = labelToCoord("A1");
    const a1AcrossRight = transformPoint(
      rawHexCenter(a1.r, a1.c).x + BOARD_METRICS.BOARD_W,
      rawHexCenter(a1.r, a1.c).y,
      false,
    );

    const match = findPipShiftDropTarget(a9, [a1], a1AcrossRight, false);
    expect(match).not.toBeNull();
    expect(match?.coord).toEqual(a1);
    expect(match?.wrapped).toBe(true);
    expect(match?.goingRight).toBe(true);
    expect(match?.anchorPt).toEqual(a1AcrossRight);
  });

  it("matches rotated coordinates when the board is flipped", () => {
    const a9 = labelToCoord("A9");
    const a1 = labelToCoord("A1");
    const a1AcrossRightFlipped = transformPoint(
      rawHexCenter(a1.r, a1.c).x + BOARD_METRICS.BOARD_W,
      rawHexCenter(a1.r, a1.c).y,
      true,
    );

    const match = findPipShiftDropTarget(a9, [a1], a1AcrossRightFlipped, true);
    expect(match).not.toBeNull();
    expect(match?.coord).toEqual(a1);
    expect(match?.wrapped).toBe(true);
    expect(match?.goingRight).toBe(true);
    expect(match?.anchorPt).toEqual(a1AcrossRightFlipped);

    // Unflipped point should NOT match on a flipped board.
    const unflippedPt = hexCenter(labelToCoord("A7"), false);
    expect(
      findPipShiftDropTarget(
        labelToCoord("A6"),
        [labelToCoord("A7")],
        unflippedPt,
        true,
      ),
    ).toBeNull();
  });
});

describe("touch and pointer safeguards", () => {
  it("triggers hover previews only for mouse pointers", () => {
    expect(shouldTriggerHoverPreview("mouse")).toBe(true);
    expect(shouldTriggerHoverPreview("touch")).toBe(false);
    expect(shouldTriggerHoverPreview("pen")).toBe(false);
    expect(shouldTriggerHoverPreview("")).toBe(false);
  });

  it("uses a larger drag threshold for touch than mouse or pen", () => {
    expect(getDragThresholdPx("touch")).toBe(14);
    expect(getDragThresholdPx("touch")).toBeGreaterThan(getDragThresholdPx("mouse"));
    expect(getDragThresholdPx("mouse")).toBe(8);
    expect(getDragThresholdPx("pen")).toBe(8);
  });
});
