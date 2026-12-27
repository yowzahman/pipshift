import { chooseAiAction } from "../engine/ai";
import { BOARD_SIZE, coordKey, coordToLabel, sameCoord } from "../engine/board";
import { BRAND_NAME, PLAYER_NAMES } from "../engine/brand";
import {
  advanceClockOnAction,
  createClockState,
  detectClockFlag,
  formatClockMs,
  getEffectiveClockMs,
  isClockPresetId,
  pauseClockState,
  resumeClockState,
  type ClockPresetId,
  type ClockState,
} from "../engine/clock";
import type { RematchVotes, RoomPlayers, Seat, ServerMessage } from "../engine/protocol";
import {
  applyAction,
  createInitialState,
  getLegalExchangesForDie,
  getLegalMovesForDie,
  getPlayerStats,
  getPreviewExchangesForDie,
  getPreviewMovesForDie,
  timeoutGame,
} from "../engine/rules";
import type {
  Coord,
  Difficulty,
  ExchangeAction,
  GameAction,
  GameState,
  MovePreview,
  Player,
} from "../engine/types";
import { buildAnimationPlan, hasBoardChanged } from "./animation-plan";
import { playBoardAnimation, type ActiveAnimationHandle } from "./animator";
import {
  clearAutoSaveCookie,
  loadAutoSaveCookie,
  saveAutoSaveCookie,
  type UndoEntry,
} from "./autosave";
import {
  renderHexBoard,
  updateBoardHoverPreview,
  type BoardConfirmOverlay,
} from "./board-svg";
import {
  OnlineRoomClient,
  checkOnlineRoomExists,
  clearSavedRoomToken,
  createOnlineRoom,
  getSavedRoomToken,
} from "./online";
import { attachPipShiftDrag, type DragControllerHandle } from "./pip-shift-drag";
import {
  describeActionForConfirm,
  formatPlayerStripName,
  localizePlayerNamesInText,
  resolvePlayerName,
} from "./player-labels";
import { SoundEffects } from "./sound";

type AppMode = "ai" | "local" | "online";

const ANIMATE_STORAGE_KEY = "pipshift_animate";
const BOARD_SIZE_STORAGE_KEY = "pipshift_board_size";
const CONFIRM_MOVE_STORAGE_KEY = "pipshift_confirm_move";
const CLOCK_PRESET_STORAGE_KEY = "pipshift_clock_preset";
const LOCAL_CLOCK_STORAGE_KEY = "pipshift_local_clock_v1";
const BOARD_SIZE_MIN = 55;
const BOARD_SIZE_MAX = 130;
const BOARD_SIZE_DEFAULT = 100;
const sound = new SoundEffects();

type PendingConfirmItem =
  | { kind: "game"; action: GameAction; stateRef: GameState }
  | { kind: "resign"; stateRef: GameState };

let mode: AppMode = "ai";
let difficulty: Difficulty = "medium";
let state: GameState = createInitialState(1);
let undoStack: UndoEntry[] = [];
let actionLog: GameAction[] = [];
let baseSnapshotMode = false;
let selectedCoord: Coord | null = null;
let legalMoves: MovePreview[] = [];
let legalExchanges: ExchangeAction[] = [];
let hoveredPreview: MovePreview | null = null;
let pinnedPreview: MovePreview | null = null;
let flipped = false;
let animationsEnabled = true;
let confirmMovesEnabled = false;
let boardSizePercent = BOARD_SIZE_DEFAULT;
let activeAnimation: ActiveAnimationHandle | null = null;
let activeDrag: DragControllerHandle | null = null;
let currentBoardSvg: SVGSVGElement | null = null;
let pendingPipShiftActions: ExchangeAction[] = [];
let pipShiftFromCoord: Coord | null = null;
let pipShiftGroups = new Map<string, ExchangeAction[]>();
let pipShiftSelectedTargetKey: string | null = null;
let pendingConfirmAction: PendingConfirmItem | null = null;
let pendingConfirmTimer: number | null = null;
let confirmBoardOverlay: BoardConfirmOverlay | null = null;
let pendingPromptTimer: number | null = null;
let aiTimer: number | null = null;
let lastGameOverTurnKey = "";

// Chess clock state
let selectedClockPreset: ClockPresetId = "off";
let localClock: ClockState | null = null;
let localClockPaused = false;
let onlineClock: ClockState | null = null;
let onlineClockOffsetMs = 0;
let onlineTimeoutClaimedKey = "";
let clockIntervalId: number | null = null;

// Online session state
let roomClient: OnlineRoomClient | null = null;
let onlineRoomCode: string | null = null;
let onlineSeat: Seat = 0;
let onlinePlayers: RoomPlayers | null = null;
let onlineRematch: RematchVotes = { 1: false, 2: false };
let onlineConnStatus: "idle" | "connecting" | "open" | "closed" = "idle";
let onlineError = "";

// DOM references
const byId = <T>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as unknown as T;
};

const appShell = document.querySelector<HTMLDivElement>(".app-shell")!;
const topbarEl = document.querySelector<HTMLElement>(".topbar")!;
const boardPlateEl = document.querySelector<HTMLDivElement>(".board-plate")!;
const edgeNoteTop = document.querySelector<HTMLDivElement>(".edge-note-top");
const edgeNoteBottom = document.querySelector<HTMLDivElement>(".edge-note-bottom");
const brandTitle = byId<HTMLHeadingElement>("brand-title");
const difficultyGroup = byId<HTMLDivElement>("difficulty-group");
const boardContainer = byId<HTMLDivElement>("board-container");
const statusHeading = byId<HTMLHeadingElement>("status-heading");
const statusText = byId<HTMLParagraphElement>("status-text");
const btnNewGame = byId<HTMLButtonElement>("btn-new-game");
const btnRules = byId<HTMLButtonElement>("btn-rules");
const btnAnimate = byId<HTMLButtonElement>("btn-animate");
const btnSound = byId<HTMLButtonElement>("btn-sound");
const btnUndo = byId<HTMLButtonElement>("btn-undo");
const btnFlip = byId<HTMLButtonElement>("btn-flip");
const btnResign = byId<HTMLButtonElement>("btn-resign");
const confirmMoveToggle = byId<HTMLInputElement>("confirm-move-toggle");
const clockSelect = byId<HTMLSelectElement>("clock-select");
const onlineClockSelect = byId<HTMLSelectElement>("online-clock-select");
const btnClockPause = byId<HTMLButtonElement>("btn-clock-pause");
const boardSizeSlider = byId<HTMLInputElement>("board-size-slider");
const boardSizeValue = byId<HTMLSpanElement>("board-size-value");
const btnBoardSizeFit = byId<HTMLButtonElement>("btn-board-size-fit");
const selectionPanel = byId<HTMLElement>("selection-panel");
const selectionHeading = byId<HTMLHeadingElement>("selection-heading");
const selectionText = byId<HTMLParagraphElement>("selection-text");
const exchangeList = byId<HTMLDivElement>("exchange-list");
const absorptionPanel = byId<HTMLElement>("absorption-panel");
const absorptionText = byId<HTMLParagraphElement>("absorption-text");
const historyList = byId<HTMLOListElement>("history-list");

const onlinePanel = byId<HTMLElement>("online-panel");
const onlineLobby = byId<HTMLDivElement>("online-lobby");
const onlineActive = byId<HTMLDivElement>("online-active");
const playerNameInput = byId<HTMLInputElement>("player-name-input");
const btnCreateRoom = byId<HTMLButtonElement>("btn-create-room");
const joinRoomForm = byId<HTMLFormElement>("join-room-form");
const joinCodeInput = byId<HTMLInputElement>("join-code-input");
const roomCodeDisplay = byId<HTMLDivElement>("room-code-display");
const btnCopyLink = byId<HTMLButtonElement>("btn-copy-link");
const presenceList = byId<HTMLDivElement>("presence-list");
const onlineStatusNote = byId<HTMLParagraphElement>("online-status-note");
const btnLeaveRoom = byId<HTMLButtonElement>("btn-leave-room");
const onlineErrorEl = byId<HTMLParagraphElement>("online-error");

const stripTop = byId<HTMLDivElement>("strip-top");
const stripBottom = byId<HTMLDivElement>("strip-bottom");
const nameTop = byId<HTMLSpanElement>("name-top");
const nameBottom = byId<HTMLSpanElement>("name-bottom");
const turnTop = byId<HTMLSpanElement>("turn-top");
const turnBottom = byId<HTMLSpanElement>("turn-bottom");
const countTop = byId<HTMLSpanElement>("count-top");
const countBottom = byId<HTMLSpanElement>("count-bottom");
const reserveTop = byId<HTMLSpanElement>("reserve-top");
const reserveBottom = byId<HTMLSpanElement>("reserve-bottom");
const sumTop = byId<HTMLSpanElement>("sum-top");
const sumBottom = byId<HTMLSpanElement>("sum-bottom");
const clockTop = byId<HTMLSpanElement>("clock-top");
const clockBottom = byId<HTMLSpanElement>("clock-bottom");

const rulesDialog = byId<HTMLDialogElement>("rules-dialog");
const gameoverDialog = byId<HTMLDialogElement>("gameover-dialog");
const gameoverTitle = byId<HTMLHeadingElement>("gameover-title");
const gameoverMessage = byId<HTMLParagraphElement>("gameover-message");
const btnPlayAgain = byId<HTMLButtonElement>("btn-play-again");

const pipShiftDialog = byId<HTMLDialogElement>("pipshift-dialog");
const pipShiftTitle = byId<HTMLHeadingElement>("pipshift-title");
const pipShiftReceivers = byId<HTMLDivElement>("pipshift-receivers");
const pipShiftPair = byId<HTMLDivElement>("pipshift-pair");
const pipShiftOptions = byId<HTMLDivElement>("pipshift-options");

const confirmMoveDialog = byId<HTMLDialogElement>("confirm-move-dialog");
const confirmMoveTitle = byId<HTMLHeadingElement>("confirm-move-title");
const confirmMoveSummary = byId<HTMLParagraphElement>("confirm-move-summary");
const confirmMoveDetail = byId<HTMLParagraphElement>("confirm-move-detail");
const btnConfirmSubmit = byId<HTMLButtonElement>("btn-confirm-submit");

function initBrandAndFallbacks(): void {
  brandTitle.textContent = BRAND_NAME;
  document.title = `${BRAND_NAME} - Cylindrical Hex Dice Strategy`;

  // Modern Web Guidance fallback for browsers lacking Invoker Commands
  if (!("commandForElement" in HTMLButtonElement.prototype)) {
    btnRules.addEventListener("click", () => rulesDialog.showModal());
  }

  // Modern Web Guidance fallback for browsers lacking <dialog closedby="any">
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e: PointerEvent, dialog: HTMLDialogElement) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    for (const dialog of document.querySelectorAll<HTMLDialogElement>(
      'dialog[closedby="any"]',
    )) {
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  for (const dialog of [rulesDialog, gameoverDialog, pipShiftDialog]) {
    dialog.addEventListener("close", () => {
      dialog.returnValue = "";
      if (dialog === pipShiftDialog) {
        pendingPipShiftActions = [];
        pipShiftFromCoord = null;
        pipShiftGroups.clear();
        pipShiftSelectedTargetKey = null;
      }
    });
  }

  confirmMoveDialog.addEventListener("close", () => {
    const confirmed = confirmMoveDialog.returnValue === "confirm";
    confirmMoveDialog.returnValue = "";
    const pending = pendingConfirmAction;
    pendingConfirmAction = null;
    confirmBoardOverlay = null;
    if (
      confirmed &&
      pending &&
      state === pending.stateRef &&
      activeAnimation === null
    ) {
      if (pending.kind === "resign") {
        if (mode === "online" && roomClient) {
          roomClient.sendResign();
        }
      } else {
        commitAction(pending.action);
      }
    } else {
      hoveredPreview = null;
      if (currentBoardSvg) {
        updateBoardHoverPreview(
          currentBoardSvg,
          state,
          activeHoverPreview(),
          flipped,
          false,
          null,
        );
      }
    }
  });

  pipShiftDialog.addEventListener("keydown", (e) => {
    if (!pipShiftDialog.open) return;
    if (!/^[1-5]$/.test(e.key)) return;
    const amount = Number(e.key);
    const match = pendingPipShiftActions.find((ex) => ex.amount === amount);
    if (!match) return;
    e.preventDefault();
    closePipShiftDialog();
    requestAction(match, null, true);
  });

  try {
    const savedName = localStorage.getItem("pipshift_player_name");
    if (savedName) playerNameInput.value = savedName;
    animationsEnabled = localStorage.getItem(ANIMATE_STORAGE_KEY) !== "0";
    confirmMovesEnabled = localStorage.getItem(CONFIRM_MOVE_STORAGE_KEY) === "1";
    const savedClockPreset = localStorage.getItem(CLOCK_PRESET_STORAGE_KEY);
    if (isClockPresetId(savedClockPreset)) {
      selectedClockPreset = savedClockPreset;
    }
    const savedSize = localStorage.getItem(BOARD_SIZE_STORAGE_KEY);
    if (savedSize !== null) {
      const parsed = Number(savedSize);
      if (Number.isFinite(parsed)) {
        boardSizePercent = clampBoardSize(parsed);
      }
    }
  } catch {
    // Ignore storage errors.
  }
  clockSelect.value = selectedClockPreset;
  onlineClockSelect.value = selectedClockPreset;
  confirmMoveToggle.checked = confirmMovesEnabled;
  confirmMoveToggle.addEventListener("change", () => {
    confirmMovesEnabled = confirmMoveToggle.checked;
    try {
      localStorage.setItem(
        CONFIRM_MOVE_STORAGE_KEY,
        confirmMovesEnabled ? "1" : "0",
      );
    } catch {
      // Ignore storage errors.
    }
  });
  syncAnimateButton();
  applyBoardSize(boardSizePercent, false);
  syncBoardChromeHeight();
  window.addEventListener("resize", syncBoardChromeHeight);
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => syncBoardChromeHeight());
    for (const target of [
      topbarEl,
      stripTop,
      stripBottom,
      edgeNoteTop,
      edgeNoteBottom,
    ]) {
      if (target) ro.observe(target);
    }
  }
}

function clampBoardSize(raw: number): number {
  const rounded = Math.round(raw / 5) * 5;
  return Math.max(BOARD_SIZE_MIN, Math.min(BOARD_SIZE_MAX, rounded));
}

function applyBoardSize(percent: number, persist: boolean): void {
  boardSizePercent = clampBoardSize(percent);
  appShell.style.setProperty("--board-scale", String(boardSizePercent / 100));
  boardSizeSlider.value = String(boardSizePercent);
  boardSizeSlider.style.setProperty("--attr-min", String(BOARD_SIZE_MIN));
  boardSizeSlider.style.setProperty("--attr-max", String(BOARD_SIZE_MAX));
  boardSizeSlider.style.setProperty("--control-value", String(boardSizePercent));
  const isFit = boardSizePercent === BOARD_SIZE_DEFAULT;
  boardSizeValue.textContent = isFit ? "Fit (100%)" : `${boardSizePercent}%`;
  boardSizeSlider.setAttribute(
    "aria-valuetext",
    isFit ? "Fit screen (100%)" : `${boardSizePercent}% of screen fit`,
  );
  btnBoardSizeFit.disabled = isFit;
  if (persist) {
    try {
      localStorage.setItem(BOARD_SIZE_STORAGE_KEY, String(boardSizePercent));
    } catch {
      // Ignore storage errors.
    }
  }
}

function syncBoardChromeHeight(): void {
  if (window.innerWidth <= 980) return;
  const shellStyle = getComputedStyle(appShell);
  const topbarStyle = getComputedStyle(topbarEl);
  const plateStyle = getComputedStyle(boardPlateEl);
  const shellPad =
    parseFloat(shellStyle.paddingTop) + parseFloat(shellStyle.paddingBottom);
  const topbarH =
    topbarEl.getBoundingClientRect().height +
    parseFloat(topbarStyle.marginBottom);
  const stripsH =
    stripTop.getBoundingClientRect().height +
    stripBottom.getBoundingClientRect().height;
  const plateChrome =
    parseFloat(plateStyle.paddingTop) +
    parseFloat(plateStyle.paddingBottom) +
    parseFloat(plateStyle.borderTopWidth) +
    parseFloat(plateStyle.borderBottomWidth);
  const notesH =
    (edgeNoteTop?.getBoundingClientRect().height ?? 0) +
    (edgeNoteBottom?.getBoundingClientRect().height ?? 0);
  // boardColumn gaps (2 * 8 = 16) + plate internal gaps (2 * 4 = 8) + 4px safety buffer
  const chrome = shellPad + topbarH + stripsH + 16 + plateChrome + notesH + 8 + 4;
  if (chrome > 100) {
    appShell.style.setProperty("--board-chrome-h", `${Math.ceil(chrome)}px`);
  }
}

function syncAnimateButton(): void {
  btnAnimate.setAttribute("aria-pressed", String(animationsEnabled));
  btnAnimate.textContent = animationsEnabled ? "Animate on" : "Animate off";
}

function abortAnimation(): void {
  if (activeAnimation) {
    const anim = activeAnimation;
    activeAnimation = null;
    anim.abort();
  }
}

function flushAnimation(): void {
  if (activeAnimation) {
    const anim = activeAnimation;
    activeAnimation = null;
    anim.flush();
  }
}

function activeActor(): Player {
  return state.pendingAbsorption
    ? state.pendingAbsorption.player
    : state.currentPlayer;
}

function playerName(player: Player): string {
  return resolvePlayerName(player, mode, onlinePlayers);
}

function currentPlayerNames(): Record<Player, string> {
  return { 1: playerName(1), 2: playerName(2) };
}

function activeHoverPreview(): MovePreview | null {
  return hoveredPreview ?? pinnedPreview;
}

function isWaitingForSeat2(): boolean {
  return (
    mode === "online" &&
    onlineRoomCode !== null &&
    onlinePlayers?.[2]?.joined === false
  );
}

function getInteractivePlayer(): Player | null {
  if (state.winner !== null) return null;
  const actor = activeActor();

  if (mode === "ai") {
    return actor === 1 ? 1 : null;
  }
  if (mode === "local") {
    return actor;
  }
  if (mode === "online") {
    if (!onlineRoomCode || onlineConnStatus !== "open") return null;
    if (isWaitingForSeat2()) return null;
    if (onlineSeat !== 1 && onlineSeat !== 2) return null;
    return onlineSeat === actor ? actor : null;
  }
  return null;
}

function isOnlineInspectMode(): boolean {
  return (
    mode === "online" &&
    onlineRoomCode !== null &&
    state.winner === null &&
    getInteractivePlayer() === null
  );
}

function clearSelection(): void {
  selectedCoord = null;
  legalMoves = [];
  legalExchanges = [];
  hoveredPreview = null;
  pinnedPreview = null;
}

function cancelAiTimer(): void {
  if (aiTimer !== null) {
    window.clearTimeout(aiTimer);
    aiTimer = null;
  }
}

function playFeedbackForStateChange(prev: GameState, next: GameState): void {
  if (next.winner !== null && prev.winner === null) {
    sound.play("win");
    return;
  }
  if (next.history.length > prev.history.length) {
    const last = next.history[next.history.length - 1];
    if (last.action.type === "exchange") {
      sound.play("exchange");
    } else if (next.lastMovePreview?.kind === "chamber") {
      sound.play("split");
    } else if (next.lastMovePreview && next.lastMovePreview.captures.length > 0) {
      sound.play("capture");
    } else if (next.lastMovePreview && next.lastMovePreview.bumps.length > 0) {
      sound.play("bump");
    } else {
      sound.play("move");
    }
  } else if (prev.pendingAbsorption && !next.pendingAbsorption) {
    sound.play("select");
  }
}

function activeClockState(): ClockState | null {
  return mode === "online" ? onlineClock : localClock;
}

function clockNowMs(): number {
  return mode === "online" ? Date.now() + onlineClockOffsetMs : Date.now();
}

function saveLocalClock(): void {
  try {
    if (localClock === null) {
      localStorage.removeItem(LOCAL_CLOCK_STORAGE_KEY);
    } else {
      const snapshot = localClockPaused
        ? localClock
        : {
            ...localClock,
            remainingMs: getEffectiveClockMs(localClock, Date.now()),
            lastTickAt: Date.now(),
          };
      localStorage.setItem(
        LOCAL_CLOCK_STORAGE_KEY,
        JSON.stringify({ clock: snapshot, paused: localClockPaused }),
      );
    }
  } catch {
    // Ignore storage errors.
  }
}

function loadLocalClock(): void {
  localClock = null;
  localClockPaused = false;
  try {
    const raw = localStorage.getItem(LOCAL_CLOCK_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      clock?: Partial<ClockState>;
      paused?: boolean;
    };
    const c = parsed?.clock;
    const rawPreset: unknown = c?.presetId;
    if (
      !c ||
      !isClockPresetId(rawPreset) ||
      rawPreset === "off" ||
      typeof c.initialMs !== "number" ||
      typeof c.incrementMs !== "number" ||
      !c.remainingMs ||
      typeof c.remainingMs[1] !== "number" ||
      typeof c.remainingMs[2] !== "number"
    ) {
      return;
    }
    selectedClockPreset = rawPreset;
    localClockPaused = parsed.paused === true;
    const pausedOrDone = localClockPaused || state.winner !== null;
    localClock = {
      presetId: rawPreset,
      initialMs: c.initialMs,
      incrementMs: c.incrementMs,
      remainingMs: {
        1: Math.max(0, c.remainingMs[1]),
        2: Math.max(0, c.remainingMs[2]),
      },
      activePlayer: state.winner === null ? activeActor() : null,
      lastTickAt: pausedOrDone ? null : Date.now(),
    };
  } catch {
    // Ignore corrupt clock storage.
  }
}

function stopClockInterval(): void {
  if (clockIntervalId !== null) {
    window.clearInterval(clockIntervalId);
    clockIntervalId = null;
  }
}

function syncClockInterval(): void {
  const clock = activeClockState();
  const shouldTick =
    clock !== null &&
    state.winner === null &&
    clock.activePlayer !== null &&
    clock.lastTickAt !== null;
  if (shouldTick && clockIntervalId === null) {
    clockIntervalId = window.setInterval(tickClock, 100);
  } else if (!shouldTick && clockIntervalId !== null) {
    stopClockInterval();
  }
}

function renderClocks(): void {
  const clock = activeClockState();
  if (mode === "online") {
    clockSelect.disabled = true;
    clockSelect.value = onlineClock?.presetId ?? "off";
    btnClockPause.hidden = true;
  } else {
    clockSelect.disabled = false;
    clockSelect.value = selectedClockPreset;
    btnClockPause.hidden = localClock === null || state.winner !== null;
    btnClockPause.textContent = localClockPaused ? "Resume" : "Pause";
    btnClockPause.setAttribute("aria-pressed", String(localClockPaused));
  }

  const topPlayer: Player = flipped ? 1 : 2;
  const bottomPlayer: Player = flipped ? 2 : 1;

  if (!clock) {
    clockTop.hidden = true;
    clockBottom.hidden = true;
    syncClockInterval();
    return;
  }

  const eff = getEffectiveClockMs(clock, clockNowMs());
  const applyBadge = (el: HTMLSpanElement, player: Player) => {
    const ms = eff[player];
    const isRunning =
      state.winner === null &&
      clock.activePlayer === player &&
      clock.lastTickAt !== null;
    const isPaused =
      state.winner === null &&
      ((mode === "online" && isWaitingForSeat2()) ||
        (mode !== "online" && localClockPaused) ||
        (clock.activePlayer === player && clock.lastTickAt === null));
    el.hidden = false;
    el.textContent = formatClockMs(ms);
    el.classList.toggle("is-running", isRunning);
    el.classList.toggle("is-paused", isPaused && !isRunning);
    el.classList.toggle("is-low", ms > 10_000 && ms <= 30_000);
    el.classList.toggle("is-critical", ms <= 10_000);
    el.setAttribute(
      "aria-label",
      `${playerName(player)} clock: ${formatClockMs(ms)}${isRunning ? ", running" : isPaused ? ", paused" : ""}`,
    );
  };

  applyBadge(clockTop, topPlayer);
  applyBadge(clockBottom, bottomPlayer);
  syncClockInterval();
}

function triggerLocalTimeout(flagged: Player): void {
  if (state.winner !== null || mode === "online") return;
  const now = Date.now();
  if (localClock) {
    const eff = getEffectiveClockMs(localClock, now);
    eff[flagged] = 0;
    localClock = {
      ...localClock,
      remainingMs: eff,
      activePlayer: null,
      lastTickAt: null,
    };
    saveLocalClock();
  }
  stopClockInterval();
  cancelAiTimer();
  closePipShiftDialog();
  closeConfirmMoveDialog();
  abortAnimation();
  const prev = state;
  state = timeoutGame(state, flagged);
  persistAutoSave();
  clearSelection();
  playFeedbackForStateChange(prev, state);
  render();
}

function tickClock(): void {
  const clock = activeClockState();
  if (!clock) {
    stopClockInterval();
    return;
  }
  renderClocks();
  if (state.winner !== null) return;
  const flagged = detectClockFlag(clock, clockNowMs());
  if (flagged === null) return;

  if (mode === "online") {
    const key = `${onlineRoomCode ?? ""}:${state.turnNumber}:${flagged}`;
    if (onlineTimeoutClaimedKey !== key && roomClient) {
      onlineTimeoutClaimedKey = key;
      roomClient.sendClaimTimeout();
    }
    return;
  }

  triggerLocalTimeout(flagged);
}

function advanceLocalClockForAction(
  prev: GameState,
  next: GameState,
): Player | null {
  if (!localClock) return null;
  const now = Date.now();
  const actorBefore: Player = prev.pendingAbsorption
    ? prev.pendingAbsorption.player
    : prev.currentPlayer;
  const actorAfter: Player | null =
    next.winner !== null
      ? null
      : next.pendingAbsorption
        ? next.pendingAbsorption.player
        : next.currentPlayer;
  const turnCompleted = next.pendingAbsorption === null;
  const baseClock = localClockPaused
    ? { ...localClock, lastTickAt: null }
    : localClock;
  const res = advanceClockOnAction(
    baseClock,
    actorBefore,
    actorAfter,
    turnCompleted,
    now,
  );
  if (res.timedOut !== null) {
    localClock = res.clock;
    saveLocalClock();
    return res.timedOut;
  }
  localClock = localClockPaused ? { ...res.clock, lastTickAt: null } : res.clock;
  saveLocalClock();
  return null;
}

function closePipShiftDialog(): void {
  if (pendingPromptTimer !== null) {
    window.clearTimeout(pendingPromptTimer);
    pendingPromptTimer = null;
  }
  pendingPipShiftActions = [];
  pipShiftFromCoord = null;
  pipShiftGroups.clear();
  pipShiftSelectedTargetKey = null;
  if (pipShiftDialog.open) {
    pipShiftDialog.close();
  }
}

function closeConfirmMoveDialog(): void {
  if (pendingConfirmTimer !== null) {
    window.clearTimeout(pendingConfirmTimer);
    pendingConfirmTimer = null;
  }
  pendingConfirmAction = null;
  confirmBoardOverlay = null;
  if (confirmMoveDialog.open) {
    confirmMoveDialog.close();
  }
}

function makeDieChip(owner: Player, value: number, label: string): HTMLDivElement {
  const chip = document.createElement("div");
  chip.className = "pipshift-die-chip";
  chip.dataset.owner = String(owner);

  const val = document.createElement("span");
  val.className = "pipshift-die-val";
  val.textContent = String(value);

  const coordSpan = document.createElement("span");
  coordSpan.textContent = label;

  chip.appendChild(val);
  chip.appendChild(coordSpan);
  return chip;
}

function renderPipShiftPopupSelection(): HTMLButtonElement | null {
  if (!pipShiftFromCoord || pipShiftGroups.size === 0) return null;
  const from = pipShiftFromCoord;
  const activeKey =
    pipShiftSelectedTargetKey && pipShiftGroups.has(pipShiftSelectedTargetKey)
      ? pipShiftSelectedTargetKey
      : pipShiftGroups.keys().next().value;
  if (!activeKey) return null;
  pipShiftSelectedTargetKey = activeKey;

  const actions = pipShiftGroups.get(activeKey) ?? [];
  const to = actions[0]?.to;
  if (!to) return null;
  const fromDie = state.board[from.r]?.[from.c];
  const toDie = state.board[to.r]?.[to.c];
  if (!fromDie || !toDie || actions.length === 0) return null;

  const fromLabel = coordToLabel(from);
  const toLabel = coordToLabel(to);
  pendingPipShiftActions = actions;
  pipShiftTitle.textContent = `Shift pips: ${fromLabel} → ${toLabel}`;

  if (pipShiftGroups.size >= 2) {
    pipShiftReceivers.hidden = false;
    pipShiftReceivers.replaceChildren();
    for (const [key, list] of pipShiftGroups.entries()) {
      const target = list[0].to;
      const targetDie = state.board[target.r]?.[target.c];
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "pipshift-receiver-btn";
      pill.setAttribute("aria-pressed", String(key === activeKey));
      pill.textContent = targetDie
        ? `${coordToLabel(target)} (${targetDie.value})`
        : coordToLabel(target);
      pill.addEventListener("click", () => {
        pipShiftSelectedTargetKey = key;
        const focusBtn = renderPipShiftPopupSelection();
        focusBtn?.focus();
      });
      pipShiftReceivers.appendChild(pill);
    }
  } else {
    pipShiftReceivers.hidden = true;
    pipShiftReceivers.replaceChildren();
  }

  const arrow = document.createElement("span");
  arrow.className = "pipshift-arrow";
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "→";
  pipShiftPair.replaceChildren(
    makeDieChip(fromDie.owner, fromDie.value, fromLabel),
    arrow,
    makeDieChip(toDie.owner, toDie.value, toLabel),
  );

  pipShiftOptions.replaceChildren();
  let firstBtn: HTMLButtonElement | null = null;
  for (const ex of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pipshift-pick-btn";
    const nextFrom = fromDie.value - ex.amount;
    const nextTo = toDie.value + ex.amount;
    btn.setAttribute(
      "aria-label",
      `Move ${ex.amount} pip${ex.amount === 1 ? "" : "s"} from ${fromLabel} to ${toLabel}, leaving ${nextFrom} and ${nextTo}`,
    );

    const num = document.createElement("span");
    num.className = "pipshift-pick-num";
    num.textContent = String(ex.amount);

    const result = document.createElement("span");
    result.className = "pipshift-pick-result";
    result.textContent = `${nextFrom} / ${nextTo}`;

    btn.appendChild(num);
    btn.appendChild(result);
    btn.addEventListener("click", () => {
      closePipShiftDialog();
      requestAction(ex, null, true);
    });
    if (!firstBtn) firstBtn = btn;
    pipShiftOptions.appendChild(btn);
  }

  return firstBtn;
}

function openPipShiftPopup(from: Coord, preferredTo?: Coord): void {
  if (
    activeAnimation !== null ||
    state.winner !== null ||
    state.pendingAbsorption !== null
  ) {
    return;
  }
  const allExchanges = getLegalExchangesForDie(state, from);
  if (allExchanges.length === 0) return;

  const groups = new Map<string, ExchangeAction[]>();
  for (const ex of allExchanges) {
    const k = coordKey(ex.to);
    const list = groups.get(k) ?? [];
    list.push(ex);
    groups.set(k, list);
  }

  pipShiftFromCoord = from;
  pipShiftGroups = groups;
  const preferredKey = preferredTo ? coordKey(preferredTo) : null;
  pipShiftSelectedTargetKey =
    preferredKey && groups.has(preferredKey)
      ? preferredKey
      : (groups.keys().next().value ?? null);

  const firstBtn = renderPipShiftPopupSelection();
  if (!firstBtn) return;

  sound.play("select");
  if (!pipShiftDialog.open) {
    pipShiftDialog.showModal();
  }
  firstBtn.focus();
}

function schedulePipShiftPrompt(
  from: Coord,
  to: Coord,
  _actions: ExchangeAction[],
): void {
  if (pendingPromptTimer !== null) {
    window.clearTimeout(pendingPromptTimer);
    pendingPromptTimer = null;
  }
  const dropState = state;
  // Defer until after pointerup -> mouseup -> click finishes so the post-drag
  // click lands on the SVG suppressor instead of the newly opened dialog backdrop.
  pendingPromptTimer = window.setTimeout(() => {
    pendingPromptTimer = null;
    if (state !== dropState) return;
    openPipShiftPopup(from, to);
  }, 0);
}

function persistAutoSave(): void {
  if (mode === "ai" || mode === "local") {
    saveAutoSaveCookie({
      mode,
      difficulty,
      flipped,
      state,
      actionLog,
      forceSnapshot: baseSnapshotMode,
    });
  } else if (mode === "online" && onlineRoomCode) {
    saveAutoSaveCookie({
      mode: "online",
      roomCode: onlineRoomCode,
      difficulty,
      flipped,
    });
  } else {
    clearAutoSaveCookie();
  }
}

function commitStateTransition(
  prev: GameState,
  next: GameState,
  onComplete?: () => void,
): void {
  closePipShiftDialog();
  closeConfirmMoveDialog();
  abortAnimation();
  state = next;
  if (mode !== "online") {
    persistAutoSave();
  }
  clearSelection();
  playFeedbackForStateChange(prev, next);

  const plan = animationsEnabled ? buildAnimationPlan(prev, next) : null;
  if (!plan) {
    render();
    onComplete?.();
    return;
  }

  renderControlsAndPanels(false);
  const svg = renderBoardOnly({
    hiddenDieCoords: new Set(plan.hiddenCoords),
    hideLastMoveOverlay: true,
  });
  activeAnimation = playBoardAnimation(svg, plan, flipped, () => {
    activeAnimation = null;
    render();
    onComplete?.();
  });
}

function commitAction(action: GameAction): void {
  if (activeAnimation !== null) return;
  if (mode === "online") {
    if (!roomClient) return;
    roomClient.sendAction(action);
    clearSelection();
    render();
    return;
  }

  const prev = state;
  const clockSnapshot = localClock
    ? getEffectiveClockMs(localClock, Date.now())
    : undefined;
  try {
    const next = applyAction(state, action);
    const timedOut = advanceLocalClockForAction(prev, next);
    if (timedOut !== null) {
      triggerLocalTimeout(timedOut);
      return;
    }
    const prevActionCount = actionLog.length;
    undoStack.push({
      state: prev,
      actionCount: prevActionCount,
      clockRemaining: clockSnapshot,
    });
    if (!baseSnapshotMode) {
      actionLog.push(action);
    }
    commitStateTransition(prev, next, maybeScheduleAiTurn);
  } catch (err) {
    statusText.textContent =
      err instanceof Error ? err.message : "Could not complete that action.";
  }
}

function requestAction(
  action: GameAction,
  previewHint?: MovePreview | null,
  deferModal = false,
): void {
  if (activeAnimation !== null) return;
  if (!confirmMovesEnabled) {
    commitAction(action);
    return;
  }
  pendingConfirmAction = { kind: "game", action, stateRef: state };
  if (action.type === "move" && previewHint) {
    hoveredPreview = previewHint;
    confirmBoardOverlay = null;
  } else if (action.type === "exchange") {
    hoveredPreview = null;
    confirmBoardOverlay = { type: "exchange", from: action.from, to: action.to };
  } else if (action.type === "absorb") {
    const target = state.board[action.coord.r]?.[action.coord.c];
    const delta =
      target && state.pendingAbsorption
        ? Math.min(6 - target.value, state.pendingAbsorption.remaining)
        : 0;
    hoveredPreview = null;
    confirmBoardOverlay = { type: "absorb", coord: action.coord, delta };
  } else {
    confirmBoardOverlay = null;
  }
  if (currentBoardSvg) {
    updateBoardHoverPreview(
      currentBoardSvg,
      state,
      activeHoverPreview(),
      flipped,
      false,
      confirmBoardOverlay,
    );
  }
  const { title, summary, detail } = describeActionForConfirm(
    state,
    action,
    currentPlayerNames(),
    previewHint,
  );
  confirmMoveTitle.textContent = title;
  confirmMoveSummary.textContent = summary;
  confirmMoveDetail.textContent = detail;
  btnConfirmSubmit.textContent = "Confirm";

  if (pendingConfirmTimer !== null) {
    window.clearTimeout(pendingConfirmTimer);
    pendingConfirmTimer = null;
  }
  if (deferModal) {
    // Defer so closing #pipshift-dialog finishes before #confirm-move-dialog
    // enters the top layer on the same click/keydown turn.
    const reqState = state;
    pendingConfirmTimer = window.setTimeout(() => {
      pendingConfirmTimer = null;
      if (!pendingConfirmAction || state !== reqState) return;
      if (!confirmMoveDialog.open) {
        confirmMoveDialog.showModal();
      }
      btnConfirmSubmit.focus();
    }, 0);
  } else {
    if (!confirmMoveDialog.open) {
      confirmMoveDialog.showModal();
    }
    btnConfirmSubmit.focus();
  }
}

function maybeScheduleAiTurn(): void {
  cancelAiTimer();
  if (mode !== "ai" || state.winner !== null) return;
  if (activeActor() !== 2) return;

  const delay = animationsEnabled
    ? 200
    : difficulty === "easy"
      ? 360
      : difficulty === "medium"
        ? 420
        : 280;
  aiTimer = window.setTimeout(() => {
    aiTimer = null;
    if (mode !== "ai" || state.winner !== null || activeActor() !== 2) return;
    const prev = state;
    const aiAction = chooseAiAction(state, difficulty);
    const next = applyAction(state, aiAction);
    const timedOut = advanceLocalClockForAction(prev, next);
    if (timedOut !== null) {
      triggerLocalTimeout(timedOut);
      return;
    }
    if (!baseSnapshotMode) {
      actionLog.push(aiAction);
    }
    commitStateTransition(prev, next, () => {
      // If AI still needs to pick another tied absorption die, chain it.
      if (state.winner === null && activeActor() === 2) {
        maybeScheduleAiTurn();
      }
    });
  }, delay);
}

function handleHexClick(coord: Coord): void {
  if (activeAnimation !== null) return;
  const interactive = getInteractivePlayer();

  // Read-only piece inspection while waiting online (or spectating)
  if (interactive === null) {
    if (!isOnlineInspectMode()) return;

    if (selectedCoord) {
      if (sameCoord(selectedCoord, coord)) {
        clearSelection();
        render();
        return;
      }

      const matchingMove = legalMoves.find((m) => sameCoord(m.to, coord));
      if (matchingMove) {
        const unpinning =
          pinnedPreview !== null &&
          sameCoord(pinnedPreview.to, coord) &&
          pinnedPreview.dir === matchingMove.dir;
        if (unpinning) {
          pinnedPreview = null;
          hoveredPreview = null;
        } else {
          pinnedPreview = matchingMove;
        }
        if (currentBoardSvg) {
          updateBoardHoverPreview(
            currentBoardSvg,
            state,
            activeHoverPreview(),
            flipped,
          );
        }
        sound.play("select");
        return;
      }
    }

    const die = state.board[coord.r][coord.c];
    if (die) {
      selectedCoord = coord;
      legalMoves = getPreviewMovesForDie(state, coord);
      legalExchanges = getPreviewExchangesForDie(state, coord);
      hoveredPreview = null;
      pinnedPreview = null;
      sound.play("select");
      render();
      return;
    }

    clearSelection();
    render();
    return;
  }

  // Forced choice during tied pip absorption
  if (state.pendingAbsorption) {
    const eligible = state.pendingAbsorption.eligibleCoords.some((c) =>
      sameCoord(c, coord),
    );
    if (eligible) {
      requestAction({ type: "absorb", coord });
    }
    return;
  }

  // Clicking a legal move destination executes that move
  if (selectedCoord) {
    const matchingMove = legalMoves.find((m) => sameCoord(m.to, coord));
    if (matchingMove) {
      requestAction(
        { type: "move", from: selectedCoord, dir: matchingMove.dir },
        matchingMove,
      );
      return;
    }

    if (sameCoord(selectedCoord, coord)) {
      clearSelection();
      render();
      return;
    }
  }

  // Clicking one of your own dice selects it
  const die = state.board[coord.r][coord.c];
  if (die && die.owner === interactive) {
    selectedCoord = coord;
    legalMoves = getLegalMovesForDie(state, coord);
    legalExchanges = getLegalExchangesForDie(state, coord);
    hoveredPreview = null;
    pinnedPreview = null;
    sound.play("select");
    render();
    return;
  }

  clearSelection();
  render();
}

function handleHexHover(preview: MovePreview | null): void {
  if (activeAnimation !== null) return;
  if (hoveredPreview === preview) return;
  hoveredPreview = preview;
  if (currentBoardSvg) {
    updateBoardHoverPreview(
      currentBoardSvg,
      state,
      activeHoverPreview(),
      flipped,
      false,
      confirmBoardOverlay,
    );
  }
}

function renderBoardOnly(extra?: {
  hiddenDieCoords?: ReadonlySet<string>;
  hideLastMoveOverlay?: boolean;
}): SVGSVGElement {
  activeDrag?.cancel();
  activeDrag = null;

  const interactivePlayer = getInteractivePlayer();
  const canDrag =
    activeAnimation === null &&
    interactivePlayer !== null &&
    state.pendingAbsorption === null &&
    state.winner === null;

  const draggableGiverCoords = new Set<string>();
  if (canDrag) {
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const die = state.board[r][c];
        if (!die || die.owner !== interactivePlayer) continue;
        if (getLegalExchangesForDie(state, { r, c }).length > 0) {
          draggableGiverCoords.add(coordKey({ r, c }));
        }
      }
    }
  }

  const exchangePartners = collectUniquePartners(legalExchanges);
  const svg = renderHexBoard(boardContainer, {
    state,
    selectedCoord,
    legalMoves,
    exchangePartners,
    hoveredPreview: activeHoverPreview(),
    confirmOverlay: confirmBoardOverlay,
    flipped,
    interactivePlayer,
    playerNames: currentPlayerNames(),
    allowInspectAllDice: activeAnimation === null && isOnlineInspectMode(),
    hiddenDieCoords: extra?.hiddenDieCoords,
    hideLastMoveOverlay: extra?.hideLastMoveOverlay,
    draggableGiverCoords,
    onHexClick: handleHexClick,
    onHexHover: handleHexHover,
  });
  currentBoardSvg = svg;

  if (canDrag) {
    activeDrag = attachPipShiftDrag({
      svg,
      state,
      flipped,
      interactivePlayer,
      isBlocked: () =>
        activeAnimation !== null ||
        pipShiftDialog.open ||
        confirmMoveDialog.open ||
        pendingPromptTimer !== null ||
        pendingConfirmTimer !== null,
      onDrop: schedulePipShiftPrompt,
    });
  }

  return svg;
}

function collectUniquePartners(exchanges: ExchangeAction[]): Coord[] {
  const seen = new Set<string>();
  const out: Coord[] = [];
  for (const ex of exchanges) {
    const key = coordKey(ex.to);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(ex.to);
    }
  }
  return out;
}

function renderPlayerStrips(): void {
  const topPlayer: Player = flipped ? 1 : 2;
  const bottomPlayer: Player = flipped ? 2 : 1;
  const actor = activeActor();

  const applyStrip = (
    strip: HTMLDivElement,
    player: Player,
    nameEl: HTMLSpanElement,
    turnEl: HTMLSpanElement,
    countEl: HTMLSpanElement,
    reserveEl: HTMLSpanElement,
    sumEl: HTMLSpanElement,
  ) => {
    const stats = getPlayerStats(state.board, player);
    strip.dataset.player = String(player);
    const marker = strip.querySelector(".shape-marker");
    if (marker) {
      marker.className = `shape-marker marker-p${player}`;
    }
    const isActive = state.winner === null && actor === player;
    strip.classList.toggle("is-active", isActive);
    nameEl.textContent = formatPlayerStripName(
      player,
      mode,
      difficulty,
      onlinePlayers,
      onlineSeat,
    );
    turnEl.textContent = isActive
      ? state.pendingAbsorption
        ? "Absorbing pips"
        : "To move"
      : "";
    countEl.textContent = `${stats.onBoardCount} / 10 dice`;
    reserveEl.textContent = `${stats.reserveCount} spare`;
    sumEl.textContent = `${stats.totalPips} pips`;
  };

  applyStrip(stripTop, topPlayer, nameTop, turnTop, countTop, reserveTop, sumTop);
  applyStrip(
    stripBottom,
    bottomPlayer,
    nameBottom,
    turnBottom,
    countBottom,
    reserveBottom,
    sumBottom,
  );
}

function renderStatusPanel(): void {
  if (state.winner !== null) {
    if (state.winner === "draw") {
      statusHeading.textContent = "Draw";
      statusText.textContent = "The same board position repeated three times.";
    } else {
      const winnerName = playerName(state.winner);
      const loserName = playerName(state.winner === 1 ? 2 : 1);
      const reasonMap: Record<NonNullable<GameState["winReason"]>, string> = {
        attrition: `${loserName} dropped to 4 dice and can no longer reach 25 pips.`,
        stalemate: `${loserName} had no legal moves or pip transfers left.`,
        repetition: "Repeated position.",
        resign: `${loserName} resigned.`,
        timeout: `${loserName} ran out of time.`,
      };
      statusHeading.textContent = `${winnerName} wins`;
      statusText.textContent = state.winReason ? reasonMap[state.winReason] : "";
    }
  } else if (state.pendingAbsorption) {
    const p = state.pendingAbsorption.player;
    const isYours = getInteractivePlayer() === p;
    const pName = playerName(p);
    statusHeading.textContent = `${pName} absorbs pips`;
    statusText.textContent = isYours
      ? `Add ${state.pendingAbsorption.remaining} pip(s) by clicking a highlighted ${state.pendingAbsorption.eligibleMinValue}-pip die.`
      : `Waiting for ${pName} to choose which ${state.pendingAbsorption.eligibleMinValue}-pip die absorbs ${state.pendingAbsorption.remaining} pip(s).${isOnlineInspectMode() ? " Click any die to preview its moves." : ""}`;
  } else {
    const actor = state.currentPlayer;
    if (mode === "ai" && actor === 2) {
      statusHeading.textContent = "Violet AI is thinking";
      statusText.textContent = "Evaluating best slide, push chain, or pip shift.";
    } else if (mode === "online" && !onlineRoomCode) {
      statusHeading.textContent = "Start an online match";
      statusText.textContent = "Create a room link to invite a friend, or join with a code.";
    } else if (isWaitingForSeat2()) {
      statusHeading.textContent = "Waiting for opponent to join";
      statusText.textContent = "Share the room link or code to start. Click any die to preview its moves.";
    } else if (mode === "online" && onlineSeat === 0) {
      statusHeading.textContent = `${playerName(actor)} to move`;
      statusText.textContent = "You are spectating this live match. Click any die to preview its moves.";
    } else if (mode === "online" && onlineSeat !== actor) {
      statusHeading.textContent = `Waiting for ${playerName(actor)}`;
      statusText.textContent = "Their move will appear here automatically. Click any die to preview its moves.";
    } else {
      statusHeading.textContent = `${playerName(actor)} to move`;
      statusText.textContent =
        "Click a die to slide, or drag a die onto a touching neighbor to shift pips.";
    }
  }

  btnUndo.hidden = mode === "online";
  btnUndo.disabled = mode === "online" || undoStack.length === 0;
  btnResign.hidden =
    mode !== "online" ||
    !onlineRoomCode ||
    (onlineSeat !== 1 && onlineSeat !== 2) ||
    state.winner !== null;
  btnNewGame.hidden = mode === "online" && onlineRoomCode !== null;
}

function renderSelectionPanel(): void {
  if (
    !selectedCoord ||
    state.winner !== null ||
    (state.pendingAbsorption && !isOnlineInspectMode())
  ) {
    selectionPanel.hidden = true;
    return;
  }

  const die = state.board[selectedCoord.r][selectedCoord.c];
  if (!die) {
    selectionPanel.hidden = true;
    return;
  }

  const interactive = getInteractivePlayer();
  const isInspectOnly = interactive === null || die.owner !== interactive;

  selectionPanel.hidden = false;
  selectionHeading.textContent = `${coordToLabel(selectedCoord)} (${playerName(die.owner)} ${die.value})${isInspectOnly ? " · Preview" : ""}`;

  const quietCount = legalMoves.filter((m) => m.kind === "quiet").length;
  const capCount = legalMoves.filter((m) => m.kind === "capture").length;
  const bumpCount = legalMoves.filter((m) => m.kind === "bump").length;
  const chCount = legalMoves.filter((m) => m.kind === "chamber").length;

  const parts: string[] = [];
  if (quietCount > 0) parts.push(`${quietCount} slide${quietCount === 1 ? "" : "s"}`);
  if (capCount > 0) parts.push(`${capCount} capture${capCount === 1 ? "" : "s"}`);
  if (bumpCount > 0) parts.push(`${bumpCount} push${bumpCount === 1 ? "" : "es"}`);
  if (chCount > 0) parts.push(`${chCount} core split`);

  if (isInspectOnly) {
    selectionText.textContent =
      parts.length > 0
        ? `Preview only: ${parts.join(", ")}. Hover or tap a target to trace its path.`
        : legalExchanges.length > 0
          ? "Preview only: no legal slide from here. Adjacent pip shifts below."
          : "Preview only: no legal slides or pip shifts for this die.";
  } else {
    selectionText.textContent =
      parts.length > 0
        ? `Available: ${parts.join(", ")}. Hover any target to preview the path.`
        : legalExchanges.length > 0
          ? "No legal slide from here. Drag onto a neighbor or use Shift pips below."
          : "No legal slides or pip shifts for this die.";
  }

  exchangeList.replaceChildren();
  if (legalExchanges.length > 0) {
    const groups = new Map<string, ExchangeAction[]>();
    for (const ex of legalExchanges) {
      const k = coordKey(ex.to);
      const list = groups.get(k) ?? [];
      list.push(ex);
      groups.set(k, list);
    }

    if (isInspectOnly) {
      const optsDiv = document.createElement("div");
      optsDiv.className = "exchange-options";
      for (const list of groups.values()) {
        const target = list[0].to;
        const partnerDie = state.board[target.r][target.c];
        if (!partnerDie) continue;
        const maxAmt = list[list.length - 1].amount;
        const chip = document.createElement("span");
        chip.className = "exchange-preview-chip";
        chip.textContent = `→ ${coordToLabel(target)} (${partnerDie.value}): 1${maxAmt > 1 ? ` to ${maxAmt}` : ""} pip${maxAmt === 1 ? "" : "s"}`;
        optsDiv.appendChild(chip);
      }
      exchangeList.appendChild(optsDiv);
    } else {
      const giverCoord = selectedCoord;
      const launchBtn = document.createElement("button");
      launchBtn.type = "button";
      launchBtn.id = "btn-open-pipshift";
      launchBtn.className = "pipshift-launch-btn";
      if (groups.size === 1) {
        const onlyList = groups.values().next().value!;
        const target = onlyList[0].to;
        launchBtn.textContent = `Shift pips to ${coordToLabel(target)}…`;
      } else {
        launchBtn.textContent = `Shift pips (${groups.size} neighbors)…`;
      }
      launchBtn.addEventListener("click", () => {
        openPipShiftPopup(giverCoord);
      });
      exchangeList.appendChild(launchBtn);
    }
  }
}

function renderAbsorptionPanel(): void {
  if (!state.pendingAbsorption || state.winner !== null) {
    absorptionPanel.hidden = true;
    return;
  }
  absorptionPanel.hidden = false;
  const labels = state.pendingAbsorption.eligibleCoords
    .map(coordToLabel)
    .join(", ");
  absorptionText.textContent = `${state.pendingAbsorption.remaining} pip(s) remaining. Eligible ${state.pendingAbsorption.eligibleMinValue}-pip dice: ${labels}.`;
}

function renderHistory(): void {
  historyList.replaceChildren();
  if (state.history.length === 0) {
    const empty = document.createElement("li");
    empty.className = "history-empty";
    empty.textContent = "No moves yet.";
    historyList.appendChild(empty);
    return;
  }

  const names = currentPlayerNames();
  for (const entry of state.history.slice().reverse()) {
    const li = document.createElement("li");
    li.className = "history-item";

    const main = document.createElement("div");
    main.className = "history-main";

    const num = document.createElement("span");
    num.className = "history-num";
    num.textContent = `#${entry.turnNumber}`;
    main.appendChild(num);

    const pSpan = document.createElement("span");
    pSpan.className = entry.player === 1 ? "history-p1" : "history-p2";
    pSpan.textContent = names[entry.player];
    main.appendChild(pSpan);

    const moveSpan = document.createElement("span");
    moveSpan.textContent = entry.notation;
    main.appendChild(moveSpan);
    li.appendChild(main);

    if (entry.notes.length > 0) {
      const notes = document.createElement("div");
      notes.className = "history-notes";
      notes.textContent = entry.notes
        .map((n) => localizePlayerNamesInText(n, names))
        .join(" · ");
      li.appendChild(notes);
    }

    historyList.appendChild(li);
  }
}

function renderOnlinePanel(): void {
  onlinePanel.hidden = mode !== "online";
  if (mode !== "online") return;

  const hasRoom = onlineRoomCode !== null;
  onlineLobby.hidden = hasRoom;
  onlineActive.hidden = !hasRoom;

  if (onlineError) {
    onlineErrorEl.hidden = false;
    onlineErrorEl.textContent = onlineError;
  } else {
    onlineErrorEl.hidden = true;
  }

  if (!hasRoom) return;

  roomCodeDisplay.textContent = onlineRoomCode ?? "";
  presenceList.replaceChildren();

  for (const seat of [1, 2] as const) {
    const info = onlinePlayers?.[seat];
    const row = document.createElement("div");
    row.className = "presence-item";

    const left = document.createElement("div");
    left.className = "presence-left";
    const marker = document.createElement("span");
    marker.className = `shape-marker marker-p${seat}`;
    left.appendChild(marker);
    const label = document.createElement("span");
    const seatName =
      seat === 2 && info?.joined === false ? "Waiting for player" : playerName(seat);
    label.textContent = `${seatName}${onlineSeat === seat ? " (You)" : ""}`;
    left.appendChild(label);

    const status = document.createElement("span");
    status.className = "presence-state";
    status.textContent = info?.connected ? "Connected" : "Waiting";
    row.appendChild(left);
    row.appendChild(status);
    presenceList.appendChild(row);
  }

  if (onlineConnStatus === "connecting") {
    onlineStatusNote.textContent =
      onlineSeat !== 0 ? "Reconnecting to room..." : "Connecting to room...";
  } else if (onlineConnStatus === "closed") {
    onlineStatusNote.textContent = "Disconnected. Refresh or rejoin to reconnect.";
  } else if (onlineSeat === 0) {
    onlineStatusNote.textContent = "Room is full. You are viewing as a spectator.";
  } else if (state.winner !== null) {
    const oppSeat: Player = onlineSeat === 1 ? 2 : 1;
    const oppName = playerName(oppSeat);
    const myVote = onlineRematch[onlineSeat];
    const oppVote = onlineRematch[oppSeat];
    if (myVote && !oppVote) {
      onlineStatusNote.textContent = `Rematch requested. Waiting for ${oppName}.`;
    } else if (!myVote && oppVote) {
      onlineStatusNote.textContent = `${oppName} wants a rematch!`;
    } else {
      onlineStatusNote.textContent = "Match complete.";
    }
  } else if (onlinePlayers?.[2]?.joined === false && onlineSeat === 1) {
    onlineStatusNote.textContent = "Share the link so a friend can join the match.";
  } else if (!onlinePlayers?.[2]?.connected && onlineSeat === 1) {
    onlineStatusNote.textContent = `Waiting for ${playerName(2)} to reconnect.`;
  } else {
    onlineStatusNote.textContent = "Live match synced across both players.";
  }
}

function maybeOpenGameOverDialog(): void {
  if (state.winner === null) {
    lastGameOverTurnKey = "";
    return;
  }
  const key = `${mode}:${onlineRoomCode ?? "local"}:${state.turnNumber}:${state.winner}`;
  if (key === lastGameOverTurnKey) return;
  lastGameOverTurnKey = key;

  if (state.winner === "draw") {
    gameoverTitle.textContent = "It's a draw";
    gameoverMessage.textContent = "Both players repeated the same board position three times.";
  } else {
    const winnerName = playerName(state.winner);
    const loserName = playerName(state.winner === 1 ? 2 : 1);
    gameoverTitle.textContent = `${winnerName} wins!`;
    gameoverMessage.textContent =
      state.winReason === "attrition"
        ? `${loserName} dropped to 4 dice and can no longer reach a total of 25 pips.`
        : state.winReason === "resign"
          ? `${loserName} resigned the match.`
          : state.winReason === "timeout"
            ? `${loserName} ran out of time.`
            : `${loserName} had no legal moves or pip transfers left.`;
  }

  btnPlayAgain.textContent = mode === "online" ? "Request rematch" : "Play again";
  if (!gameoverDialog.open) {
    gameoverDialog.showModal();
  }
}

function renderControlsAndPanels(includeGameOver = true): void {
  difficultyGroup.hidden = mode !== "ai";

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-difficulty]")) {
    btn.setAttribute(
      "aria-pressed",
      String(btn.dataset.difficulty === difficulty),
    );
  }

  renderPlayerStrips();
  renderClocks();
  renderStatusPanel();
  renderSelectionPanel();
  renderAbsorptionPanel();
  renderHistory();
  renderOnlinePanel();
  if (includeGameOver) {
    maybeOpenGameOverDialog();
  }
}

function render(): void {
  renderControlsAndPanels(true);
  renderBoardOnly();
}

function startFreshLocalGame(): void {
  cancelAiTimer();
  closePipShiftDialog();
  closeConfirmMoveDialog();
  abortAnimation();
  state = createInitialState(1);
  undoStack = [];
  actionLog = [];
  baseSnapshotMode = false;
  localClockPaused = false;
  localClock = createClockState(selectedClockPreset, 1, Date.now());
  saveLocalClock();
  stopClockInterval();
  clearSelection();
  lastGameOverTurnKey = "";
  if (gameoverDialog.open) gameoverDialog.close();
  persistAutoSave();
  render();
}

function connectToRoom(roomCode: string): void {
  const cleanCode = roomCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,10}$/.test(cleanCode)) {
    onlineError = "Enter a valid room code (4 to 10 letters or numbers).";
    render();
    return;
  }

  onlineError = "";
  const playerName = playerNameInput.value.trim();
  if (playerName) {
    try {
      localStorage.setItem("pipshift_player_name", playerName);
    } catch {
      // Ignore storage errors.
    }
  }

  if (roomClient) {
    roomClient.disconnect();
    roomClient = null;
  }

  onlineRoomCode = cleanCode;
  persistAutoSave();
  const nextUrl = new URL(location.href);
  nextUrl.searchParams.set("room", cleanCode);
  history.replaceState(null, "", nextUrl.toString());

  const token = getSavedRoomToken(cleanCode);
  roomClient = new OnlineRoomClient(
    cleanCode,
    (msg: ServerMessage) => handleServerMessage(msg),
    (status) => {
      onlineConnStatus = status;
      if (activeAnimation !== null) {
        renderOnlinePanel();
        renderStatusPanel();
      } else {
        render();
      }
    },
  );
  roomClient.connect(token, playerName);
  render();
}

function handleServerMessage(msg: ServerMessage): void {
  if (msg.type === "error") {
    onlineError = msg.message;
    render();
    return;
  }

  onlineError = "";
  const prev = state;

  if (msg.type === "welcome") {
    closePipShiftDialog();
    closeConfirmMoveDialog();
    abortAnimation();
    onlineRoomCode = msg.roomCode;
    onlineSeat = msg.seat;
    onlinePlayers = msg.players;
    onlineRematch = msg.rematch;
    onlineClock = msg.clock ?? null;
    if (typeof msg.serverNow === "number") {
      onlineClockOffsetMs = msg.serverNow - Date.now();
    }
    onlineTimeoutClaimedKey = "";
    state = msg.state;
    flipped = onlineSeat === 2;
    clearSelection();
    render();
    return;
  }

  if (msg.type === "state") {
    onlinePlayers = msg.players;
    onlineRematch = msg.rematch;
    onlineClock = msg.clock ?? null;
    if (typeof msg.serverNow === "number") {
      onlineClockOffsetMs = msg.serverNow - Date.now();
    }
    if (msg.state.turnNumber !== prev.turnNumber || msg.state.winner !== null) {
      onlineTimeoutClaimedKey = "";
    }

    // Rematch reset
    if (msg.state.history.length === 0 && prev.history.length > 0) {
      closePipShiftDialog();
      closeConfirmMoveDialog();
      abortAnimation();
      onlineTimeoutClaimedKey = "";
      state = msg.state;
      clearSelection();
      lastGameOverTurnKey = "";
      if (gameoverDialog.open) gameoverDialog.close();
      render();
      return;
    }

    const advanced =
      msg.state.history.length > prev.history.length ||
      (prev.pendingAbsorption !== null &&
        msg.state.history.length === prev.history.length &&
        hasBoardChanged(prev.board, msg.state.board));

    if (advanced) {
      abortAnimation();
      commitStateTransition(prev, msg.state);
      return;
    }

    // Presence, clock, resign, timeout, or rematch vote update.
    if (prev.winner === null && msg.state.winner !== null) {
      closePipShiftDialog();
      closeConfirmMoveDialog();
      playFeedbackForStateChange(prev, msg.state);
    }
    state = msg.state;
    if (activeAnimation !== null) {
      renderOnlinePanel();
      renderPlayerStrips();
      renderClocks();
      renderStatusPanel();
    } else {
      render();
    }
  }
}

function leaveOnlineRoom(): void {
  closePipShiftDialog();
  closeConfirmMoveDialog();
  abortAnimation();
  const prevCode = onlineRoomCode;
  if (roomClient) {
    roomClient.disconnect();
    roomClient = null;
  }
  if (prevCode) {
    clearSavedRoomToken(prevCode);
  }
  onlineRoomCode = null;
  onlineSeat = 0;
  onlinePlayers = null;
  onlineRematch = { 1: false, 2: false };
  onlineClock = null;
  onlineClockOffsetMs = 0;
  onlineTimeoutClaimedKey = "";
  stopClockInterval();
  onlineConnStatus = "idle";
  onlineError = "";
  flipped = false;

  const nextUrl = new URL(location.href);
  nextUrl.searchParams.delete("room");
  history.replaceState(null, "", nextUrl.toString());
  startFreshLocalGame();
}

// Wire event listeners
for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
  btn.addEventListener("click", () => {
    const nextMode = btn.dataset.mode as AppMode;
    if (nextMode === mode) return;
    cancelAiTimer();
    closePipShiftDialog();
    closeConfirmMoveDialog();
    abortAnimation();
    if (mode === "online" && roomClient) {
      roomClient.disconnect();
      roomClient = null;
      onlineRoomCode = null;
      onlineSeat = 0;
      onlinePlayers = null;
      onlineConnStatus = "idle";
      flipped = false;
      const nextUrl = new URL(location.href);
      nextUrl.searchParams.delete("room");
      history.replaceState(null, "", nextUrl.toString());
    }
    onlineClock = null;
    onlineClockOffsetMs = 0;
    onlineTimeoutClaimedKey = "";
    stopClockInterval();
    mode = nextMode;
    onlineError = "";
    startFreshLocalGame();
  });
}

for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-difficulty]")) {
  btn.addEventListener("click", () => {
    difficulty = btn.dataset.difficulty as Difficulty;
    persistAutoSave();
    render();
  });
}

btnNewGame.addEventListener("click", () => {
  startFreshLocalGame();
});

btnAnimate.addEventListener("click", () => {
  animationsEnabled = !animationsEnabled;
  try {
    localStorage.setItem(ANIMATE_STORAGE_KEY, animationsEnabled ? "1" : "0");
  } catch {
    // Ignore storage errors.
  }
  syncAnimateButton();
  if (!animationsEnabled) {
    flushAnimation();
  }
});

btnSound.addEventListener("click", () => {
  const next = !sound.isEnabled();
  sound.setEnabled(next);
  btnSound.setAttribute("aria-pressed", String(next));
  btnSound.textContent = next ? "Sound on" : "Sound off";
});

clockSelect.addEventListener("change", () => {
  if (mode === "online") return;
  const raw = clockSelect.value;
  if (!isClockPresetId(raw)) return;
  selectedClockPreset = raw;
  try {
    localStorage.setItem(CLOCK_PRESET_STORAGE_KEY, raw);
  } catch {
    // Ignore storage errors.
  }
  if (onlineRoomCode === null) {
    onlineClockSelect.value = raw;
  }
  localClockPaused = false;
  localClock = createClockState(
    raw,
    state.winner === null ? activeActor() : null,
    Date.now(),
  );
  saveLocalClock();
  renderClocks();
});

btnClockPause.addEventListener("click", () => {
  if (mode === "online" || !localClock || state.winner !== null) return;
  const now = Date.now();
  if (localClockPaused) {
    localClockPaused = false;
    localClock = resumeClockState(localClock, activeActor(), now);
  } else {
    localClock = pauseClockState(localClock, now);
    localClockPaused = true;
  }
  saveLocalClock();
  renderClocks();
});

btnUndo.addEventListener("click", () => {
  if (mode === "online" || undoStack.length === 0) return;
  cancelAiTimer();
  closePipShiftDialog();
  closeConfirmMoveDialog();
  abortAnimation();
  const entry = undoStack.pop()!;
  state = entry.state;
  if (!baseSnapshotMode) {
    actionLog.length = entry.actionCount;
  }
  if (localClock && entry.clockRemaining) {
    localClock = {
      ...localClock,
      remainingMs: { ...entry.clockRemaining },
      activePlayer: state.winner === null ? activeActor() : null,
      lastTickAt: localClockPaused || state.winner !== null ? null : Date.now(),
    };
    saveLocalClock();
  }
  clearSelection();
  lastGameOverTurnKey = "";
  persistAutoSave();
  render();
});

btnFlip.addEventListener("click", () => {
  flushAnimation();
  flipped = !flipped;
  persistAutoSave();
  render();
});

boardSizeSlider.addEventListener("input", () => {
  applyBoardSize(Number(boardSizeSlider.value), true);
});

btnBoardSizeFit.addEventListener("click", () => {
  applyBoardSize(BOARD_SIZE_DEFAULT, true);
});

btnResign.addEventListener("click", () => {
  if (mode !== "online" || !roomClient || state.winner !== null) return;
  pendingConfirmAction = { kind: "resign", stateRef: state };
  confirmBoardOverlay = null;
  confirmMoveTitle.textContent = "Confirm resignation";
  confirmMoveSummary.textContent = "Resign this online match?";
  confirmMoveDetail.textContent =
    "Your opponent will win immediately. This cannot be undone.";
  btnConfirmSubmit.textContent = "Resign";
  if (!confirmMoveDialog.open) {
    confirmMoveDialog.showModal();
  }
  btnConfirmSubmit.focus();
});

btnPlayAgain.addEventListener("click", () => {
  if (mode === "online") {
    if (roomClient) roomClient.sendRematch();
    gameoverDialog.close();
    render();
    return;
  }
  startFreshLocalGame();
});

btnCreateRoom.addEventListener("click", async () => {
  onlineError = "";
  btnCreateRoom.disabled = true;
  try {
    const name = playerNameInput.value.trim();
    const clockPreset = isClockPresetId(onlineClockSelect.value)
      ? onlineClockSelect.value
      : "off";
    const created = await createOnlineRoom(name, clockPreset);
    connectToRoom(created.roomCode);
  } catch (err) {
    onlineError =
      err instanceof Error ? err.message : "Could not create room.";
    render();
  } finally {
    btnCreateRoom.disabled = false;
  }
});

joinRoomForm.addEventListener("submit", (e) => {
  e.preventDefault();
  connectToRoom(joinCodeInput.value);
});

btnCopyLink.addEventListener("click", async () => {
  if (!onlineRoomCode) return;
  const link = `${location.origin}/?room=${onlineRoomCode}`;
  try {
    await navigator.clipboard.writeText(link);
    btnCopyLink.textContent = "Copied!";
    window.setTimeout(() => {
      btnCopyLink.textContent = "Copy link";
    }, 1800);
  } catch {
    onlineStatusNote.textContent = `Invite link: ${link}`;
  }
});

btnLeaveRoom.addEventListener("click", () => {
  leaveOnlineRoom();
});

window.addEventListener("pagehide", () => {
  persistAutoSave();
  saveLocalClock();
});

// Boot
async function boot(): Promise<void> {
  initBrandAndFallbacks();
  const saved = loadAutoSaveCookie();
  const urlRoom = new URL(location.href).searchParams.get("room");

  if (urlRoom && /^[A-Za-z0-9]{4,10}$/.test(urlRoom)) {
    if (saved) {
      difficulty = saved.difficulty;
    }
    mode = "online";
    render();
    connectToRoom(urlRoom);
    return;
  }

  if (saved?.kind === "online") {
    difficulty = saved.difficulty;
    flipped = saved.flipped;
    const status = await checkOnlineRoomExists(saved.roomCode);
    if (status === "missing") {
      clearSavedRoomToken(saved.roomCode);
      clearAutoSaveCookie();
      render();
      return;
    }
    mode = "online";
    render();
    connectToRoom(saved.roomCode);
    return;
  }

  if (saved?.kind === "local") {
    mode = saved.mode;
    difficulty = saved.difficulty;
    flipped = saved.flipped;
    state = saved.state;
    undoStack = saved.undoStack;
    actionLog = saved.actionLog;
    baseSnapshotMode = saved.fromSnapshot;
    if (state.winner !== null) {
      lastGameOverTurnKey = `${mode}:${onlineRoomCode ?? "local"}:${state.turnNumber}:${state.winner}`;
    }
    loadLocalClock();
    if (localClock === null && selectedClockPreset !== "off") {
      selectedClockPreset = "off";
      clockSelect.value = "off";
    }
    render();
    if (mode === "ai" && state.winner === null && activeActor() === 2) {
      maybeScheduleAiTurn();
    }
    return;
  }

  if (selectedClockPreset !== "off") {
    localClock = createClockState(selectedClockPreset, 1, Date.now());
    saveLocalClock();
  }
  render();
}

void boot();
