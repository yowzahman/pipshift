import { coordToLabel } from "../engine/board";
import { PLAYER_NAMES } from "../engine/brand";
import type { RoomPlayers, Seat } from "../engine/protocol";
import { getLegalMovesForDie } from "../engine/rules";
import type {
  Difficulty,
  GameAction,
  GameState,
  MovePreview,
  Player,
} from "../engine/types";

export type DisplayMode = "ai" | "local" | "online";

export function resolvePlayerName(
  player: Player,
  mode: DisplayMode,
  onlinePlayers: RoomPlayers | null,
): string {
  if (mode === "online" && onlinePlayers) {
    const trimmed = onlinePlayers[player].name.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return PLAYER_NAMES[player];
}

export function formatPlayerStripName(
  player: Player,
  mode: DisplayMode,
  difficulty: Difficulty,
  onlinePlayers: RoomPlayers | null,
  onlineSeat: Seat,
): string {
  if (mode === "online") {
    if (player === 2 && onlinePlayers?.[2]?.joined === false) {
      return "Waiting for player";
    }
    const name = resolvePlayerName(player, mode, onlinePlayers);
    return onlineSeat === player ? `${name} (You)` : name;
  }
  if (mode === "ai") {
    return player === 1
      ? `${PLAYER_NAMES[1]} (You)`
      : `${PLAYER_NAMES[2]} (AI · ${difficulty[0].toUpperCase()}${difficulty.slice(1)})`;
  }
  return PLAYER_NAMES[player];
}

export function localizePlayerNamesInText(
  text: string,
  playerNames: Record<Player, string>,
): string {
  return text.replace(/\b(Tangerine|Violet)\b/g, (match) =>
    match === PLAYER_NAMES[1] ? playerNames[1] : playerNames[2],
  );
}

export function describeActionForConfirm(
  state: GameState,
  action: GameAction,
  playerNames: Record<Player, string>,
  previewHint?: MovePreview | null,
): { title: string; summary: string; detail: string } {
  if (action.type === "move") {
    const die = state.board[action.from.r]?.[action.from.c];
    const preview =
      previewHint ??
      getLegalMovesForDie(state, action.from).find((m) => m.dir === action.dir) ??
      null;
    const summary = `Slide ${die?.value ?? ""} from ${coordToLabel(action.from)} → ${preview ? coordToLabel(preview.to) : "?"}`;

    const formatCaptures = (p: MovePreview): string =>
      p.captures
        .map(
          (c) =>
            `${playerNames[c.die.owner]}'s ${c.die.value} at ${coordToLabel(c.coord)}`,
        )
        .join(", ");

    let title = "Confirm slide";
    let detail: string;
    if (preview?.chamberSplit) {
      title = "Confirm core split";
      const { didSplit, leftCoord, leftValue, rightCoord, rightValue } =
        preview.chamberSplit;
      if (didSplit && rightCoord && rightValue) {
        detail = `Splits in E5 into ${leftValue} at ${coordToLabel(leftCoord)} and ${rightValue} at ${coordToLabel(rightCoord)}`;
      } else {
        detail = `Exits Split Core E5 unchanged (${leftValue} to ${coordToLabel(leftCoord)})`;
      }
      if (preview.captures.length > 0) {
        detail += `, capturing ${formatCaptures(preview)}`;
      }
      detail += ".";
    } else if (preview && preview.captures.length > 0) {
      title = "Confirm capture";
      const capList = formatCaptures(preview);
      if (preview.bumps.length > 0) {
        detail = `Pushes ${preview.bumps.length} ${preview.bumps.length === 1 ? "die" : "dice"} and captures ${capList}.`;
      } else {
        detail = `Captures ${capList}.`;
      }
    } else if (preview && preview.bumps.length > 0) {
      title = "Confirm push";
      detail = `Pushes ${preview.bumps.length} friendly ${preview.bumps.length === 1 ? "die" : "dice"} along the path.`;
    } else {
      detail = "Exact slide to an empty hex";
      if (preview?.path.some((s) => s.wrapped)) detail += " (wraps edge)";
      if (preview?.path.some((s) => s.ricocheted)) detail += " (rail bounce)";
      detail += ".";
    }
    return { title, summary, detail };
  }

  if (action.type === "exchange") {
    const fromDie = state.board[action.from.r]?.[action.from.c];
    const toDie = state.board[action.to.r]?.[action.to.c];
    const fromLbl = coordToLabel(action.from);
    const toLbl = coordToLabel(action.to);
    const summary = `Shift ${action.amount} pip${action.amount === 1 ? "" : "s"}: ${fromLbl} → ${toLbl}`;
    const detail =
      fromDie && toDie
        ? `${fromLbl} becomes ${fromDie.value - action.amount} (was ${fromDie.value}); ${toLbl} becomes ${toDie.value + action.amount} (was ${toDie.value}).`
        : "Transfers pips between adjacent friendly dice.";
    return { title: "Confirm pip shift", summary, detail };
  }

  const pending = state.pendingAbsorption;
  const target = state.board[action.coord.r]?.[action.coord.c];
  const add =
    target && pending ? Math.min(6 - target.value, pending.remaining) : 0;
  const targetLbl = coordToLabel(action.coord);
  return {
    title: "Confirm pip boost",
    summary: `Add ${add} captured pip${add === 1 ? "" : "s"} to ${targetLbl}`,
    detail: target
      ? `${targetLbl} changes from ${target.value} → ${target.value + add}.`
      : "Adds captured pips to the selected die.",
  };
}
