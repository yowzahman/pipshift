import {
  ALL_DIRS,
  BOARD_SIZE,
  CHAMBER,
  areAdjacent,
  getNeighbors,
  isValidInitialDir,
} from "./board";
import {
  applyAction,
  getAllLegalActions,
  getLegalExchangesForDie,
  getPlayerStats,
  opponentOf,
  simulateMove,
} from "./rules";
import type { Difficulty, GameAction, GameState, Player } from "./types";

const AGILITY_WEIGHT = [0, 32, 36, 28, 12, -8, -22] as const;

const CHAMBER_NEIGHBORS = getNeighbors(CHAMBER).map((n) => n.coord);

export function evaluateState(state: GameState, perspective: Player): number {
  if (state.winner === "draw") return 0;
  if (state.winner === perspective) return 100_000 - state.turnNumber;
  if (state.winner !== null) return -100_000 + state.turnNumber;

  const opp = opponentOf(perspective);
  const myStats = getPlayerStats(state.board, perspective);
  const oppStats = getPlayerStats(state.board, opp);

  let score = 0;

  // Material count dominates Chase strategy because losing a die concentrates speed.
  score += (myStats.onBoardCount - oppStats.onBoardCount) * 290;
  if (oppStats.onBoardCount === 5) score += 380;
  if (myStats.onBoardCount === 5) score -= 380;

  // Piece agility: prefer flexible low/medium dice over heavy 5s and 6s.
  for (const d of myStats.dice) {
    score += AGILITY_WEIGHT[d.value] ?? 0;
  }
  for (const d of oppStats.dice) {
    score -= AGILITY_WEIGHT[d.value] ?? 0;
  }

  // Adjacent friendly pairs enable pip transfers and bump chains.
  score += countAdjacentPairs(myStats.dice) * 10;
  score -= countAdjacentPairs(oppStats.dice) * 10;

  // Chamber ring control.
  for (const c of CHAMBER_NEIGHBORS) {
    const cell = state.board[c.r][c.c];
    if (!cell) continue;
    if (cell.owner === perspective) score += 16;
    else score -= 16;
  }

  // Immediate tactical opportunities (captures & Chamber entries).
  const myProbe = probeTactical(state, perspective, myStats.reserveCount > 0);
  const oppProbe = probeTactical(state, opp, oppStats.reserveCount > 0);

  score += myProbe.captures * 28 + myProbe.chamberEntries * 46;
  score -= oppProbe.captures * 28 + oppProbe.chamberEntries * 46;

  // Slight tempo bonus for side to move if no absorption is pending.
  const sideToMove = state.pendingAbsorption
    ? state.pendingAbsorption.player
    : state.currentPlayer;
  if (sideToMove === perspective) score += 8;
  else score -= 8;

  // Reward having a capture ready on own turn or penalize facing one.
  if (!state.pendingAbsorption) {
    if (state.currentPlayer === perspective && myProbe.winningMove) {
      score += 1800;
    } else if (state.currentPlayer === opp && oppProbe.winningMove) {
      score -= 1800;
    }
  }

  return score;
}

function countAdjacentPairs(dice: { coord: { r: number; c: number } }[]): number {
  let pairs = 0;
  for (let i = 0; i < dice.length; i++) {
    for (let j = i + 1; j < dice.length; j++) {
      if (areAdjacent(dice[i].coord, dice[j].coord)) {
        pairs++;
      }
    }
  }
  return pairs;
}

function probeTactical(
  state: GameState,
  player: Player,
  hasReserve: boolean,
): { captures: number; chamberEntries: number; winningMove: boolean } {
  const probeState: GameState = {
    ...state,
    currentPlayer: player,
    pendingAbsorption: null,
    winner: null,
  };
  const oppCount = getPlayerStats(state.board, opponentOf(player)).onBoardCount;
  let captures = 0;
  let chamberEntries = 0;
  let winningMove = false;

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = state.board[r][c];
      if (!cell || cell.owner !== player) continue;
      for (const dir of ALL_DIRS) {
        if (!isValidInitialDir(r, dir)) continue;
        const sim = simulateMove(probeState, { r, c }, dir);
        if (!sim) continue;
        if (sim.preview.captures.length > 0) {
          captures += sim.preview.captures.length;
          if (oppCount - sim.preview.captures.length < 5) {
            winningMove = true;
          }
        }
        if (sim.preview.kind === "chamber" && hasReserve && cell.value >= 2) {
          chamberEntries += 1;
        }
      }
    }
  }

  return { captures, chamberEntries, winningMove };
}

function getOrderedActions(
  state: GameState,
  limitExchanges: number | null,
): GameAction[] {
  if (state.pendingAbsorption) {
    return state.pendingAbsorption.eligibleCoords.map((coord) => ({
      type: "absorb",
      coord,
    }));
  }

  const moves: { action: GameAction; order: number }[] = [];
  const exchanges: { action: GameAction; order: number }[] = [];
  const stats = getPlayerStats(state.board, state.currentPlayer);

  for (const { coord } of stats.dice) {
    for (const dir of ALL_DIRS) {
      if (!isValidInitialDir(coord.r, dir)) continue;
      const sim = simulateMove(state, coord, dir);
      if (!sim) continue;
      const action: GameAction = { type: "move", from: coord, dir };
      let order = 10;
      if (sim.preview.captures.length > 0) {
        const opp = opponentOf(state.currentPlayer);
        const oppCount = getPlayerStats(state.board, opp).onBoardCount;
        if (oppCount - sim.preview.captures.length < 5) order += 5000;
        order += sim.preview.captures.length * 400;
      }
      if (sim.preview.kind === "chamber") {
        order += sim.preview.chamberSplit?.didSplit ? 320 : 60;
      }
      if (sim.preview.bumps.length > 0) {
        order += 70 + sim.preview.bumps.length * 10;
      }
      moves.push({ action, order });
    }

    for (const ex of getLegalExchangesForDie(state, coord)) {
      const order = ex.amount === 1 ? 35 : 15;
      exchanges.push({ action: ex, order });
    }
  }

  moves.sort((a, b) => b.order - a.order);
  exchanges.sort((a, b) => b.order - a.order);

  const chosenExchanges =
    limitExchanges !== null && exchanges.length > limitExchanges
      ? exchanges.slice(0, limitExchanges)
      : exchanges;

  return [...moves, ...chosenExchanges]
    .sort((a, b) => b.order - a.order)
    .map((item) => item.action);
}

interface SearchContext {
  aiPlayer: Player;
  deadlineMs: number;
  aborted: boolean;
  nodes: number;
}

function activePlayerOf(state: GameState): Player {
  return state.pendingAbsorption
    ? state.pendingAbsorption.player
    : state.currentPlayer;
}

function alphaBeta(
  state: GameState,
  depth: number,
  alpha: number,
  beta: number,
  ctx: SearchContext,
): number {
  ctx.nodes += 1;
  if ((ctx.nodes & 63) === 0 && Date.now() >= ctx.deadlineMs) {
    ctx.aborted = true;
    return evaluateState(state, ctx.aiPlayer);
  }

  if (state.winner !== null || depth <= 0) {
    return evaluateState(state, ctx.aiPlayer);
  }

  const maximizing = activePlayerOf(state) === ctx.aiPlayer;
  const actions = getOrderedActions(state, depth >= 2 ? 12 : 6);
  if (actions.length === 0) {
    return evaluateState(state, ctx.aiPlayer);
  }

  // Keep search responsive in high-branching midgames.
  const branchCap = depth >= 2 ? 18 : 14;
  const slice = actions.length > branchCap ? actions.slice(0, branchCap) : actions;

  if (maximizing) {
    let best = -Infinity;
    for (const action of slice) {
      const next = applyAction(state, action);
      // Do not burn a full ply on an absorption choice inside search.
      const nextDepth = action.type === "absorb" ? depth : depth - 1;
      const val = alphaBeta(next, nextDepth, alpha, beta, ctx);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (beta <= alpha || ctx.aborted) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const action of slice) {
      const next = applyAction(state, action);
      const nextDepth = action.type === "absorb" ? depth : depth - 1;
      const val = alphaBeta(next, nextDepth, alpha, beta, ctx);
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha || ctx.aborted) break;
    }
    return best;
  }
}

export function chooseAiAction(
  state: GameState,
  difficulty: Difficulty,
  rng: () => number = Math.random,
): GameAction {
  const aiPlayer = activePlayerOf(state);
  const allActions = getAllLegalActions(state);
  if (allActions.length === 0) {
    throw new Error("No legal actions available for AI.");
  }
  if (allActions.length === 1) {
    return allActions[0];
  }

  // Always grab an immediate forced win on Medium/Hard.
  if (difficulty !== "easy" && !state.pendingAbsorption) {
    for (const action of allActions) {
      if (action.type !== "move") continue;
      const next = applyAction(state, action);
      if (next.winner === aiPlayer) return action;
    }
  }

  if (difficulty === "easy") {
    const scored = allActions.map((action) => {
      const next = applyAction(state, action);
      const base = evaluateState(next, aiPlayer);
      const noise = (rng() * 2 - 1) * 160;
      return { action, score: base + noise };
    });
    scored.sort((a, b) => b.score - a.score);
    const pool = scored.slice(0, Math.min(4, scored.length));
    const idx = Math.floor(rng() * pool.length);
    return pool[idx].action;
  }

  const ordered = getOrderedActions(state, difficulty === "hard" ? 20 : 12);
  const totalDice =
    getPlayerStats(state.board, 1).onBoardCount +
    getPlayerStats(state.board, 2).onBoardCount;

  const targetDepth =
    difficulty === "medium" ? 2 : totalDice <= 12 ? 3 : 2;
  const rootCap = difficulty === "hard" ? 28 : 20;
  const rootActions = ordered.length > rootCap ? ordered.slice(0, rootCap) : ordered;

  const budgetMs = difficulty === "hard" ? 240 : 100;
  const ctx: SearchContext = {
    aiPlayer,
    deadlineMs: Date.now() + budgetMs,
    aborted: false,
    nodes: 0,
  };

  let bestAction = rootActions[0];
  let bestScore = -Infinity;

  // Iterative deepening up to targetDepth so timeout always returns a solid searched move.
  for (let depth = 1; depth <= targetDepth; depth++) {
    let iterBestAction = rootActions[0];
    let iterBestScore = -Infinity;
    let alpha = -Infinity;
    const beta = Infinity;

    for (const action of rootActions) {
      const next = applyAction(state, action);
      const jitter =
        difficulty === "medium" ? (rng() * 2 - 1) * 10 : (rng() * 2 - 1) * 2;
      const val =
        alphaBeta(
          next,
          action.type === "absorb" ? depth - 1 : depth - 1,
          alpha,
          beta,
          ctx,
        ) + jitter;

      if (ctx.aborted && depth > 1) break;
      if (val > iterBestScore) {
        iterBestScore = val;
        iterBestAction = action;
      }
      if (val > alpha) alpha = val;
    }

    if (!ctx.aborted || depth === 1) {
      bestAction = iterBestAction;
      bestScore = iterBestScore;
    }
    if (ctx.aborted || bestScore > 90_000) break;
  }

  return bestAction;
}
