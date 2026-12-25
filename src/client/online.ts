import type {
  ClientMessage,
  CreateRoomResponse,
  ServerMessage,
} from "../engine/protocol";
import type { GameAction } from "../engine/types";

const TOKEN_PREFIX = "pipshift_room_token_";

export function getSavedRoomToken(roomCode: string): string | null {
  try {
    return localStorage.getItem(TOKEN_PREFIX + roomCode.toUpperCase());
  } catch {
    return null;
  }
}

export function saveRoomToken(roomCode: string, token: string): void {
  try {
    localStorage.setItem(TOKEN_PREFIX + roomCode.toUpperCase(), token);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export async function createOnlineRoom(name?: string): Promise<CreateRoomResponse> {
  const res = await fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name ?? "" }),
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
    this.disconnect();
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
      this.stopPing();
      this.onStatus("closed");
    });

    ws.addEventListener("error", () => {
      if (this.ws !== ws) return;
      this.onStatus("closed");
    });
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
    this.stopPing();
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      prev.close();
    }
  }
}
