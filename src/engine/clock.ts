import type { Player } from "./types";

export type ClockPresetId =
  | "off"
  | "3+0"
  | "3+2"
  | "5+0"
  | "5+3"
  | "10+0"
  | "10+5"
  | "15+10";

export interface ClockPresetOption {
  id: ClockPresetId;
  label: string;
  initialMs: number;
  incrementMs: number;
}

export const CLOCK_PRESETS: readonly ClockPresetOption[] = [
  { id: "off", label: "Off", initialMs: 0, incrementMs: 0 },
  { id: "3+0", label: "3 min", initialMs: 180_000, incrementMs: 0 },
  { id: "3+2", label: "3 + 2", initialMs: 180_000, incrementMs: 2_000 },
  { id: "5+0", label: "5 min", initialMs: 300_000, incrementMs: 0 },
  { id: "5+3", label: "5 + 3", initialMs: 300_000, incrementMs: 3_000 },
  { id: "10+0", label: "10 min", initialMs: 600_000, incrementMs: 0 },
  { id: "10+5", label: "10 + 5", initialMs: 600_000, incrementMs: 5_000 },
  { id: "15+10", label: "15 + 10", initialMs: 900_000, incrementMs: 10_000 },
] as const;

const PRESET_MAP = new Map<string, ClockPresetOption>(
  CLOCK_PRESETS.map((p) => [p.id, p]),
);

export function isClockPresetId(v: unknown): v is ClockPresetId {
  return typeof v === "string" && PRESET_MAP.has(v);
}

export function getClockPreset(id: ClockPresetId): ClockPresetOption {
  return PRESET_MAP.get(id) ?? CLOCK_PRESETS[0];
}

export interface ClockState {
  presetId: Exclude<ClockPresetId, "off">;
  initialMs: number;
  incrementMs: number;
  remainingMs: { 1: number; 2: number };
  activePlayer: Player | null;
  lastTickAt: number | null;
}

export function createClockState(
  presetId: ClockPresetId,
  activePlayer: Player | null,
  nowMs: number,
): ClockState | null {
  if (presetId === "off") return null;
  const preset = getClockPreset(presetId);
  return {
    presetId,
    initialMs: preset.initialMs,
    incrementMs: preset.incrementMs,
    remainingMs: { 1: preset.initialMs, 2: preset.initialMs },
    activePlayer,
    lastTickAt: activePlayer !== null ? nowMs : null,
  };
}

export function getEffectiveClockMs(
  clock: ClockState,
  nowMs: number,
): { 1: number; 2: number } {
  const next = { 1: Math.max(0, clock.remainingMs[1]), 2: Math.max(0, clock.remainingMs[2]) };
  if (clock.activePlayer !== null && clock.lastTickAt !== null) {
    const elapsed = Math.max(0, nowMs - clock.lastTickAt);
    next[clock.activePlayer] = Math.max(0, next[clock.activePlayer] - elapsed);
  }
  return next;
}

export function detectClockFlag(clock: ClockState, nowMs: number): Player | null {
  if (clock.activePlayer === null) return null;
  const eff = getEffectiveClockMs(clock, nowMs);
  return eff[clock.activePlayer] <= 0 ? clock.activePlayer : null;
}

export function pauseClockState(clock: ClockState, nowMs: number): ClockState {
  return {
    ...clock,
    remainingMs: getEffectiveClockMs(clock, nowMs),
    lastTickAt: null,
  };
}

export function resumeClockState(
  clock: ClockState,
  activePlayer: Player | null,
  nowMs: number,
): ClockState {
  return {
    ...clock,
    activePlayer,
    lastTickAt: activePlayer !== null ? nowMs : null,
  };
}

export function advanceClockOnAction(
  clock: ClockState,
  actorBefore: Player,
  actorAfter: Player | null,
  turnCompleted: boolean,
  nowMs: number,
): { clock: ClockState; timedOut: Player | null } {
  const eff = getEffectiveClockMs(clock, nowMs);
  if (eff[actorBefore] <= 0) {
    return {
      clock: {
        ...clock,
        remainingMs: { ...eff, [actorBefore]: 0 },
        activePlayer: null,
        lastTickAt: null,
      },
      timedOut: actorBefore,
    };
  }
  if (turnCompleted && actorAfter !== null && clock.incrementMs > 0) {
    eff[actorBefore] += clock.incrementMs;
  }
  return {
    clock: {
      ...clock,
      remainingMs: eff,
      activePlayer: actorAfter,
      lastTickAt: actorAfter !== null ? nowMs : null,
    },
    timedOut: null,
  };
}

export function formatClockMs(ms: number): string {
  const safe = Math.max(0, ms);
  if (safe < 10_000) {
    const tenths = Math.floor(safe / 100);
    const secs = Math.floor(tenths / 10);
    const dec = tenths % 10;
    return `0:${String(secs).padStart(2, "0")}.${dec}`;
  }
  const totalSecs = Math.ceil(safe / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
