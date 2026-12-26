import {
  CHAMBER,
  DIR_E,
  DIR_NE,
  DIR_SE,
  coordKey,
  getNeighbors,
  sameCoord,
} from "../engine/board";
import { opponentOf } from "../engine/rules";
import type {
  BumpEffect,
  Coord,
  Die,
  GameState,
  MovePreview,
  Player,
} from "../engine/types";

export interface AnimSegment {
  from: Coord;
  to: Coord;
  goingRight: boolean;
  wrapped: boolean;
  ricocheted: boolean;
  startMs: number;
  endMs: number;
}

export interface DieMoveTrack {
  die: Die;
  segments: AnimSegment[];
  splitLabel?: "L" | "R";
}

export interface CaptureEffect {
  coord: Coord;
  die: Die;
  triggerMs: number;
  endMs: number;
}

export interface AbsorptionEffect {
  coord: Coord;
  owner: Player;
  fromValue: number;
  toValue: number;
  startMs: number;
  endMs: number;
}

export interface ChamberFlashEffect {
  coord: Coord;
  originalValue: number;
  leftValue: number;
  rightValue?: number;
  didSplit: boolean;
  startMs: number;
  endMs: number;
}

export interface ExchangeAnimationPlan {
  kind: "exchange";
  player: Player;
  from: Coord;
  to: Coord;
  amount: number;
  fromBefore: number;
  fromAfter: number;
  toBefore: number;
  toAfter: number;
  wrapped: boolean;
  goingRight: boolean;
  orbStartMs: number;
  orbStaggerMs: number;
  orbFlightMs: number;
  totalMs: number;
  hiddenCoords: string[];
}

export interface MoveAnimationPlan {
  kind: "move";
  player: Player;
  moveKind: MovePreview["kind"];
  mover: DieMoveTrack;
  splitFlash?: ChamberFlashEffect;
  splitExits: DieMoveTrack[];
  bumps: DieMoveTrack[];
  captures: CaptureEffect[];
  absorptions: AbsorptionEffect[];
  totalMs: number;
  hiddenCoords: string[];
}

export interface AbsorbAnimationPlan {
  kind: "absorb";
  player: Player;
  absorptions: AbsorptionEffect[];
  totalMs: number;
  hiddenCoords: string[];
}

export type BoardAnimationPlan =
  | ExchangeAnimationPlan
  | MoveAnimationPlan
  | AbsorbAnimationPlan;

export function hasBoardChanged(
  a: (Die | null)[][],
  b: (Die | null)[][],
): boolean {
  if (a.length !== b.length) return true;
  for (let r = 0; r < a.length; r++) {
    const rowA = a[r];
    const rowB = b[r];
    if (rowA.length !== rowB.length) return true;
    for (let c = 0; c < rowA.length; c++) {
      const cellA = rowA[c];
      const cellB = rowB[c];
      if (cellA === null && cellB === null) continue;
      if (
        cellA === null ||
        cellB === null ||
        cellA.owner !== cellB.owner ||
        cellA.value !== cellB.value
      ) {
        return true;
      }
    }
  }
  return false;
}

function collectIncreasedDice(
  prevBoard: (Die | null)[][],
  nextBoard: (Die | null)[][],
  owner: Player,
  excludeKeys: ReadonlySet<string>,
): { coord: Coord; owner: Player; fromValue: number; toValue: number }[] {
  const out: { coord: Coord; owner: Player; fromValue: number; toValue: number }[] = [];
  for (let r = 0; r < prevBoard.length; r++) {
    for (let c = 0; c < prevBoard[r].length; c++) {
      const coord = { r, c };
      const key = coordKey(coord);
      if (excludeKeys.has(key)) continue;
      const before = prevBoard[r][c];
      const after = nextBoard[r][c];
      if (
        before &&
        after &&
        before.owner === owner &&
        after.owner === owner &&
        after.value > before.value
      ) {
        out.push({
          coord,
          owner,
          fromValue: before.value,
          toValue: after.value,
        });
      }
    }
  }
  return out;
}

function makeBumpTrack(
  bump: BumpEffect,
  startMs: number,
  durationMs: number,
): DieMoveTrack {
  // On the 9-col cylinder, a wrapped step rightward always drops col (e.g. 8 -> 0).
  const goingRight = bump.wrapped
    ? bump.to.c < bump.from.c
    : bump.to.c > bump.from.c;
  return {
    die: { ...bump.die },
    segments: [
      {
        from: bump.from,
        to: bump.to,
        goingRight,
        wrapped: bump.wrapped,
        ricocheted: bump.ricocheted,
        startMs,
        endMs: startMs + durationMs,
      },
    ],
  };
}

export function buildAnimationPlan(
  prev: GameState,
  next: GameState,
): BoardAnimationPlan | null {
  if (prev === next) return null;
  if (next.history.length === 0) return null;
  if (next.history.length < prev.history.length) return null;
  if (next.winReason === "resign" && prev.winReason === null) return null;

  // Case 1: Manual tied absorption choice
  if (
    next.history.length === prev.history.length &&
    prev.pendingAbsorption !== null
  ) {
    const player = prev.pendingAbsorption.player;
    const diffs = collectIncreasedDice(
      prev.board,
      next.board,
      player,
      new Set(),
    );
    if (diffs.length === 0) return null;

    const absorptions: AbsorptionEffect[] = diffs.map((d, idx) => {
      const startMs = idx * 65;
      return {
        ...d,
        startMs,
        endMs: startMs + 460,
      };
    });
    const maxEnd = Math.max(...absorptions.map((a) => a.endMs));
    return {
      kind: "absorb",
      player,
      absorptions,
      totalMs: maxEnd + 40,
      hiddenCoords: absorptions.map((a) => coordKey(a.coord)),
    };
  }

  // Case 2: Standard turn action
  if (next.history.length !== prev.history.length + 1) {
    return null;
  }

  const last = next.history[next.history.length - 1];

  // 2A: Pip shift (exchange)
  if (last.action.type === "exchange") {
    const { from, to, amount } = last.action;
    const prevFrom = prev.board[from.r]?.[from.c];
    const prevTo = prev.board[to.r]?.[to.c];
    const nextFrom = next.board[from.r]?.[from.c];
    const nextTo = next.board[to.r]?.[to.c];
    if (!prevFrom || !prevTo || !nextFrom || !nextTo) return null;

    const neighbor = getNeighbors(from).find((n) => sameCoord(n.coord, to));
    const wrapped = neighbor?.wrapped ?? false;
    const goingRight = neighbor
      ? neighbor.dir === DIR_E ||
        neighbor.dir === DIR_NE ||
        neighbor.dir === DIR_SE
      : false;

    const orbStartMs = 110;
    const orbStaggerMs = 85;
    const orbFlightMs = 340;
    const totalMs =
      orbStartMs + (amount - 1) * orbStaggerMs + orbFlightMs + 220;

    return {
      kind: "exchange",
      player: last.player,
      from,
      to,
      amount,
      fromBefore: prevFrom.value,
      fromAfter: nextFrom.value,
      toBefore: prevTo.value,
      toAfter: nextTo.value,
      wrapped,
      goingRight,
      orbStartMs,
      orbStaggerMs,
      orbFlightMs,
      totalMs,
      hiddenCoords: [coordKey(from), coordKey(to)],
    };
  }

  // 2B: Slide / push / capture / Split Core move
  if (last.action.type === "move" && next.lastMovePreview) {
    const preview = next.lastMovePreview;
    const moverDie = prev.board[preview.from.r]?.[preview.from.c];
    if (!moverDie) return null;

    const stepCount = Math.max(1, preview.path.length);
    const stepMs = Math.max(95, Math.min(180, Math.round(560 / stepCount)));

    const segments: AnimSegment[] = [];
    let curCoord = preview.from;
    let cursorMs = 0;
    for (const step of preview.path) {
      const goingRight =
        step.dir === DIR_E || step.dir === DIR_NE || step.dir === DIR_SE;
      segments.push({
        from: curCoord,
        to: step.coord,
        goingRight,
        wrapped: step.wrapped,
        ricocheted: step.ricocheted,
        startMs: cursorMs,
        endMs: cursorMs + stepMs,
      });
      curCoord = step.coord;
      cursorMs += stepMs;
    }

    const tSlideEnd = cursorMs;
    const mover: DieMoveTrack = {
      die: { ...moverDie },
      segments,
    };

    const splitExits: DieMoveTrack[] = [];
    const bumps: DieMoveTrack[] = [];
    let splitFlash: ChamberFlashEffect | undefined;
    let tLeftEnd = tSlideEnd;
    let tRightEnd = tSlideEnd;

    const bumpStaggerMs = 75;
    const bumpDurationMs = 165;
    const bumpEndByKey = new Map<string, number>();

    if (preview.chamberSplit) {
      const cs = preview.chamberSplit;
      splitFlash = {
        coord: CHAMBER,
        originalValue: moverDie.value,
        leftValue: cs.leftValue,
        rightValue: cs.rightValue,
        didSplit: cs.didSplit,
        startMs: tSlideEnd,
        endMs: tSlideEnd + 160,
      };

      const tLeftStart = tSlideEnd + 100;
      tLeftEnd = tLeftStart + 210;
      splitExits.push({
        die: { owner: moverDie.owner, value: cs.leftValue },
        splitLabel: cs.didSplit ? "L" : undefined,
        segments: [
          {
            from: CHAMBER,
            to: cs.leftCoord,
            goingRight: cs.leftCoord.c > CHAMBER.c,
            wrapped: false,
            ricocheted: false,
            startMs: tLeftStart,
            endMs: tLeftEnd,
          },
        ],
      });

      if (cs.didSplit && cs.rightCoord && cs.rightValue !== undefined) {
        const tRightStart = tLeftStart + 35;
        tRightEnd = tRightStart + 210;
        splitExits.push({
          die: { owner: moverDie.owner, value: cs.rightValue },
          splitLabel: "R",
          segments: [
            {
              from: CHAMBER,
              to: cs.rightCoord,
              goingRight: cs.rightCoord.c > CHAMBER.c,
              wrapped: false,
              ricocheted: false,
              startMs: tRightStart,
              endMs: tRightEnd,
            },
          ],
        });
      }

      // Separate left-exit bump chain from right-exit bump chain
      const leftBumps: BumpEffect[] = [];
      const rightBumps: BumpEffect[] = [];
      let expectedFrom: Coord = cs.leftCoord;
      let matchingLeft = true;
      for (const b of preview.bumps) {
        if (matchingLeft && sameCoord(b.from, expectedFrom)) {
          leftBumps.push(b);
          expectedFrom = b.to;
        } else {
          matchingLeft = false;
          rightBumps.push(b);
        }
      }

      leftBumps.forEach((b, i) => {
        const start = tLeftEnd + i * bumpStaggerMs;
        const track = makeBumpTrack(b, start, bumpDurationMs);
        bumps.push(track);
        if (b.captured) {
          bumpEndByKey.set(coordKey(b.to), start + bumpDurationMs);
        }
      });

      rightBumps.forEach((b, i) => {
        const start = tRightEnd + i * bumpStaggerMs;
        const track = makeBumpTrack(b, start, bumpDurationMs);
        bumps.push(track);
        if (b.captured) {
          bumpEndByKey.set(coordKey(b.to), start + bumpDurationMs);
        }
      });
    } else {
      preview.bumps.forEach((b, i) => {
        const start = tSlideEnd + i * bumpStaggerMs;
        const track = makeBumpTrack(b, start, bumpDurationMs);
        bumps.push(track);
        if (b.captured) {
          bumpEndByKey.set(coordKey(b.to), start + bumpDurationMs);
        }
      });
    }

    const captures: CaptureEffect[] = preview.captures.map((cap) => {
      const capKey = coordKey(cap.coord);
      let triggerMs = tSlideEnd;
      if (bumpEndByKey.has(capKey)) {
        triggerMs = bumpEndByKey.get(capKey)!;
      } else if (
        preview.chamberSplit &&
        sameCoord(preview.chamberSplit.leftCoord, cap.coord)
      ) {
        triggerMs = tLeftEnd;
      } else if (
        preview.chamberSplit?.rightCoord &&
        sameCoord(preview.chamberSplit.rightCoord, cap.coord)
      ) {
        triggerMs = tRightEnd;
      }
      return {
        coord: cap.coord,
        die: { ...cap.die },
        triggerMs,
        endMs: triggerMs + 220,
      };
    });

    const captureKeys = new Set(captures.map((c) => coordKey(c.coord)));
    const maxCaptureEndMs =
      captures.length > 0
        ? Math.max(...captures.map((c) => c.endMs))
        : tSlideEnd;

    const defender = opponentOf(moverDie.owner);
    const absDiffs = collectIncreasedDice(
      prev.board,
      next.board,
      defender,
      captureKeys,
    );
    const absorptions: AbsorptionEffect[] = absDiffs.map((d, idx) => {
      const startMs = maxCaptureEndMs + 30 + idx * 55;
      return {
        ...d,
        startMs,
        endMs: startMs + 430,
      };
    });

    const hiddenSet = new Set<string>();
    hiddenSet.add(coordKey(preview.from));
    if (!sameCoord(preview.to, CHAMBER)) {
      hiddenSet.add(coordKey(preview.to));
    }
    for (const b of preview.bumps) {
      hiddenSet.add(coordKey(b.from));
      hiddenSet.add(coordKey(b.to));
    }
    if (preview.chamberSplit) {
      hiddenSet.add(coordKey(preview.chamberSplit.leftCoord));
      if (preview.chamberSplit.rightCoord) {
        hiddenSet.add(coordKey(preview.chamberSplit.rightCoord));
      }
    }
    for (const cap of captures) {
      hiddenSet.add(coordKey(cap.coord));
    }
    for (const abs of absorptions) {
      hiddenSet.add(coordKey(abs.coord));
    }

    let maxEnd = tSlideEnd;
    if (splitFlash) maxEnd = Math.max(maxEnd, splitFlash.endMs);
    for (const ex of splitExits) {
      for (const s of ex.segments) maxEnd = Math.max(maxEnd, s.endMs);
    }
    for (const b of bumps) {
      for (const s of b.segments) maxEnd = Math.max(maxEnd, s.endMs);
    }
    for (const c of captures) maxEnd = Math.max(maxEnd, c.endMs);
    for (const a of absorptions) maxEnd = Math.max(maxEnd, a.endMs);

    return {
      kind: "move",
      player: last.player,
      moveKind: preview.kind,
      mover,
      splitFlash,
      splitExits,
      bumps,
      captures,
      absorptions,
      totalMs: maxEnd + 70,
      hiddenCoords: Array.from(hiddenSet),
    };
  }

  return null;
}
