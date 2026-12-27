import type { GameAction, GameState, Player } from "./types";

export type Seat = Player | 0; // 0 = spectator

export interface PlayerPresence {
  name: string;
  connected: boolean;
  joined?: boolean;
}

export interface RoomPlayers {
  1: PlayerPresence;
  2: PlayerPresence;
}

export interface RematchVotes {
  1: boolean;
  2: boolean;
}

export interface CreateRoomResponse {
  roomCode: string;
  token: string;
  seat: 1;
}

export interface RoomSummaryResponse {
  roomCode: string;
  exists: boolean;
  players?: RoomPlayers;
  winner?: GameState["winner"];
  turnNumber?: number;
  connectedCount?: number;
}

export type ClientMessage =
  | { type: "join"; token?: string; name?: string }
  | { type: "action"; action: GameAction }
  | { type: "resign" }
  | { type: "rematch" }
  | { type: "rename"; name: string };

export type ServerMessage =
  | {
      type: "welcome";
      roomCode: string;
      seat: Seat;
      token: string | null;
      state: GameState;
      players: RoomPlayers;
      rematch: RematchVotes;
    }
  | {
      type: "state";
      state: GameState;
      players: RoomPlayers;
      rematch: RematchVotes;
    }
  | {
      type: "error";
      message: string;
    };
