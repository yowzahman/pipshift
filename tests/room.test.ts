import { describe, expect, it } from "vitest";
import { DIR_E, labelToCoord } from "../src/engine/board";
import {
  applyRoomAction,
  applyRoomRematch,
  applyRoomResign,
  buildPlayersPresence,
  createRoomRecord,
  resolveSeatJoin,
} from "../src/worker/room-logic";

describe("online room state machine", () => {
  it("assigns seat 1 on reconnect, seat 2 to guest, and seat 0 to spectators", () => {
    const room = createRoomRecord("ABC123", "tok-1", 1000, "Alice");

    const hostReconnect = resolveSeatJoin(room, "tok-1", "Alice", () => "unused", 1001);
    expect(hostReconnect.seat).toBe(1);
    expect(hostReconnect.token).toBe("tok-1");

    const guestJoin = resolveSeatJoin(room, null, "Bob", () => "tok-2", 1002);
    expect(guestJoin.seat).toBe(2);
    expect(guestJoin.token).toBe("tok-2");
    expect(guestJoin.record.seat2Name).toBe("Bob");

    const specJoin = resolveSeatJoin(guestJoin.record, null, "Eve", () => "tok-3", 1003);
    expect(specJoin.seat).toBe(0);
    expect(specJoin.token).toBeNull();
  });

  it("enforces opponent arrival, seat turn order, and blocks spectators", () => {
    const room = createRoomRecord("ROOM99", "tok-1", 1000, "Alice");
    const move = { type: "move" as const, from: labelToCoord("A1"), dir: DIR_E };

    // Waiting for seat 2
    expect(applyRoomAction(room, 1, move).ok).toBe(false);

    // Seat 2 joins
    const ready = resolveSeatJoin(room, null, "Bob", () => "tok-2", 1002).record;

    // Out of turn and spectator blocked
    expect(applyRoomAction(ready, 2, move).ok).toBe(false);
    expect(applyRoomAction(ready, 0, move).ok).toBe(false);

    // Seat 1 valid move succeeds and passes turn to seat 2
    const afterP1 = applyRoomAction(ready, 1, move);
    expect(afterP1.ok).toBe(true);
    if (afterP1.ok) {
      expect(afterP1.record.state.currentPlayer).toBe(2);
    }
  });

  it("handles resign and mutual rematch with starting-player swap", () => {
    let room = createRoomRecord("REM123", "tok-1", 1000, "Alice");
    room = resolveSeatJoin(room, null, "Bob", () => "tok-2", 1002).record;

    const resigned = applyRoomResign(room, 1);
    expect(resigned.ok).toBe(true);
    if (!resigned.ok) return;
    expect(resigned.record.state.winner).toBe(2);
    expect(resigned.record.state.winReason).toBe("resign");

    const vote1 = applyRoomRematch(resigned.record, 1);
    expect(vote1.ok && !vote1.restarted).toBe(true);
    if (!vote1.ok) return;

    const vote2 = applyRoomRematch(vote1.record, 2);
    expect(vote2.ok && vote2.restarted).toBe(true);
    if (!vote2.ok) return;
    expect(vote2.record.state.winner).toBeNull();
    expect(vote2.record.firstPlayer).toBe(2);
    expect(vote2.record.state.currentPlayer).toBe(2);
  });

  it("reports seat joined status in buildPlayersPresence", () => {
    const room = createRoomRecord("PRE123", "tok-1", 1000, "Alice");
    const waiting = buildPlayersPresence(room, new Set([1]));
    expect(waiting[1].joined).toBe(true);
    expect(waiting[2].joined).toBe(false);

    const ready = resolveSeatJoin(room, null, "Bob", () => "tok-2", 1002).record;
    const joined = buildPlayersPresence(ready, new Set([1]));
    expect(joined[1].joined).toBe(true);
    expect(joined[2].joined).toBe(true);
    expect(joined[2].connected).toBe(false);
  });
});
