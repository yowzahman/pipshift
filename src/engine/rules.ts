import {
  ALL_DIRS,
  BOARD_SIZE,
  CHAMBER,
  areAdjacent,
  coordKey,
  coordToLabel,
  getChamberExitDirs,
  getNeighbors,
  isChamber,
  isInsideRows,
  isValidInitialDir,
  sameCoord,
  stepHex,
} from "./board";
import { PLAYER_NAMES } from "./brand";
import type {
  AbsorbAction,
  BumpEffect,
  ChamberSplitInfo,
  Coord,
  Die,
  Dir,
  ExchangeAction,
  GameAction,
  GameState,
  LastAbsorptionHighlight,
  MovePreview,
  PathStep,
  PendingAbsorption,
  Player,
} from "./types";

export const TARGET_SUM = 25;
export const MAX_DICE = 10;
export const MIN_SURVIVING_DICE = 5;
export const INITIAL_ROW_VALUES = [1, 2, 3, 4, 5, 4, 3, 2, 1] as const;

export function opponentOf(player: Player): Player {
  return player === 1 ? 2 : 1;
}

export function cloneBoard(board: (Die | null)[][]): (Die | null)[][] {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

export interface PlayerStats {
  onBoardCount: number;
  reserveCount: number;
  totalPips: number;
  dice: { coord: Coord; value: number }[];
}

export function getPlayerStats(
  board: (Die | null)[][],
  player: Player,
): PlayerStats {
  const dice: { coord: Coord; value: number }[] = [];
  let totalPips = 0;

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = board[r][c];
      if (cell && cell.owner === player) {
        dice.push({ coord: { r, c }, value: cell.value });
        totalPips += cell.value;
      }
    }
  }

  return {
    onBoardCount: dice.length,
    reserveCount: Math.max(0, MAX_DICE - dice.length),
    totalPips,
    dice,
  };
}

export function canonicalPositionKey(
  board: (Die | null)[][],
  currentPlayer: Player,
  pendingAbsorption: PendingAbsorption,
): string {
  let key = `${currentPlayer}|`;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = board[r][c];
      key += cell ? `${cell.owner}${cell.value}` : "..";
    }
  }
  if (pendingAbsorption) {
    const coords = pendingAbsorption.eligibleCoords
      .map(coordKey)
      .sort()
      .join(";");
    key += `|A${pendingAbsorption.player}:${pendingAbsorption.remaining}:${coords}`;
  }
  return key;
}

export function createInitialState(startingPlayer: Player = 1): GameState {
  const board: (Die | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array<Die | null>(BOARD_SIZE).fill(null),
  );

  for (let c = 0; c < BOARD_SIZE; c++) {
    board[0][c] = { owner: 1, value: INITIAL_ROW_VALUES[c] };
    board[BOARD_SIZE - 1][c] = { owner: 2, value: INITIAL_ROW_VALUES[c] };
  }

  const initialKey = canonicalPositionKey(board, startingPlayer, null);

  return {
    board,
    currentPlayer: startingPlayer,
    pendingAbsorption: null,
    winner: null,
    winReason: null,
    turnNumber: 1,
    positionCounts: { [initialKey]: 1 },
    history: [],
    lastMovePreview: null,
    lastHighlightCoords: [],
    lastAbsorbed: [],
  };
}

interface PlaceResult {
  bumps: BumpEffect[];
  captures: { coord: Coord; die: Die }[];
}

/**
 * Places incomingDie at startCoord; friendly dice are bumped 1 hex in pushDir
 * (with wraparound and ricochet) until reaching an empty hex or capturing an enemy die.
 * Returns null if any bumped die would enter the Chamber or loop infinitely.
 */
function placeWithBumpChain(
  board: (Die | null)[][],
  startCoord: Coord,
  pushDir: Dir,
  incomingDie: Die,
): PlaceResult | null {
  if (isChamber(startCoord)) return null;

  const bumps: BumpEffect[] = [];
  const captures: { coord: Coord; die: Die }[] = [];
  const visited = new Set<string>();

  let curCoord = startCoord;
  let curDir = pushDir;
  let carrying: Die = { ...incomingDie };
  let isFirst = true;

  while (true) {
    if (isChamber(curCoord)) return null;

    const existing = board[curCoord.r][curCoord.c];
    if (!existing) {
      board[curCoord.r][curCoord.c] = carrying;
      return { bumps, captures };
    }

    if (existing.owner !== carrying.owner) {
      captures.push({ coord: curCoord, die: { ...existing } });
      if (!isFirst && bumps.length > 0) {
        bumps[bumps.length - 1].captured = { ...existing };
      }
      board[curCoord.r][curCoord.c] = carrying;
      return { bumps, captures };
    }

    const stateId = `${coordKey(curCoord)}:${curDir}`;
    if (visited.has(stateId)) return null;
    visited.add(stateId);

    const step = stepHex(curCoord, curDir);
    if (isChamber(step.next)) return null;

    const bumpedDie = { ...existing };
    board[curCoord.r][curCoord.c] = carrying;
    bumps.push({
      from: curCoord,
      to: step.next,
      die: bumpedDie,
      wrapped: step.wrapped,
      ricocheted: step.ricocheted,
    });

    carrying = bumpedDie;
    curCoord = step.next;
    curDir = step.dir;
    isFirst = false;
  }
}

export interface MoveSimulation {
  preview: MovePreview;
  nextBoard: (Die | null)[][];
}

export function simulateMove(
  state: GameState,
  from: Coord,
  dir: Dir,
): MoveSimulation | null {
  if (state.winner !== null || state.pendingAbsorption !== null) return null;
  if (!isInsideRows(from.r) || from.c < 0 || from.c >= BOARD_SIZE) return null;
  if (!isValidInitialDir(from.r, dir)) return null;

  const die = state.board[from.r][from.c];
  if (!die || die.owner !== state.currentPlayer) return null;

  const nextBoard = cloneBoard(state.board);
  const activeStatsBefore = getPlayerStats(state.board, die.owner);
  // Lift moving die so full-row wraparound bumps can vacate & re-enter `from`.
  nextBoard[from.r][from.c] = null;

  const path: PathStep[] = [];
  let curCoord: Coord = { ...from };
  let curDir: Dir = dir;

  for (let s = 1; s <= die.value; s++) {
    const step = stepHex(curCoord, curDir);
    curCoord = step.next;
    curDir = step.dir;
    path.push({
      coord: curCoord,
      dir: curDir,
      wrapped: step.wrapped,
      ricocheted: step.ricocheted,
    });

    if (s < die.value) {
      if (isChamber(curCoord)) return null;
      if (nextBoard[curCoord.r][curCoord.c] !== null) return null;
    }
  }

  const dest = curCoord;
  const bumps: BumpEffect[] = [];
  const captures: { coord: Coord; die: Die }[] = [];
  let chamberSplit: ChamberSplitInfo | undefined;
  let kind: MovePreview["kind"] = "quiet";

  if (isChamber(dest)) {
    kind = "chamber";
    const { leftDir, rightDir } = getChamberExitDirs(curDir);
    const canSplit = die.value >= 2 && activeStatsBefore.reserveCount > 0;
    const leftVal = canSplit ? Math.ceil(die.value / 2) : die.value;
    const rightVal = canSplit ? Math.floor(die.value / 2) : 0;

    const leftStep = stepHex(CHAMBER, leftDir);
    const leftRes = placeWithBumpChain(
      nextBoard,
      leftStep.next,
      leftStep.dir,
      { owner: die.owner, value: leftVal },
    );
    if (!leftRes) return null;
    bumps.push(...leftRes.bumps);
    captures.push(...leftRes.captures);

    if (canSplit) {
      const rightStep = stepHex(CHAMBER, rightDir);
      const rightRes = placeWithBumpChain(
        nextBoard,
        rightStep.next,
        rightStep.dir,
        { owner: die.owner, value: rightVal },
      );
      if (!rightRes) return null;
      bumps.push(...rightRes.bumps);
      captures.push(...rightRes.captures);

      chamberSplit = {
        leftCoord: leftStep.next,
        leftDir: leftStep.dir,
        leftValue: leftVal,
        rightCoord: rightStep.next,
        rightDir: rightStep.dir,
        rightValue: rightVal,
        didSplit: true,
      };
    } else {
      chamberSplit = {
        leftCoord: leftStep.next,
        leftDir: leftStep.dir,
        leftValue: leftVal,
        didSplit: false,
      };
    }
  } else {
    const occupant = nextBoard[dest.r][dest.c];
    if (!occupant) {
      nextBoard[dest.r][dest.c] = { ...die };
      kind = "quiet";
    } else if (occupant.owner !== die.owner) {
      captures.push({ coord: dest, die: { ...occupant } });
      nextBoard[dest.r][dest.c] = { ...die };
      kind = "capture";
    } else {
      const res = placeWithBumpChain(
        nextBoard,
        dest,
        curDir,
        { ...die },
      );
      if (!res) return null;
      bumps.push(...res.bumps);
      captures.push(...res.captures);
      kind = captures.length > 0 ? "capture" : "bump";
    }
  }

  return {
    nextBoard,
    preview: {
      from,
      dir,
      to: dest,
      path,
      kind,
      bumps,
      captures,
      chamberSplit,
    },
  };
}

export interface AbsorptionResolution {
  lostByAttrition: boolean;
  pending: PendingAbsorption;
  autoLog: string[];
  absorbed: LastAbsorptionHighlight[];
}

export function resolveForcedAbsorptions(
  board: (Die | null)[][],
  defender: Player,
): AbsorptionResolution {
  const autoLog: string[] = [];
  const absorbed: LastAbsorptionHighlight[] = [];

  while (true) {
    const stats = getPlayerStats(board, defender);
    if (stats.onBoardCount < MIN_SURVIVING_DICE) {
      return { lostByAttrition: true, pending: null, autoLog, absorbed };
    }

    const deficit = TARGET_SUM - stats.totalPips;
    if (deficit <= 0) {
      return { lostByAttrition: false, pending: null, autoLog, absorbed };
    }

    const upgradable = stats.dice.filter((d) => d.value < 6);
    if (upgradable.length === 0) {
      return { lostByAttrition: true, pending: null, autoLog, absorbed };
    }

    const minVal = Math.min(...upgradable.map((d) => d.value));
    const tied = upgradable.filter((d) => d.value === minVal);
    const capacity = 6 - minVal;

    if (tied.length === 1) {
      const target = tied[0];
      const add = Math.min(capacity, deficit);
      const cell = board[target.coord.r][target.coord.c]!;
      const oldVal = cell.value;
      cell.value += add;
      absorbed.push({
        coord: target.coord,
        owner: defender,
        fromValue: oldVal,
        toValue: cell.value,
      });
      autoLog.push(
        `${PLAYER_NAMES[defender]} ${coordToLabel(target.coord)} ${oldVal}→${cell.value}`,
      );
      continue;
    }

    if (deficit >= capacity * tied.length) {
      for (const target of tied) {
        const cell = board[target.coord.r][target.coord.c]!;
        const oldVal = cell.value;
        cell.value = 6;
        absorbed.push({
          coord: target.coord,
          owner: defender,
          fromValue: oldVal,
          toValue: 6,
        });
        autoLog.push(
          `${PLAYER_NAMES[defender]} ${coordToLabel(target.coord)} ${oldVal}→6`,
        );
      }
      continue;
    }

    return {
      lostByAttrition: false,
      pending: {
        player: defender,
        remaining: deficit,
        eligibleMinValue: minVal,
        eligibleCoords: tied.map((d) => d.coord),
      },
      autoLog,
      absorbed,
    };
  }
}

export function getLegalMovesForDie(
  state: GameState,
  from: Coord,
): MovePreview[] {
  if (state.winner !== null || state.pendingAbsorption !== null) return [];
  const die = state.board[from.r]?.[from.c];
  if (!die || die.owner !== state.currentPlayer) return [];

  const moves: MovePreview[] = [];
  for (const dir of ALL_DIRS) {
    if (!isValidInitialDir(from.r, dir)) continue;
    const sim = simulateMove(state, from, dir);
    if (sim) moves.push(sim.preview);
  }
  return moves;
}

export function getLegalExchangesForDie(
  state: GameState,
  from: Coord,
): ExchangeAction[] {
  if (state.winner !== null || state.pendingAbsorption !== null) return [];
  const die = state.board[from.r]?.[from.c];
  if (!die || die.owner !== state.currentPlayer) return [];

  const actions: ExchangeAction[] = [];
  if (die.value <= 1) return actions;

  for (const neighbor of getNeighbors(from)) {
    const other = state.board[neighbor.coord.r][neighbor.coord.c];
    if (!other || other.owner !== state.currentPlayer) continue;
    const maxTransfer = Math.min(die.value - 1, 6 - other.value);
    for (let amount = 1; amount <= maxTransfer; amount++) {
      actions.push({
        type: "exchange",
        from,
        to: neighbor.coord,
        amount,
      });
    }
  }
  return actions;
}

export function getPreviewMovesForDie(
  state: GameState,
  from: Coord,
): MovePreview[] {
  if (state.winner !== null) return [];
  const die = state.board[from.r]?.[from.c];
  if (!die) return [];
  return getLegalMovesForDie(
    { ...state, currentPlayer: die.owner, pendingAbsorption: null },
    from,
  );
}

export function getPreviewExchangesForDie(
  state: GameState,
  from: Coord,
): ExchangeAction[] {
  if (state.winner !== null) return [];
  const die = state.board[from.r]?.[from.c];
  if (!die) return [];
  return getLegalExchangesForDie(
    { ...state, currentPlayer: die.owner, pendingAbsorption: null },
    from,
  );
}

export function getAllLegalActions(state: GameState): GameAction[] {
  if (state.winner !== null) return [];

  if (state.pendingAbsorption) {
    return state.pendingAbsorption.eligibleCoords.map((coord) => ({
      type: "absorb",
      coord,
    }));
  }

  const actions: GameAction[] = [];
  const stats = getPlayerStats(state.board, state.currentPlayer);

  for (const { coord } of stats.dice) {
    for (const move of getLegalMovesForDie(state, coord)) {
      actions.push({ type: "move", from: coord, dir: move.dir });
    }
    for (const ex of getLegalExchangesForDie(state, coord)) {
      actions.push(ex);
    }
  }

  return actions;
}

export function hasAnyLegalTurnAction(
  board: (Die | null)[][],
  player: Player,
): boolean {
  const probeState: GameState = {
    board,
    currentPlayer: player,
    pendingAbsorption: null,
    winner: null,
    winReason: null,
    turnNumber: 1,
    positionCounts: {},
    history: [],
    lastMovePreview: null,
    lastHighlightCoords: [],
  };

  const stats = getPlayerStats(board, player);
  for (const { coord } of stats.dice) {
    for (const dir of ALL_DIRS) {
      if (!isValidInitialDir(coord.r, dir)) continue;
      if (simulateMove(probeState, coord, dir)) return true;
    }
    if (getLegalExchangesForDie(probeState, coord).length > 0) return true;
  }
  return false;
}

function mergeAbsorbedHighlights(
  base: readonly LastAbsorptionHighlight[],
  additions: readonly LastAbsorptionHighlight[],
): LastAbsorptionHighlight[] {
  const out: LastAbsorptionHighlight[] = [];
  const indexByKey = new Map<string, number>();
  for (const item of [...base, ...additions]) {
    const k = coordKey(item.coord);
    const existingIdx = indexByKey.get(k);
    if (existingIdx !== undefined) {
      out[existingIdx] = {
        ...out[existingIdx],
        toValue: item.toValue,
      };
    } else {
      indexByKey.set(k, out.length);
      out.push({ ...item });
    }
  }
  return out;
}

function finalizeTurn(
  prevState: GameState,
  nextBoard: (Die | null)[][],
  preview: MovePreview | null,
  highlightCoords: Coord[],
  notation: string,
  summary: string,
  action: GameAction,
  notes: string[],
  appendHistory: boolean,
  manualAbsorbed: LastAbsorptionHighlight[] = [],
): GameState {
  const active = prevState.currentPlayer;
  const defender = opponentOf(active);
  const absRes = resolveForcedAbsorptions(nextBoard, defender);
  const mergedNotes = [...notes, ...absRes.autoLog];

  const nextLastAbsorbed = appendHistory
    ? mergeAbsorbedHighlights(manualAbsorbed, absRes.absorbed)
    : mergeAbsorbedHighlights(prevState.lastAbsorbed ?? [], [
        ...manualAbsorbed,
        ...absRes.absorbed,
      ]);

  const seenHighlights = new Set<string>();
  const mergedHighlightCoords: Coord[] = [];
  for (const c of [
    ...highlightCoords,
    ...nextLastAbsorbed.map((item) => item.coord),
  ]) {
    const k = coordKey(c);
    if (!seenHighlights.has(k)) {
      seenHighlights.add(k);
      mergedHighlightCoords.push(c);
    }
  }

  const nextHistory = appendHistory
    ? [
        ...prevState.history,
        {
          turnNumber: prevState.turnNumber,
          player: active,
          notation,
          summary,
          action,
          notes: mergedNotes,
        },
      ]
    : prevState.history.map((entry, idx) =>
        idx === prevState.history.length - 1
          ? { ...entry, notes: [...entry.notes, ...mergedNotes] }
          : entry,
      );

  if (absRes.lostByAttrition) {
    return {
      board: nextBoard,
      currentPlayer: active,
      pendingAbsorption: null,
      winner: active,
      winReason: "attrition",
      turnNumber: prevState.turnNumber,
      positionCounts: { ...prevState.positionCounts },
      history: nextHistory,
      lastMovePreview: preview,
      lastHighlightCoords: mergedHighlightCoords,
      lastAbsorbed: nextLastAbsorbed,
    };
  }

  if (absRes.pending) {
    return {
      board: nextBoard,
      currentPlayer: active,
      pendingAbsorption: absRes.pending,
      winner: null,
      winReason: null,
      turnNumber: prevState.turnNumber,
      positionCounts: { ...prevState.positionCounts },
      history: nextHistory,
      lastMovePreview: preview,
      lastHighlightCoords: mergedHighlightCoords,
      lastAbsorbed: nextLastAbsorbed,
    };
  }

  const nextPlayer = defender;
  const posKey = canonicalPositionKey(nextBoard, nextPlayer, null);
  const nextCounts = { ...prevState.positionCounts };
  nextCounts[posKey] = (nextCounts[posKey] ?? 0) + 1;

  let winner: Player | "draw" | null = null;
  let winReason: GameState["winReason"] = null;

  if (nextCounts[posKey] >= 3) {
    winner = "draw";
    winReason = "repetition";
  } else if (!hasAnyLegalTurnAction(nextBoard, nextPlayer)) {
    winner = active;
    winReason = "stalemate";
  }

  return {
    board: nextBoard,
    currentPlayer: nextPlayer,
    pendingAbsorption: null,
    winner,
    winReason,
    turnNumber: prevState.turnNumber + 1,
    positionCounts: nextCounts,
    history: nextHistory,
    lastMovePreview: preview,
    lastHighlightCoords: mergedHighlightCoords,
    lastAbsorbed: nextLastAbsorbed,
  };
}

function collectHighlightCoords(preview: MovePreview): Coord[] {
  const seen = new Set<string>();
  const out: Coord[] = [];
  const push = (c: Coord) => {
    const k = coordKey(c);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
  };
  push(preview.from);
  push(preview.to);
  for (const b of preview.bumps) {
    push(b.from);
    push(b.to);
  }
  if (preview.chamberSplit) {
    push(preview.chamberSplit.leftCoord);
    if (preview.chamberSplit.rightCoord) {
      push(preview.chamberSplit.rightCoord);
    }
  }
  return out;
}

function formatMoveNotation(dieValue: number, preview: MovePreview): string {
  const fromLbl = coordToLabel(preview.from);
  const toLbl = coordToLabel(preview.to);
  if (preview.kind === "chamber" && preview.chamberSplit) {
    if (preview.chamberSplit.didSplit && preview.chamberSplit.rightCoord) {
      return `${dieValue}:${fromLbl}→${toLbl} (${preview.chamberSplit.leftValue}→${coordToLabel(preview.chamberSplit.leftCoord)}, ${preview.chamberSplit.rightValue}→${coordToLabel(preview.chamberSplit.rightCoord)})`;
    }
    return `${dieValue}:${fromLbl}→${toLbl} (${preview.chamberSplit.leftValue}→${coordToLabel(preview.chamberSplit.leftCoord)})`;
  }
  if (preview.captures.length > 0 && preview.bumps.length > 0) {
    const cap = preview.captures[preview.captures.length - 1];
    return `${dieValue}:${fromLbl}→${toLbl} bump×${coordToLabel(cap.coord)}`;
  }
  if (preview.captures.length > 0) {
    return `${dieValue}:${fromLbl}×${toLbl}`;
  }
  if (preview.bumps.length > 0) {
    return `${dieValue}:${fromLbl}→${toLbl} bump`;
  }
  return `${dieValue}:${fromLbl}→${toLbl}`;
}

export function applyAction(state: GameState, action: GameAction): GameState {
  if (state.winner !== null) {
    throw new Error("Game is already finished.");
  }

  if (action.type === "absorb") {
    return applyAbsorbAction(state, action);
  }

  if (state.pendingAbsorption !== null) {
    throw new Error("Must finish absorbing captured pips first.");
  }

  if (action.type === "move") {
    const movingDie = state.board[action.from.r]?.[action.from.c];
    const sim = simulateMove(state, action.from, action.dir);
    if (!sim || !movingDie) {
      throw new Error("Illegal move.");
    }

    const notes: string[] = [];
    for (const cap of sim.preview.captures) {
      notes.push(
        `Captured ${PLAYER_NAMES[cap.die.owner]} ${cap.die.value} at ${coordToLabel(cap.coord)}`,
      );
    }
    if (sim.preview.chamberSplit?.didSplit) {
      notes.push(
        `Split ${movingDie.value} into ${sim.preview.chamberSplit.leftValue} & ${sim.preview.chamberSplit.rightValue}`,
      );
    } else if (sim.preview.chamberSplit) {
      notes.push(
        `Passed Split Core unchanged (${sim.preview.chamberSplit.leftValue})`,
      );
    }

    const notation = formatMoveNotation(movingDie.value, sim.preview);
    const summary =
      sim.preview.kind === "chamber"
        ? "Core split"
        : sim.preview.captures.length > 0
          ? sim.preview.captures.length > 1
            ? "Double capture"
            : "Capture"
          : sim.preview.bumps.length > 0
            ? "Push move"
            : "Move";

    return finalizeTurn(
      state,
      sim.nextBoard,
      sim.preview,
      collectHighlightCoords(sim.preview),
      notation,
      summary,
      action,
      notes,
      true,
    );
  }

  if (action.type === "exchange") {
    const { from, to, amount } = action;
    if (!areAdjacent(from, to)) {
      throw new Error("Exchange requires two adjacent friendly dice.");
    }
    const fromDie = state.board[from.r]?.[from.c];
    const toDie = state.board[to.r]?.[to.c];
    if (
      !fromDie ||
      !toDie ||
      fromDie.owner !== state.currentPlayer ||
      toDie.owner !== state.currentPlayer
    ) {
      throw new Error("Exchange requires two friendly dice.");
    }
    if (
      !Number.isInteger(amount) ||
      amount < 1 ||
      fromDie.value - amount < 1 ||
      toDie.value + amount > 6
    ) {
      throw new Error("Invalid pip transfer amount.");
    }

    const nextBoard = cloneBoard(state.board);
    const newFrom = fromDie.value - amount;
    const newTo = toDie.value + amount;
    nextBoard[from.r][from.c]!.value = newFrom;
    nextBoard[to.r][to.c]!.value = newTo;

    const notation = `${coordToLabel(from)} ${fromDie.value}→${newFrom} / ${coordToLabel(to)} ${toDie.value}→${newTo}`;
    return finalizeTurn(
      state,
      nextBoard,
      null,
      [from, to],
      notation,
      `Transferred ${amount}`,
      action,
      [],
      true,
    );
  }

  throw new Error("Unknown action type.");
}

function applyAbsorbAction(state: GameState, action: AbsorbAction): GameState {
  const pending = state.pendingAbsorption;
  if (!pending) {
    throw new Error("No pending pip absorption.");
  }

  const eligible = pending.eligibleCoords.some((c) =>
    sameCoord(c, action.coord),
  );
  if (!eligible) {
    throw new Error("Selected die is not eligible to absorb captured pips.");
  }

  const nextBoard = cloneBoard(state.board);
  const target = nextBoard[action.coord.r][action.coord.c];
  if (!target || target.owner !== pending.player || target.value >= 6) {
    throw new Error("Invalid absorption target.");
  }

  const oldVal = target.value;
  const add = Math.min(6 - oldVal, pending.remaining);
  target.value = oldVal + add;
  const note = `${PLAYER_NAMES[pending.player]} ${coordToLabel(action.coord)} ${oldVal}→${target.value}`;

  return finalizeTurn(
    state,
    nextBoard,
    state.lastMovePreview,
    [...state.lastHighlightCoords, action.coord],
    "",
    "",
    action,
    [note],
    false,
    [
      {
        coord: action.coord,
        owner: pending.player,
        fromValue: oldVal,
        toValue: target.value,
      },
    ],
  );
}

export function resignGame(state: GameState, player: Player): GameState {
  if (state.winner !== null) return state;
  const winner = opponentOf(player);
  return {
    ...state,
    pendingAbsorption: null,
    winner,
    winReason: "resign",
    history: [
      ...state.history,
      {
        turnNumber: state.turnNumber,
        player,
        notation: "Resigned",
        summary: `${PLAYER_NAMES[player]} resigned`,
        action: { type: "absorb", coord: CHAMBER },
        notes: [],
      },
    ],
  };
}

export function timeoutGame(state: GameState, timedOutPlayer: Player): GameState {
  if (state.winner !== null) return state;
  const winner = opponentOf(timedOutPlayer);
  return {
    ...state,
    pendingAbsorption: null,
    winner,
    winReason: "timeout",
    history: [
      ...state.history,
      {
        turnNumber: state.turnNumber,
        player: timedOutPlayer,
        notation: "Time expired",
        summary: `${PLAYER_NAMES[timedOutPlayer]} ran out of time`,
        action: { type: "absorb", coord: CHAMBER },
        notes: [],
      },
    ],
  };
}
