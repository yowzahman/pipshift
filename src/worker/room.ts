import { DurableObject } from "cloudflare:workers";
import {
  type ClockPresetId,
  type ClockState,
  getEffectiveClockMs,
} from "../engine/clock";
import type {
  ClientMessage,
  CreateRoomResponse,
  RoomSummaryResponse,
  Seat,
  ServerMessage,
} from "../engine/protocol";
import type { GameState, Player } from "../engine/types";
import {
  type RoomRecord,
  applyRoomAction,
  applyRoomRematch,
  applyRoomResign,
  applyRoomTimeoutCheck,
  buildPlayersPresence,
  buildRematchVotes,
  createRoomRecord,
  renameRoomSeat,
  resolveSeatJoin,
} from "./room-logic";

const ROOM_TTL_MS = 24 * 60 * 60 * 1000;

interface SocketAttachment {
  seat: Seat;
  token: string | null;
  name: string;
}

type RoomRow = {
  room_code: string;
  state_json: string;
  seat1_token: string;
  seat2_token: string | null;
  seat1_name: string;
  seat2_name: string;
  rematch_p1: number;
  rematch_p2: number;
  first_player: number;
  clock_json: string | null;
  updated_at: number;
};

export class GameRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          room_code TEXT NOT NULL,
          state_json TEXT NOT NULL,
          seat1_token TEXT NOT NULL,
          seat2_token TEXT,
          seat1_name TEXT NOT NULL,
          seat2_name TEXT NOT NULL,
          rematch_p1 INTEGER NOT NULL DEFAULT 0,
          rematch_p2 INTEGER NOT NULL DEFAULT 0,
          first_player INTEGER NOT NULL DEFAULT 1,
          clock_json TEXT,
          updated_at INTEGER NOT NULL
        )
      `);
      const cols = this.ctx.storage.sql
        .exec<{ name: string }>("PRAGMA table_info(room_meta)")
        .toArray();
      if (!cols.some((c) => c.name === "clock_json")) {
        this.ctx.storage.sql.exec("ALTER TABLE room_meta ADD COLUMN clock_json TEXT");
      }
    });
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  private loadRoom(): RoomRecord | null {
    const rows = this.ctx.storage.sql
      .exec<RoomRow>(
        "SELECT room_code, state_json, seat1_token, seat2_token, seat1_name, seat2_name, rematch_p1, rematch_p2, first_player, clock_json, updated_at FROM room_meta WHERE id = 1",
      )
      .toArray();
    if (rows.length === 0) return null;
    const row = rows[0];
    let clock: ClockState | null = null;
    if (row.clock_json) {
      try {
        clock = JSON.parse(row.clock_json) as ClockState;
      } catch {
        clock = null;
      }
    }
    return {
      roomCode: row.room_code,
      state: JSON.parse(row.state_json) as GameState,
      seat1Token: row.seat1_token,
      seat2Token: row.seat2_token,
      seat1Name: row.seat1_name,
      seat2Name: row.seat2_name,
      rematchP1: row.rematch_p1 === 1,
      rematchP2: row.rematch_p2 === 1,
      firstPlayer: row.first_player === 2 ? 2 : 1,
      clock,
      updatedAt: row.updated_at,
    };
  }

  private saveRoom(record: RoomRecord): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO room_meta (
        id, room_code, state_json, seat1_token, seat2_token,
        seat1_name, seat2_name, rematch_p1, rematch_p2, first_player, clock_json, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        room_code = excluded.room_code,
        state_json = excluded.state_json,
        seat1_token = excluded.seat1_token,
        seat2_token = excluded.seat2_token,
        seat1_name = excluded.seat1_name,
        seat2_name = excluded.seat2_name,
        rematch_p1 = excluded.rematch_p1,
        rematch_p2 = excluded.rematch_p2,
        first_player = excluded.first_player,
        clock_json = excluded.clock_json,
        updated_at = excluded.updated_at`,
      record.roomCode,
      JSON.stringify(record.state),
      record.seat1Token,
      record.seat2Token,
      record.seat1Name,
      record.seat2Name,
      record.rematchP1 ? 1 : 0,
      record.rematchP2 ? 1 : 0,
      record.firstPlayer as Player,
      record.clock ? JSON.stringify(record.clock) : null,
      record.updatedAt,
    );
  }

  private async scheduleNextAlarm(
    record: RoomRecord,
    nowMs = Date.now(),
  ): Promise<void> {
    const ttlTarget = nowMs + ROOM_TTL_MS;
    if (
      record.clock &&
      record.clock.activePlayer !== null &&
      record.state.winner === null
    ) {
      const rem = getEffectiveClockMs(record.clock, nowMs)[
        record.clock.activePlayer
      ];
      await this.ctx.storage.setAlarm(
        Math.min(ttlTarget, nowMs + Math.max(250, rem + 250)),
      );
      return;
    }
    await this.ctx.storage.setAlarm(ttlTarget);
  }

  private getConnectedSeats(): Set<Seat> {
    const seats = new Set<Seat>();
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as SocketAttachment | null;
      if (attachment) {
        seats.add(attachment.seat);
      }
    }
    return seats;
  }

  private send(ws: WebSocket, payload: ServerMessage): void {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket may be closing; ignore send failures.
    }
  }

  private broadcastState(record: RoomRecord, exclude?: WebSocket): void {
    const msg: ServerMessage = {
      type: "state",
      state: record.state,
      players: buildPlayersPresence(record, this.getConnectedSeats()),
      rematch: buildRematchVotes(record),
      clock: record.clock,
      serverNow: Date.now(),
    };
    const encoded = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (exclude && ws === exclude) continue;
      try {
        ws.send(encoded);
      } catch {
        // Ignore stale closing sockets.
      }
    }
  }

  async initRoom(
    roomCode: string,
    hostName?: string,
    clockPreset: ClockPresetId = "off",
  ): Promise<CreateRoomResponse> {
    const existing = this.loadRoom();
    if (existing) {
      return {
        roomCode: existing.roomCode,
        token: existing.seat1Token,
        seat: 1,
      };
    }

    const token = crypto.randomUUID();
    const record = createRoomRecord(
      roomCode,
      token,
      Date.now(),
      hostName,
      clockPreset,
    );
    this.saveRoom(record);
    await this.scheduleNextAlarm(record);

    console.log(
      JSON.stringify({
        event: "room_created",
        roomCode,
        clockPreset,
      }),
    );

    return {
      roomCode,
      token,
      seat: 1,
    };
  }

  async getSummary(roomCode: string): Promise<RoomSummaryResponse> {
    let record = this.loadRoom();
    if (!record) {
      return { roomCode, exists: false };
    }
    const check = applyRoomTimeoutCheck(record, Date.now());
    if (check.changed) {
      record = check.record;
      this.saveRoom(record);
      this.broadcastState(record);
      await this.scheduleNextAlarm(record);
    }
    const connected = this.getConnectedSeats();
    return {
      roomCode: record.roomCode,
      exists: true,
      players: buildPlayersPresence(record, connected),
      winner: record.state.winner,
      turnNumber: record.state.turnNumber,
      connectedCount: this.ctx.getWebSockets().length,
      clock: record.clock,
    };
  }

  async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    let record = this.loadRoom();
    if (!record) {
      return Response.json({ error: "Room not found" }, { status: 404 });
    }

    const nowMs = Date.now();
    const preCheck = applyRoomTimeoutCheck(record, nowMs);
    if (preCheck.changed) {
      record = preCheck.record;
      this.saveRoom(record);
    }

    const url = new URL(request.url);
    const providedToken = url.searchParams.get("token");
    const providedName = url.searchParams.get("name");

    const joinRes = resolveSeatJoin(
      record,
      providedToken,
      providedName,
      () => crypto.randomUUID(),
      nowMs,
    );

    if (joinRes.changed) {
      this.saveRoom(joinRes.record);
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const attachment: SocketAttachment = {
      seat: joinRes.seat,
      token: joinRes.token,
      name:
        joinRes.seat === 1
          ? joinRes.record.seat1Name
          : joinRes.seat === 2
            ? joinRes.record.seat2Name
            : "Spectator",
    };

    this.ctx.acceptWebSocket(server, [`seat-${joinRes.seat}`]);
    server.serializeAttachment(attachment);

    await this.scheduleNextAlarm(joinRes.record, nowMs);

    const welcome: ServerMessage = {
      type: "welcome",
      roomCode: joinRes.record.roomCode,
      seat: joinRes.seat,
      token: joinRes.token,
      state: joinRes.record.state,
      players: buildPlayersPresence(joinRes.record, this.getConnectedSeats()),
      rematch: buildRematchVotes(joinRes.record),
      clock: joinRes.record.clock,
      serverNow: Date.now(),
    };
    this.send(server, welcome);
    this.broadcastState(joinRes.record, server);

    console.log(
      JSON.stringify({
        event: "ws_connected",
        roomCode: joinRes.record.roomCode,
        seat: joinRes.seat,
      }),
    );

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;

    let record = this.loadRoom();
    if (!record) {
      this.send(ws, { type: "error", message: "Room no longer exists." });
      return;
    }

    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment) {
      this.send(ws, { type: "error", message: "Session not initialized." });
      return;
    }

    let parsed: ClientMessage;
    try {
      parsed = JSON.parse(message) as ClientMessage;
    } catch {
      this.send(ws, { type: "error", message: "Invalid message format." });
      return;
    }

    const nowMs = Date.now();
    if (
      parsed.type === "claim_timeout" ||
      parsed.type === "action" ||
      parsed.type === "resign"
    ) {
      const check = applyRoomTimeoutCheck(record, nowMs);
      if (check.changed) {
        record = check.record;
        this.saveRoom(record);
        this.broadcastState(record);
        await this.scheduleNextAlarm(record, nowMs);
        return;
      }
      if (parsed.type === "claim_timeout") {
        return;
      }
    }

    if (parsed.type === "action") {
      const res = applyRoomAction(record, attachment.seat, parsed.action, nowMs);
      if (!res.ok) {
        this.send(ws, { type: "error", message: res.error });
        return;
      }
      this.saveRoom(res.record);
      await this.scheduleNextAlarm(res.record, nowMs);
      this.broadcastState(res.record);
      return;
    }

    if (parsed.type === "resign") {
      const res = applyRoomResign(record, attachment.seat, nowMs);
      if (!res.ok) {
        this.send(ws, { type: "error", message: res.error });
        return;
      }
      this.saveRoom(res.record);
      await this.scheduleNextAlarm(res.record, nowMs);
      this.broadcastState(res.record);
      return;
    }

    if (parsed.type === "rematch") {
      const res = applyRoomRematch(record, attachment.seat, nowMs);
      if (!res.ok) {
        this.send(ws, { type: "error", message: res.error });
        return;
      }
      this.saveRoom(res.record);
      await this.scheduleNextAlarm(res.record, nowMs);
      this.broadcastState(res.record);
      return;
    }

    if (parsed.type === "rename") {
      const updated = renameRoomSeat(record, attachment.seat, parsed.name, nowMs);
      this.saveRoom(updated);
      this.broadcastState(updated);
      return;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const record = this.loadRoom();
    if (!record) return;
    this.broadcastState(record, ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const record = this.loadRoom();
    if (!record) return;
    this.broadcastState(record, ws);
  }

  async alarm(): Promise<void> {
    const record = this.loadRoom();
    if (!record) return;

    const now = Date.now();
    const check = applyRoomTimeoutCheck(record, now);
    if (check.changed) {
      this.saveRoom(check.record);
      this.broadcastState(check.record);
      await this.scheduleNextAlarm(check.record, now);
      return;
    }

    const idleMs = now - record.updatedAt;
    if (this.ctx.getWebSockets().length === 0 && idleMs >= ROOM_TTL_MS) {
      this.ctx.storage.sql.exec("DELETE FROM room_meta WHERE id = 1");
      console.log(
        JSON.stringify({
          event: "room_expired",
          roomCode: record.roomCode,
        }),
      );
      return;
    }

    await this.scheduleNextAlarm(record, now);
  }
}
