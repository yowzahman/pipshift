import { PLAYER_NAMES } from "../engine/brand";
import {
  advanceClockOnAction,
  type ClockPresetId,
  type ClockState,
  createClockState,
  detectClockFlag,
  getEffectiveClockMs,
  pauseClockState,
} from "../engine/clock";
import type { RematchVotes, RoomPlayers, Seat } from "../engine/protocol";
import {
  applyAction,
  createInitialState,
  opponentOf,
  resignGame,
  timeoutGame,
} from "../engine/rules";
import type { GameAction, GameState, Player } from "../engine/types";

export interface RoomRecord {
  roomCode: string;
  state: GameState;
  seat1Token: string;
  seat2Token: string | null;
  seat1Name: string;
  seat2Name: string;
  rematchP1: boolean;
  rematchP2: boolean;
  firstPlayer: Player;
  clock: ClockState | null;
  updatedAt: number;
}

export function createRoomRecord(
  roomCode: string,
  seat1Token: string,
  nowMs: number = Date.now(),
  seat1Name: string = PLAYER_NAMES[1],
  clockPreset: ClockPresetId = "off",
): RoomRecord {
  return {
    roomCode,
    state: createInitialState(1),
    seat1Token,
    seat2Token: null,
    seat1Name: sanitizeName(seat1Name, PLAYER_NAMES[1]),
    seat2Name: PLAYER_NAMES[2],
    rematchP1: false,
    rematchP2: false,
    firstPlayer: 1,
    clock: createClockState(clockPreset, null, nowMs),
    updatedAt: nowMs,
  };
}

export function sanitizeName(raw: string | undefined | null, fallback: string): string {
  const cleaned = (raw ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function applyRoomTimeoutCheck(
  record: RoomRecord,
  nowMs: number = Date.now(),
): { record: RoomRecord; changed: boolean } {
  if (record.state.winner !== null || !record.clock) {
    return { record, changed: false };
  }
  const flagged = detectClockFlag(record.clock, nowMs);
  if (!flagged) {
    return { record, changed: false };
  }
  const eff = getEffectiveClockMs(record.clock, nowMs);
  return {
    changed: true,
    record: {
      ...record,
      state: timeoutGame(record.state, flagged),
      clock: {
        ...record.clock,
        remainingMs: { ...eff, [flagged]: 0 },
        activePlayer: null,
        lastTickAt: null,
      },
      rematchP1: false,
      rematchP2: false,
      updatedAt: nowMs,
    },
  };
}

export function resolveSeatJoin(
  record: RoomRecord,
  providedToken: string | null | undefined,
  providedName: string | null | undefined,
  newTokenFactory: () => string,
  nowMs: number = Date.now(),
): { record: RoomRecord; seat: Seat; token: string | null; changed: boolean } {
  const cleanToken = providedToken?.trim() || "";

  if (cleanToken && cleanToken === record.seat1Token) {
    const nextName = providedName
      ? sanitizeName(providedName, record.seat1Name)
      : record.seat1Name;
    const changed = nextName !== record.seat1Name;
    return {
      record: changed ? { ...record, seat1Name: nextName, updatedAt: nowMs } : record,
      seat: 1,
      token: record.seat1Token,
      changed,
    };
  }

  if (cleanToken && record.seat2Token && cleanToken === record.seat2Token) {
    const nextName = providedName
      ? sanitizeName(providedName, record.seat2Name)
      : record.seat2Name;
    const changed = nextName !== record.seat2Name;
    return {
      record: changed ? { ...record, seat2Name: nextName, updatedAt: nowMs } : record,
      seat: 2,
      token: record.seat2Token,
      changed,
    };
  }

  if (!record.seat2Token) {
    const token = newTokenFactory();
    const nextName = sanitizeName(providedName, PLAYER_NAMES[2]);
    const startedClock: ClockState | null =
      record.clock && record.state.winner === null
        ? {
            ...record.clock,
            activePlayer: expectedActor(record.state),
            lastTickAt: nowMs,
          }
        : record.clock;
    return {
      record: {
        ...record,
        seat2Token: token,
        seat2Name: nextName,
        clock: startedClock,
        updatedAt: nowMs,
      },
      seat: 2,
      token,
      changed: true,
    };
  }

  return {
    record,
    seat: 0,
    token: null,
    changed: false,
  };
}

export function expectedActor(state: GameState): Player {
  return state.pendingAbsorption
    ? state.pendingAbsorption.player
    : state.currentPlayer;
}

export function applyRoomAction(
  record: RoomRecord,
  seat: Seat,
  action: GameAction,
  nowMs: number = Date.now(),
): { ok: true; record: RoomRecord } | { ok: false; error: string } {
  const timeoutRes = applyRoomTimeoutCheck(record, nowMs);
  if (timeoutRes.changed) {
    return { ok: true, record: timeoutRes.record };
  }
  if (seat !== 1 && seat !== 2) {
    return { ok: false, error: "Spectators cannot make moves." };
  }
  if (record.state.winner !== null) {
    return { ok: false, error: "This game has already ended." };
  }
  if (!record.seat2Token) {
    return { ok: false, error: "Waiting for opponent to join." };
  }
  const expected = expectedActor(record.state);
  if (seat !== expected) {
    return { ok: false, error: "It is not your turn." };
  }

  try {
    const nextState = applyAction(record.state, action);
    let nextClock = record.clock;
    if (record.clock) {
      const actorAfter =
        nextState.winner === null ? expectedActor(nextState) : null;
      const turnCompleted =
        nextState.winner === null && nextState.pendingAbsorption === null;
      const clockRes = advanceClockOnAction(
        record.clock,
        expected,
        actorAfter,
        turnCompleted,
        nowMs,
      );
      if (clockRes.timedOut) {
        return {
          ok: true,
          record: {
            ...record,
            state: timeoutGame(record.state, clockRes.timedOut),
            clock: clockRes.clock,
            rematchP1: false,
            rematchP2: false,
            updatedAt: nowMs,
          },
        };
      }
      nextClock = clockRes.clock;
    }
    return {
      ok: true,
      record: {
        ...record,
        state: nextState,
        clock: nextClock,
        updatedAt: nowMs,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Illegal action.",
    };
  }
}

export function applyRoomResign(
  record: RoomRecord,
  seat: Seat,
  nowMs: number = Date.now(),
): { ok: true; record: RoomRecord } | { ok: false; error: string } {
  if (seat !== 1 && seat !== 2) {
    return { ok: false, error: "Spectators cannot resign." };
  }
  if (record.state.winner !== null) {
    return { ok: false, error: "This game has already ended." };
  }
  const stoppedClock = record.clock
    ? { ...pauseClockState(record.clock, nowMs), activePlayer: null }
    : null;
  return {
    ok: true,
    record: {
      ...record,
      state: resignGame(record.state, seat),
      clock: stoppedClock,
      rematchP1: false,
      rematchP2: false,
      updatedAt: nowMs,
    },
  };
}

export function applyRoomRematch(
  record: RoomRecord,
  seat: Seat,
  nowMs: number = Date.now(),
): { ok: true; record: RoomRecord; restarted: boolean } | { ok: false; error: string } {
  if (seat !== 1 && seat !== 2) {
    return { ok: false, error: "Spectators cannot request a rematch." };
  }
  if (record.state.winner === null) {
    return { ok: false, error: "Finish the current game before starting a rematch." };
  }

  const rematchP1 = seat === 1 ? true : record.rematchP1;
  const rematchP2 = seat === 2 ? true : record.rematchP2;

  if (rematchP1 && rematchP2) {
    const nextStarter = opponentOf(record.firstPlayer);
    return {
      ok: true,
      restarted: true,
      record: {
        ...record,
        state: createInitialState(nextStarter),
        clock: record.clock
          ? createClockState(record.clock.presetId, nextStarter, nowMs)
          : null,
        rematchP1: false,
        rematchP2: false,
        firstPlayer: nextStarter,
        updatedAt: nowMs,
      },
    };
  }

  return {
    ok: true,
    restarted: false,
    record: {
      ...record,
      rematchP1,
      rematchP2,
      updatedAt: nowMs,
    },
  };
}

export function buildPlayersPresence(
  record: RoomRecord,
  connectedSeats: Set<Seat>,
): RoomPlayers {
  return {
    1: {
      name: record.seat1Name,
      connected: connectedSeats.has(1),
      joined: true,
    },
    2: {
      name: record.seat2Name,
      connected: connectedSeats.has(2),
      joined: record.seat2Token !== null,
    },
  };
}

export function buildRematchVotes(record: RoomRecord): RematchVotes {
  return {
    1: record.rematchP1,
    2: record.rematchP2,
  };
}

export function renameRoomSeat(
  record: RoomRecord,
  seat: Seat,
  name: string,
  nowMs: number = Date.now(),
): RoomRecord {
  if (seat === 1) {
    return { ...record, seat1Name: sanitizeName(name, PLAYER_NAMES[1]), updatedAt: nowMs };
  }
  if (seat === 2) {
    return { ...record, seat2Name: sanitizeName(name, PLAYER_NAMES[2]), updatedAt: nowMs };
  }
  return record;
}
