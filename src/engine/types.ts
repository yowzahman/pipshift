export type Player = 1 | 2;

/**
 * Hex directions for pointy-top rows A..I (r = 0..8, A at bottom, I at top).
 * 0 = E, 1 = SE, 2 = SW, 3 = W, 4 = NW, 5 = NE.
 */
export type Dir = 0 | 1 | 2 | 3 | 4 | 5;

export interface Coord {
  r: number;
  c: number;
}

export interface Die {
  owner: Player;
  value: number;
}

export type PendingAbsorption = {
  player: Player;
  remaining: number;
  eligibleMinValue: number;
  eligibleCoords: Coord[];
} | null;

export interface MoveAction {
  type: "move";
  from: Coord;
  dir: Dir;
}

export interface ExchangeAction {
  type: "exchange";
  from: Coord;
  to: Coord;
  amount: number;
}

export interface AbsorbAction {
  type: "absorb";
  coord: Coord;
}

export type GameAction = MoveAction | ExchangeAction | AbsorbAction;

export interface PathStep {
  coord: Coord;
  dir: Dir;
  wrapped: boolean;
  ricocheted: boolean;
}

export interface BumpEffect {
  from: Coord;
  to: Coord;
  die: Die;
  wrapped: boolean;
  ricocheted: boolean;
  captured?: Die;
}

export interface ChamberSplitInfo {
  leftCoord: Coord;
  leftDir: Dir;
  leftValue: number;
  rightCoord?: Coord;
  rightDir?: Dir;
  rightValue?: number;
  didSplit: boolean;
}

export interface MovePreview {
  from: Coord;
  dir: Dir;
  to: Coord;
  path: PathStep[];
  kind: "quiet" | "capture" | "bump" | "chamber";
  bumps: BumpEffect[];
  captures: { coord: Coord; die: Die }[];
  chamberSplit?: ChamberSplitInfo;
}

export interface HistoryEntry {
  turnNumber: number;
  player: Player;
  notation: string;
  summary: string;
  action: GameAction;
  notes: string[];
}

export type WinReason = "attrition" | "stalemate" | "repetition" | "resign" | "timeout";

export interface LastAbsorptionHighlight {
  coord: Coord;
  owner: Player;
  fromValue: number;
  toValue: number;
}

export interface GameState {
  board: (Die | null)[][];
  currentPlayer: Player;
  pendingAbsorption: PendingAbsorption;
  winner: Player | "draw" | null;
  winReason: WinReason | null;
  turnNumber: number;
  positionCounts: Record<string, number>;
  history: HistoryEntry[];
  lastMovePreview: MovePreview | null;
  lastHighlightCoords: Coord[];
  lastAbsorbed?: LastAbsorptionHighlight[];
}

export type Difficulty = "easy" | "medium" | "hard";
