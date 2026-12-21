import { PLAYER_SCORES_REFRESH_DELAYS_MS } from "../config";
import { gameStore } from "../game/store";
import { optionsStore } from "../options/store";
import { weightedTotal } from "./ppGain";
import { canCallOfficialApis } from "./sources/apiUrl";
import { fetchPlayerScores, type PlayerScores, type ScorePlatform } from "./sources/playerScores";

/**
 * Keeps the configured player's ranked scores in memory, to compute the live PP gain.
 * Loaded at boot and when the player ID changes, then re-read a few seconds after each finished
 * song so that a freshly uploaded score is taken into account.
 */

export interface PlatformScores extends PlayerScores {
    /** Weighted total of `sortedPP` (the player's current total PP). */
    total: number;
}

export interface PlayerScoresState {
    playerId: string;
    scoresaber: PlatformScores | null;
    scoresaberV3: PlatformScores | null;
    beatleader: PlatformScores | null;
}

const EMPTY: PlayerScoresState = { playerId: "", scoresaber: null, scoresaberV3: null, beatleader: null };

let state: PlayerScoresState = EMPTY;
const listeners = new Set<() => void>();
let requestId = 0;
let activeController: AbortController | null = null;
const refreshTimers = new Set<number>();

function setState(next: PlayerScoresState): void {
    state = next;
    listeners.forEach((listener) => listener());
}

async function loadPlatform(
    platform: ScorePlatform,
    playerId: string,
    signal: AbortSignal,
): Promise<PlatformScores | null> {
    const scores = await fetchPlayerScores(platform, playerId, signal);
    return scores ? { ...scores, total: weightedTotal(scores.sortedPP) } : null;
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === "AbortError";
}

/** Re-reads the player's scores on all platforms. Failures keep the previous data. */
async function refresh(playerId: string): Promise<void> {
    const id = ++requestId;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;

    const [scoresaber, scoresaberV3, beatleader] = await Promise.allSettled([
        loadPlatform("scoresaber", playerId, controller.signal),
        loadPlatform("scoresaberV3", playerId, controller.signal),
        loadPlatform("beatleader", playerId, controller.signal),
    ]);
    if (id !== requestId || controller.signal.aborted) return; // Player changed or superseded meanwhile
    activeController = null;

    const pick = (result: PromiseSettledResult<PlatformScores | null>, previous: PlatformScores | null, name: string) => {
        if (result.status === "fulfilled") return result.value;
        if (!isAbortError(result.reason)) {
            console.warn(`[PP] Could not load ${name} scores (from file:/// this needs the relay, see README):`, result.reason);
        }
        return previous;
    };
    const next: PlayerScoresState = {
        playerId,
        scoresaber: pick(scoresaber, state.scoresaber, "ScoreSaber"),
        scoresaberV3: pick(scoresaberV3, state.scoresaberV3, "ScoreSaber PPv3"),
        beatleader: pick(beatleader, state.beatleader, "BeatLeader"),
    };
    console.info(
        `[PP] Player ${playerId}: ScoreSaber ${next.scoresaber?.total.toFixed(2) ?? "-"}pp, ` +
            `PPv3 ${next.scoresaberV3?.total.toFixed(2) ?? "-"}pp, ` +
            `BeatLeader ${next.beatleader?.total.toFixed(2) ?? "-"}pp`,
    );
    setState(next);
}

function clearTimers(): void {
    refreshTimers.forEach((timer) => window.clearTimeout(timer));
    refreshTimers.clear();
}

/**
 * Fake profile for the simulator, so the PP gain can be previewed without a player ID.
 * Ignored when a real player ID is configured.
 */
export function setPreviewPlayerScores(enabled: boolean): void {
    if (state.playerId) return;
    if (!enabled) {
        setState(EMPTY);
        return;
    }
    const sortedPP = Array.from({ length: 300 }, (_, i) => 400 * 0.993 ** i);
    const preview: PlatformScores = { sortedPP, byMap: new Map(), total: weightedTotal(sortedPP) };
    setState({
        playerId: "",
        scoresaber: preview,
        scoresaberV3: preview,
        beatleader: preview,
    });
}

export const playerScoresStore = {
    getState: (): PlayerScoresState => state,
    subscribe(listener: () => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
};

/**
 * Follows the player ID option and the game, and keeps the player's scores up to date.
 * Call once at boot; returns an unsubscribe function.
 */
export function startPlayerScoresSync(): () => void {
    let playerId = "";
    let finishedCount = gameStore.getState().finishedCount;
    let warnedRelay = false;

    const onOptions = () => {
        const next = optionsStore.getSnapshot().playerId;
        if (next === playerId) return;
        playerId = next;
        clearTimers();
        requestId++;
        activeController?.abort();
        activeController = null;
        setState({ ...EMPTY, playerId });
        if (!playerId) return;
        if (!canCallOfficialApis()) {
            if (!warnedRelay) {
                warnedRelay = true;
                console.warn("[PP] Player scores disabled on file:/// without SCORE_RELAY_URL (see README).");
            }
            return;
        }
        void refresh(playerId);
    };

    const onGame = () => {
        const nextFinished = gameStore.getState().finishedCount;
        if (nextFinished === finishedCount) return;
        finishedCount = nextFinished;
        if (!playerId || !canCallOfficialApis()) return;
        // The upload is not instant: read the scores again once it had time to land
        clearTimers();
        for (const delay of PLAYER_SCORES_REFRESH_DELAYS_MS) {
            const timer = window.setTimeout(() => {
                refreshTimers.delete(timer);
                void refresh(playerId);
            }, delay);
            refreshTimers.add(timer);
        }
    };

    onOptions();
    const unsubscribeOptions = optionsStore.subscribe(onOptions);
    const unsubscribeGame = gameStore.subscribe(onGame);
    return () => {
        unsubscribeOptions();
        unsubscribeGame();
        activeController?.abort();
        activeController = null;
        clearTimers();
    };
}
