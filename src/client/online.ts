import type { ClockPresetId } from "../engine/clock";
import type {
  ClientMessage,
  CreateRoomResponse,
  RoomSummaryResponse,
  ServerMessage,
} from "../engine/protocol";
import type { GameAction } from "../engine/types";
import {
  clearSeatTokenCookie,
  loadSeatTokenCookie,
  saveSeatTokenCookie,
} from "./autosave";

const TOKEN_PREFIX = "pipshift_room_token_";
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 8000] as const;

export function getSavedRoomToken(roomCode: string): string | null {
  const cleanCode = roomCode.toUpperCase();
  try {
    const stored = localStorage.getItem(TOKEN_PREFIX + cleanCode);
    if (stored) return stored;
  } catch {
    // Fall back to seat cookie when localStorage is unavailable.
  }
  return loadSeatTokenCookie(cleanCode);
}

export function saveRoomToken(roomCode: string, token: string): void {
  const cleanCode = roomCode.toUpperCase();
  try {
    localStorage.setItem(TOKEN_PREFIX + cleanCode, token);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
  saveSeatTokenCookie(cleanCode, token);
}

export function clearSavedRoomToken(roomCode?: string): void {
  if (roomCode) {
    try {
      localStorage.removeItem(TOKEN_PREFIX + roomCode.toUpperCase());
    } catch {
      // Ignore storage errors.
    }
  }
  clearSeatTokenCookie();
}

export async function checkOnlineRoomExists(
  roomCode: string,
): Promise<"exists" | "missing" | "error"> {
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode.toUpperCase())}`);
    if (res.status === 404) return "missing";
    if (!res.ok) return "error";
    const data = (await res.json()) as RoomSummaryResponse;
    return data.exists ? "exists" : "missing";
  } catch {
    return "error";
  }
}

export async function createOnlineRoom(
  name?: string,
  clock: ClockPresetId = "off",
): Promise<CreateRoomResponse> {
  const res = await fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name ?? "", clock }),
  });
  if (!res.ok) {
    throw new Error("Could not create room. Please try again.");
  }
  const data = (await res.json()) as CreateRoomResponse;
  saveRoomToken(data.roomCode, data.token);
  return data;
}

export class OnlineRoomClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private manualClose = false;
  private hasConnectedOnce = false;
  private lastName?: string;
  private roomCode: string;
  private onMessage: (msg: ServerMessage) => void;
  private onStatus: (status: "connecting" | "open" | "closed") => void;

  constructor(
    roomCode: string,
    onMessage: (msg: ServerMessage) => void,
    onStatus: (status: "connecting" | "open" | "closed") => void,
  ) {
    this.roomCode = roomCode.toUpperCase();
    this.onMessage = onMessage;
    this.onStatus = onStatus;
  }

  connect(token?: string | null, name?: string): void {
    this.manualClose = false;
    this.lastName = name;
    this.reconnectAttempt = 0;
    this.clearReconnect();
    this.openSocket(token, name);
  }

  private openSocket(token?: string | null, name?: string): void {
    this.stopPing();
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.close();
    }
    this.onStatus("connecting");

    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams();
    if (token) params.set("token", token);
    if (name?.trim()) params.set("name", name.trim());
    const qs = params.toString();
    const url = `${protocol}//${location.host}/api/rooms/${this.roomCode}/ws${qs ? `?${qs}` : ""}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      this.hasConnectedOnce = true;
      this.reconnectAttempt = 0;
      this.clearReconnect();
      this.onStatus("open");
      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send("ping");
        }
      }, 25_000);
    });

    ws.addEventListener("message", (event) => {
      if (this.ws !== ws) return;
      if (typeof event.data !== "string" || event.data === "pong") return;
      try {
        const msg = JSON.parse(event.data) as ServerMessage;
        if (msg.type === "welcome" && msg.token) {
          saveRoomToken(msg.roomCode, msg.token);
        }
        this.onMessage(msg);
      } catch {
        // Ignore malformed payloads.
      }
    });

    ws.addEventListener("close", () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.stopPing();
      if (!this.manualClose && this.hasConnectedOnce && this.scheduleReconnect()) {
        this.onStatus("connecting");
        return;
      }
      this.onStatus("closed");
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws) return;
      // Wait for close event to trigger reconnection or final closed status.
    });
  }

  private scheduleReconnect(): boolean {
    if (this.reconnectAttempt >= RECONNECT_DELAYS_MS.length) {
      return false;
    }
    const delay = RECONNECT_DELAYS_MS[this.reconnectAttempt];
    this.reconnectAttempt++;
    this.clearReconnect();
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualClose) return;
      const latestToken = getSavedRoomToken(this.roomCode);
      this.openSocket(latestToken, this.lastName);
    }, delay);
    return true;
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  sendAction(action: GameAction): void {
    this.send({ type: "action", action });
  }

  sendResign(): void {
    this.send({ type: "resign" });
  }

  sendRematch(): void {
    this.send({ type: "rematch" });
  }

  sendRename(name: string): void {
    this.send({ type: "rename", name });
  }

  sendClaimTimeout(): void {
    this.send({ type: "claim_timeout" });
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearReconnect();
    this.stopPing();
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.close();
    }
  }
}
