import { describe, expect, it } from "vitest";
import {
  advanceClockOnAction,
  createClockState,
  detectClockFlag,
  formatClockMs,
  getEffectiveClockMs,
  isClockPresetId,
  pauseClockState,
  resumeClockState,
} from "../src/engine/clock";

describe("chess clock helpers", () => {
  it("creates null for off and initialized preset state otherwise", () => {
    expect(isClockPresetId("5+3")).toBe(true);
    expect(isClockPresetId("invalid")).toBe(false);
    expect(createClockState("off", 1, 1000)).toBeNull();

    const active = createClockState("5+3", 1, 1000);
    expect(active).toEqual({
      presetId: "5+3",
      initialMs: 300_000,
      incrementMs: 3_000,
      remainingMs: { 1: 300_000, 2: 300_000 },
      activePlayer: 1,
      lastTickAt: 1000,
    });

    const paused = createClockState("3+2", null, 2000);
    expect(paused?.activePlayer).toBeNull();
    expect(paused?.lastTickAt).toBeNull();
  });

  it("computes effective remaining time and detects flags accurately", () => {
    const clock = createClockState("3+0", 1, 10_000)!;
    expect(getEffectiveClockMs(clock, 15_500)).toEqual({
      1: 174_500,
      2: 180_000,
    });
    expect(detectClockFlag(clock, 189_999)).toBeNull();
    expect(detectClockFlag(clock, 190_000)).toBe(1);
    expect(getEffectiveClockMs(clock, 250_000)[1]).toBe(0);
  });

  it("pauses and resumes without losing elapsed time", () => {
    const running = createClockState("5+0", 1, 1_000)!;
    const paused = pauseClockState(running, 6_000);
    expect(paused.remainingMs).toEqual({ 1: 295_000, 2: 300_000 });
    expect(paused.lastTickAt).toBeNull();
    expect(getEffectiveClockMs(paused, 99_000)).toEqual({
      1: 295_000,
      2: 300_000,
    });

    const resumed = resumeClockState(paused, 1, 99_000);
    expect(resumed.lastTickAt).toBe(99_000);
    expect(getEffectiveClockMs(resumed, 101_000)).toEqual({
      1: 293_000,
      2: 300_000,
    });
  });

  it("adds Fischer increment only when a turn finishes and flags expired players", () => {
    const clock = createClockState("3+2", 1, 0)!;

    // Mid-turn absorption choice: turnCompleted = false -> no increment
    const midTurn = advanceClockOnAction(clock, 1, 2, false, 4_000);
    expect(midTurn.timedOut).toBeNull();
    expect(midTurn.clock.remainingMs).toEqual({ 1: 176_000, 2: 180_000 });

    // Full turn completed: +2000ms increment added to player 1
    const fullTurn = advanceClockOnAction(clock, 1, 2, true, 4_000);
    expect(fullTurn.timedOut).toBeNull();
    expect(fullTurn.clock.remainingMs).toEqual({ 1: 178_000, 2: 180_000 });
    expect(fullTurn.clock.activePlayer).toBe(2);
    expect(fullTurn.clock.lastTickAt).toBe(4_000);

    // Timeout on action attempt when remaining time is exhausted
    const flagged = advanceClockOnAction(fullTurn.clock, 2, 1, true, 184_000);
    expect(flagged.timedOut).toBe(2);
    expect(flagged.clock.remainingMs[2]).toBe(0);
    expect(flagged.clock.activePlayer).toBeNull();
    expect(flagged.clock.lastTickAt).toBeNull();
  });

  it("formats clock durations with tenths below 10 seconds", () => {
    expect(formatClockMs(300_000)).toBe("05:00");
    expect(formatClockMs(10_000)).toBe("00:10");
    expect(formatClockMs(9_999)).toBe("0:09.9");
    expect(formatClockMs(500)).toBe("0:00.5");
    expect(formatClockMs(0)).toBe("0:00.0");
    expect(formatClockMs(-120)).toBe("0:00.0");
  });
});
