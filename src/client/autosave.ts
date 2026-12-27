import { BOARD_SIZE } from "../engine/board";
import {
  applyAction,
  canonicalPositionKey,
  createInitialState,
  MAX_DICE,
} from "../engine/rules";
import type {
  Coord,
  Die,
  Difficulty,
  Dir,
  GameAction,
  GameState,
  PendingAbsorption,
  Player,
  WinReason,
} from "../engine/types";

export const COOKIE_NAME_SECURE = "__Host-pipshift_save";
export const COOKIE_NAME_PLAIN = "pipshift_save";
export const SEAT_COOKIE_SECURE = "__Host-pipshift_seat";
export const SEAT_COOKIE_PLAIN = "pipshift_seat";
export const SAVE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const SEAT_MAX_AGE_SECONDS = 24 * 60 * 60;
export const MAX_COOKIE_VALUE_LEN = 3500;

export interface UndoEntry {
  state: GameState;
  actionCount: number;
  clockRemaining?: { 1: number; 2: number };
}

export type LocalMode = "ai" | "local";

export type AutoSaveInput =
  | {
      mode: LocalMode;
      difficulty: Difficulty;
      flipped: boolean;
      state: GameState;
      actionLog: readonly GameAction[];
      forceSnapshot?: boolean;
    }
  | {
      mode: "online";
      roomCode: string;
      difficulty: Difficulty;
      flipped: boolean;
    };

export type RestoredAutoSave =
  | {
      kind: "local";
      mode: LocalMode;
      difficulty: Difficulty;
      flipped: boolean;
      state: GameState;
      undoStack: UndoEntry[];
      actionLog: GameAction[];
      fromSnapshot: boolean;
    }
  | {
      kind: "online";
      roomCode: string;
      difficulty: Difficulty;
      flipped: boolean;
    };

const MODE_TO_CODE: Record<LocalMode, string> = {
  ai: "ai",
  local: "lo",
};

const CODE_TO_MODE: Record<string, LocalMode> = {
  ai: "ai",
  lo: "local",
};

const DIFF_TO_CODE: Record<Difficulty, string> = {
  easy: "e",
  medium: "m",
  hard: "h",
};

const CODE_TO_DIFF: Record<string, Difficulty> = {
  e: "easy",
  m: "medium",
  h: "hard",
};

const REASON_TO_CODE: Record<WinReason, string> = {
  attrition: "a",
  stalemate: "s",
  repetition: "r",
  resign: "g",
  timeout: "t",
};

const CODE_TO_REASON: Record<string, WinReason> = {
  a: "attrition",
  s: "stalemate",
  r: "repetition",
  g: "resign",
  t: "timeout",
};

const P2_DIGITS = "abcdef";
const ROOM_CODE_RE = /^[A-Z0-9]{4,10}$/;
const SAFE_COOKIE_VALUE_RE = /^[A-Za-z0-9._-]+$/;

function isValidCoordDigit(ch: string): number | null {
  if (ch.length !== 1) return null;
  const code = ch.charCodeAt(0) - 48;
  if (code < 0 || code >= BOARD_SIZE) return null;
  return code;
}

function isValidDirDigit(ch: string): Dir | null {
  if (ch.length !== 1) return null;
  const code = ch.charCodeAt(0) - 48;
  if (code < 0 || code > 5) return null;
  return code as Dir;
}

function isValidAmountDigit(ch: string): number | null {
  if (ch.length !== 1) return null;
  const code = ch.charCodeAt(0) - 48;
  if (code < 1 || code > 5) return null;
  return code;
}

function isValidCoord(c: Coord): boolean {
  return (
    Number.isInteger(c.r) &&
    Number.isInteger(c.c) &&
    c.r >= 0 &&
    c.r < BOARD_SIZE &&
    c.c >= 0 &&
    c.c < BOARD_SIZE
  );
}

export function encodeActionLog(actions: readonly GameAction[]): string {
  let out = "";
  for (const action of actions) {
    if (action.type === "move") {
      if (!isValidCoord(action.from) || action.dir < 0 || action.dir > 5) {
        throw new Error("Invalid move action for cookie serialization.");
      }
      out += `m${action.from.r}${action.from.c}${action.dir}`;
    } else if (action.type === "exchange") {
      if (
        !isValidCoord(action.from) ||
        !isValidCoord(action.to) ||
        !Number.isInteger(action.amount) ||
        action.amount < 1 ||
        action.amount > 5
      ) {
        throw new Error("Invalid exchange action for cookie serialization.");
      }
      out += `e${action.from.r}${action.from.c}${action.to.r}${action.to.c}${action.amount}`;
    } else if (action.type === "absorb") {
      if (!isValidCoord(action.coord)) {
        throw new Error("Invalid absorb action for cookie serialization.");
      }
      out += `a${action.coord.r}${action.coord.c}`;
    } else {
      throw new Error("Unknown action type.");
    }
  }
  return out;
}

export function decodeActionLog(encoded: string): GameAction[] | null {
  const actions: GameAction[] = [];
  let i = 0;

  while (i < encoded.length) {
    const tag = encoded[i];
    if (tag === "m") {
      if (i + 4 > encoded.length) return null;
      const r = isValidCoordDigit(encoded[i + 1]);
      const c = isValidCoordDigit(encoded[i + 2]);
      const dir = isValidDirDigit(encoded[i + 3]);
      if (r === null || c === null || dir === null) return null;
      actions.push({ type: "move", from: { r, c }, dir });
      i += 4;
    } else if (tag === "e") {
      if (i + 6 > encoded.length) return null;
      const r1 = isValidCoordDigit(encoded[i + 1]);
      const c1 = isValidCoordDigit(encoded[i + 2]);
      const r2 = isValidCoordDigit(encoded[i + 3]);
      const c2 = isValidCoordDigit(encoded[i + 4]);
      const amount = isValidAmountDigit(encoded[i + 5]);
      if (
        r1 === null ||
        c1 === null ||
        r2 === null ||
        c2 === null ||
        amount === null
      ) {
        return null;
      }
      actions.push({
        type: "exchange",
        from: { r: r1, c: c1 },
        to: { r: r2, c: c2 },
        amount,
      });
      i += 6;
    } else if (tag === "a") {
      if (i + 3 > encoded.length) return null;
      const r = isValidCoordDigit(encoded[i + 1]);
      const c = isValidCoordDigit(encoded[i + 2]);
      if (r === null || c === null) return null;
      actions.push({ type: "absorb", coord: { r, c } });
      i += 3;
    } else {
      return null;
    }
  }

  return actions;
}

function encodeBoard(board: (Die | null)[][]): string {
  let out = "";
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = board[r]?.[c];
      if (!cell) {
        out += "_";
      } else if (cell.owner === 1) {
        out += String(cell.value);
      } else {
        out += P2_DIGITS[cell.value - 1];
      }
    }
  }
  return out;
}

function decodeBoard(encoded: string): (Die | null)[][] | null {
  if (encoded.length !== BOARD_SIZE * BOARD_SIZE) return null;

  const board: (Die | null)[][] = [];
  let p1Count = 0;
  let p2Count = 0;

  for (let r = 0; r < BOARD_SIZE; r++) {
    const row: (Die | null)[] = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      const ch = encoded[r * BOARD_SIZE + c];
      if (ch === "_") {
        row.push(null);
      } else if (ch >= "1" && ch <= "6") {
        p1Count++;
        if (p1Count > MAX_DICE) return null;
        row.push({ owner: 1, value: Number(ch) });
      } else {
        const idx = P2_DIGITS.indexOf(ch);
        if (idx === -1) return null;
        p2Count++;
        if (p2Count > MAX_DICE) return null;
        row.push({ owner: 2, value: idx + 1 });
      }
    }
    board.push(row);
  }

  return board;
}

function encodePendingAbsorption(pending: PendingAbsorption): string {
  if (!pending) return "-";
  const coords = pending.eligibleCoords.map((c) => `${c.r}${c.c}`).join("");
  return `${pending.player}-${pending.remaining}-${pending.eligibleMinValue}-${coords}`;
}

function decodePendingAbsorption(
  encoded: string,
  board: (Die | null)[][],
): PendingAbsorption | undefined {
  if (encoded === "-") return null;

  const parts = encoded.split("-");
  if (parts.length !== 4) return undefined;

  const [playerStr, remStr, minStr, coordsStr] = parts;
  if (playerStr !== "1" && playerStr !== "2") return undefined;
  const player: Player = playerStr === "1" ? 1 : 2;

  if (!/^[1-9]\d*$/.test(remStr)) return undefined;
  const remaining = Number(remStr);
  if (!Number.isSafeInteger(remaining) || remaining < 1 || remaining > 25) {
    return undefined;
  }

  if (!/^[1-5]$/.test(minStr)) return undefined;
  const eligibleMinValue = Number(minStr);

  if (coordsStr.length < 2 || coordsStr.length % 2 !== 0) return undefined;
  const eligibleCoords: Coord[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < coordsStr.length; i += 2) {
    const r = isValidCoordDigit(coordsStr[i]);
    const c = isValidCoordDigit(coordsStr[i + 1]);
    if (r === null || c === null) return undefined;
    const key = `${r},${c}`;
    if (seen.has(key)) return undefined;
    seen.add(key);

    const die = board[r][c];
    if (!die || die.owner !== player || die.value !== eligibleMinValue) {
      return undefined;
    }
    eligibleCoords.push({ r, c });
  }

  return { player, remaining, eligibleMinValue, eligibleCoords };
}

function serializeSnapshot(
  mode: LocalMode,
  difficulty: Difficulty,
  flipped: boolean,
  state: GameState,
): string {
  const modeCode = MODE_TO_CODE[mode];
  const diffCode = DIFF_TO_CODE[difficulty];
  const flipCode = flipped ? "1" : "0";
  const winCode =
    state.winner === null
      ? "0"
      : state.winner === "draw"
        ? "d"
        : String(state.winner);
  const reasonCode =
    state.winReason === null ? "_" : REASON_TO_CODE[state.winReason];
  const absCode = encodePendingAbsorption(state.pendingAbsorption);
  const board81 = encodeBoard(state.board);

  return `v1.S.${modeCode}.${diffCode}.${flipCode}.${state.turnNumber}.${state.currentPlayer}.${winCode}.${reasonCode}.${absCode}.${board81}`;
}

export function serializeAutoSave(input: AutoSaveInput): string {
  const diffCode = DIFF_TO_CODE[input.difficulty];
  const flipCode = input.flipped ? "1" : "0";

  if (input.mode === "online") {
    const roomCode = input.roomCode.toUpperCase();
    if (!ROOM_CODE_RE.test(roomCode)) {
      throw new Error("Invalid room code for cookie serialization.");
    }
    return `v1.O.${roomCode}.${diffCode}.${flipCode}`;
  }

  if (!input.forceSnapshot) {
    const encodedActions = encodeActionLog(input.actionLog);
    const candidate = `v1.L.${MODE_TO_CODE[input.mode]}.${diffCode}.${flipCode}.${encodedActions}`;
    if (candidate.length <= MAX_COOKIE_VALUE_LEN) {
      return candidate;
    }
  }

  return serializeSnapshot(
    input.mode,
    input.difficulty,
    input.flipped,
    input.state,
  );
}

export function deserializeAutoSave(raw: string): RestoredAutoSave | null {
  if (!raw || raw.length > 4096 || !SAFE_COOKIE_VALUE_RE.test(raw)) {
    return null;
  }

  const parts = raw.split(".");
  if (parts[0] !== "v1") return null;

  const kind = parts[1];

  if (kind === "O") {
    if (parts.length !== 5) return null;
    const [, , roomCode, diffCode, flipCode] = parts;
    const difficulty = CODE_TO_DIFF[diffCode];
    if (
      !ROOM_CODE_RE.test(roomCode) ||
      !difficulty ||
      (flipCode !== "0" && flipCode !== "1")
    ) {
      return null;
    }
    return {
      kind: "online",
      roomCode,
      difficulty,
      flipped: flipCode === "1",
    };
  }

  if (kind === "L") {
    if (parts.length !== 6) return null;
    const [, , modeCode, diffCode, flipCode, encodedActions] = parts;
    const mode = CODE_TO_MODE[modeCode];
    const difficulty = CODE_TO_DIFF[diffCode];
    if (!mode || !difficulty || (flipCode !== "0" && flipCode !== "1")) {
      return null;
    }

    const actions = decodeActionLog(encodedActions);
    if (!actions) return null;

    try {
      let cur = createInitialState(1);
      const undoStack: UndoEntry[] = [];

      for (let i = 0; i < actions.length; i++) {
        const actor: Player = cur.pendingAbsorption
          ? cur.pendingAbsorption.player
          : cur.currentPlayer;
        if (mode === "local" || (mode === "ai" && actor === 1)) {
          undoStack.push({ state: cur, actionCount: i });
        }
        cur = applyAction(cur, actions[i]);
      }

      return {
        kind: "local",
        mode,
        difficulty,
        flipped: flipCode === "1",
        state: cur,
        undoStack,
        actionLog: actions,
        fromSnapshot: false,
      };
    } catch {
      return null;
    }
  }

  if (kind === "S") {
    if (parts.length !== 11) return null;
    const [
      ,
      ,
      modeCode,
      diffCode,
      flipCode,
      turnStr,
      curStr,
      winCode,
      reasonCode,
      absCode,
      board81,
    ] = parts;

    const mode = CODE_TO_MODE[modeCode];
    const difficulty = CODE_TO_DIFF[diffCode];
    if (!mode || !difficulty || (flipCode !== "0" && flipCode !== "1")) {
      return null;
    }

    if (!/^[1-9]\d*$/.test(turnStr)) return null;
    const turnNumber = Number(turnStr);
    if (!Number.isSafeInteger(turnNumber) || turnNumber < 1) return null;

    if (curStr !== "1" && curStr !== "2") return null;
    const currentPlayer: Player = curStr === "1" ? 1 : 2;

    let winner: Player | "draw" | null;
    if (winCode === "0") {
      winner = null;
    } else if (winCode === "1") {
      winner = 1;
    } else if (winCode === "2") {
      winner = 2;
    } else if (winCode === "d") {
      winner = "draw";
    } else {
      return null;
    }

    let winReason: WinReason | null;
    if (reasonCode === "_") {
      winReason = null;
    } else {
      const mapped = CODE_TO_REASON[reasonCode];
      if (!mapped) return null;
      winReason = mapped;
    }
    if (winner === null && winReason !== null) return null;

    const board = decodeBoard(board81);
    if (!board) return null;

    const pendingAbsorption = decodePendingAbsorption(absCode, board);
    if (pendingAbsorption === undefined) return null;
    if (winner !== null && pendingAbsorption !== null) return null;

    const posKey = canonicalPositionKey(
      board,
      currentPlayer,
      pendingAbsorption,
    );

    return {
      kind: "local",
      mode,
      difficulty,
      flipped: flipCode === "1",
      state: {
        board,
        currentPlayer,
        pendingAbsorption,
        winner,
        winReason,
        turnNumber,
        positionCounts: { [posKey]: 1 },
        history: [],
        lastMovePreview: null,
        lastHighlightCoords: [],
        lastAbsorbed: [],
      },
      undoStack: [],
      actionLog: [],
      fromSnapshot: true,
    };
  }

  return null;
}

function isHttpsContext(): boolean {
  try {
    return typeof location !== "undefined" && location.protocol === "https:";
  } catch {
    return false;
  }
}

function readCookieValue(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const cookieStr = document.cookie;
    if (!cookieStr) return null;
    const prefix = `${name}=`;
    for (const part of cookieStr.split(";")) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return trimmed.slice(prefix.length);
      }
    }
    return null;
  } catch {
    return null;
  }
}

function writeCookie(
  secureName: string,
  plainName: string,
  value: string,
  maxAgeSeconds: number,
): void {
  if (typeof document === "undefined") return;
  if (!SAFE_COOKIE_VALUE_RE.test(value)) return;
  try {
    if (isHttpsContext()) {
      document.cookie = `${secureName}=${value}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax; Secure`;
    } else {
      document.cookie = `${plainName}=${value}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
    }
  } catch {
    // Ignore cookie write errors in restricted browsing contexts.
  }
}

function expireCookiePair(secureName: string, plainName: string): void {
  if (typeof document === "undefined") return;
  try {
    if (isHttpsContext()) {
      document.cookie = `${secureName}=; Path=/; Max-Age=0; SameSite=Lax; Secure`;
    }
    document.cookie = `${plainName}=; Path=/; Max-Age=0; SameSite=Lax`;
  } catch {
    // Ignore cookie delete errors.
  }
}

export function saveAutoSaveCookie(input: AutoSaveInput): void {
  try {
    const encoded = serializeAutoSave(input);
    writeCookie(
      COOKIE_NAME_SECURE,
      COOKIE_NAME_PLAIN,
      encoded,
      SAVE_MAX_AGE_SECONDS,
    );
  } catch {
    // Ignore serialization or cookie errors.
  }
}

export function loadAutoSaveCookie(): RestoredAutoSave | null {
  if (typeof document === "undefined") return null;
  const raw =
    (isHttpsContext() ? readCookieValue(COOKIE_NAME_SECURE) : null) ??
    readCookieValue(COOKIE_NAME_PLAIN);
  if (!raw) return null;

  const restored = deserializeAutoSave(raw);
  if (!restored) {
    clearAutoSaveCookie();
    return null;
  }
  return restored;
}

export function clearAutoSaveCookie(): void {
  expireCookiePair(COOKIE_NAME_SECURE, COOKIE_NAME_PLAIN);
}

export function saveSeatTokenCookie(roomCode: string, token: string): void {
  const cleanCode = roomCode.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(cleanCode) || !SAFE_COOKIE_VALUE_RE.test(token)) {
    return;
  }
  writeCookie(
    SEAT_COOKIE_SECURE,
    SEAT_COOKIE_PLAIN,
    `${cleanCode}.${token}`,
    SEAT_MAX_AGE_SECONDS,
  );
}

export function loadSeatTokenCookie(roomCode: string): string | null {
  const cleanCode = roomCode.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(cleanCode)) return null;
  const raw =
    (isHttpsContext() ? readCookieValue(SEAT_COOKIE_SECURE) : null) ??
    readCookieValue(SEAT_COOKIE_PLAIN);
  if (!raw) return null;

  const dotIdx = raw.indexOf(".");
  if (dotIdx <= 0 || dotIdx >= raw.length - 1) return null;
  const storedCode = raw.slice(0, dotIdx);
  const token = raw.slice(dotIdx + 1);
  if (storedCode !== cleanCode || !SAFE_COOKIE_VALUE_RE.test(token)) {
    return null;
  }
  return token;
}

export function clearSeatTokenCookie(): void {
  expireCookiePair(SEAT_COOKIE_SECURE, SEAT_COOKIE_PLAIN);
}
