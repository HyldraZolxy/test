import { INITIAL_ENERGY } from "../config";
import { calculateNotesFromMaxScore } from "../utils/format";
import type {
    BeatmapInfo,
    BSEvent,
    ConnectionState,
    EventName,
    GameInfo,
    ModInfo,
    Performance,
} from "./protocol";

/** Full game state derived from the HttpSiraStatus event stream. */
export interface GameState {
    connection: ConnectionState;
    inSong: boolean;
    /** True while the current song is explicitly paused. */
    paused: boolean;
    /** Incremented each time a song finishes. */
    finishedCount: number;
    game: GameInfo | null;
    beatmap: BeatmapInfo | null;
    performance: Performance | null;
    mod: ModInfo | null;
    /** Current energy, 0..1. */
    energy: number;
    lastEvent: EventName | null;
}

export const INITIAL_GAME_STATE: GameState = {
    connection: "disconnected",
    inSong: false,
    paused: false,
    finishedCount: 0,
    game: null,
    beatmap: null,
    performance: null,
    mod: null,
    energy: INITIAL_ENERGY,
    lastEvent: null,
};

/** Events that end the current song and bring the player back to the menu. */
const SONG_END_EVENTS: ReadonlySet<EventName> = new Set(["finished", "failed", "menu"]);

/** Events that change what is on screen and should be rendered without batching. */
export function isLifecycleEvent(event: EventName): boolean {
    return event === "songStart" || SONG_END_EVENTS.has(event);
}

/** Merges defined incoming fields into `prev`, returning `prev` when nothing changed. */
function mergeIfChanged<T extends object>(prev: T | null, incoming: Partial<T>): T {
    if (!prev) return { ...incoming } as T;
    let next: T | null = null;
    for (const key of Object.keys(incoming) as (keyof T)[]) {
        const value = incoming[key];
        if (value === undefined || Object.is(prev[key], value)) continue;
        if (!next) next = { ...prev };
        next[key] = value as T[keyof T];
    }
    return next ?? prev;
}

/**
 * Applies the connection state reported by the event source.
 * Leaving the "connected" state also leaves the song.
 */
export function reduceConnection(state: GameState, connection: ConnectionState): GameState {
    if (state.connection === connection) return state;
    return {
        ...state,
        connection,
        inSong: connection === "connected" ? state.inSong : false,
        paused: connection === "connected" ? state.paused : false,
    };
}

/**
 * Pure reducer: folds one HttpSiraStatus event into the game state.
 * Returns the same reference when nothing changed.
 */
export function reduceEvent(state: GameState, data: BSEvent): GameState {
    const incoming = data.status ?? {};
    const isSongStart = data.event === "songStart";
    const isSongEnd = SONG_END_EVENTS.has(data.event);
    const isMenu = data.event === "menu";
    const isSignificantEvent =
        isLifecycleEvent(data.event) ||
        data.event === "pause" ||
        data.event === "resume" ||
        data.event === "softFailed";

    // 1. In-song flag: only explicit signals enter a song. Gameplay events never do: HttpSiraStatus can
    //    deliver a few late ones after "menu", which would bring the HUD back. Opening the overlay
    //    mid-song still works because the "hello" event carries `game.scene === "Song"`.
    let inSong = state.inSong;
    if (isSongStart) inSong = true;
    else if (isSongEnd) inSong = false;

    if (incoming.game?.scene === "Menu") inSong = false;
    else if (incoming.game?.scene === "Song") inSong = true;

    // 2. Explicit pause state and finished counter
    let paused = state.paused;
    if (isSongStart || isSongEnd || data.event === "resume") paused = false;
    else if (data.event === "pause") paused = true;
    if (incoming.beatmap && "paused" in incoming.beatmap && incoming.beatmap.paused !== undefined) {
        if (incoming.beatmap.paused != null) paused = true;
        else if (data.event !== "pause") paused = false;
    }

    const finishedCount = data.event === "finished" ? state.finishedCount + 1 : state.finishedCount;

    // 3. Game info, with the scene kept consistent with lifecycle events
    let game = state.game;
    if (incoming.game) game = mergeIfChanged(state.game, incoming.game);
    if (isSongStart) {
        if (
            !game ||
            game.scene !== "Song" ||
            game.pluginVersion === undefined ||
            game.gameVersion === undefined ||
            game.mode === undefined
        ) {
            game = {
                pluginVersion: game?.pluginVersion ?? "",
                gameVersion: game?.gameVersion ?? "",
                mode: game?.mode ?? "Solo",
                scene: "Song",
            };
        }
    } else if (isSongEnd && game && game.scene !== "Menu") {
        game = { ...game, scene: "Menu" };
    }

    // 4. Modifiers (needed before beatmap to recover the note count)
    let mod = state.mod;
    if (incoming.mod !== undefined) mod = mergeIfChanged(state.mod, incoming.mod);

    // 5. Beatmap (reset cleanly on songStart so restarts never leak previous map data)
    let beatmap = state.beatmap;
    if (incoming.beatmap === null) {
        beatmap = null;
    } else if (incoming.beatmap !== undefined) {
        if (isSongStart) {
            let notesCount = incoming.beatmap.notesCount || 0;
            if (!notesCount && incoming.beatmap.maxScore) {
                notesCount = calculateNotesFromMaxScore(incoming.beatmap.maxScore, mod?.multiplier ?? 1);
            }
            beatmap = { ...incoming.beatmap, notesCount } as BeatmapInfo;
        } else {
            let notesCount = incoming.beatmap.notesCount || state.beatmap?.notesCount || 0;
            const maxScore = incoming.beatmap.maxScore || state.beatmap?.maxScore;
            if (!notesCount && maxScore) {
                notesCount = calculateNotesFromMaxScore(maxScore, mod?.multiplier ?? 1);
            }
            beatmap = mergeIfChanged(state.beatmap, { ...incoming.beatmap, notesCount });
        }
    }
    if (isMenu) beatmap = null;

    // 6. Performance (reset cleanly on songStart so restarts never leak previous run data)
    let performance = state.performance;
    if (isSongStart) {
        performance = incoming.performance ? ({ ...incoming.performance } as Performance) : null;
    } else if (incoming.performance !== undefined) {
        performance = incoming.performance ? mergeIfChanged(state.performance, incoming.performance) : null;
    }
    if (data.event === "softFailed" && performance && !performance.softFailed) {
        performance = { ...performance, softFailed: true };
    }
    if (isMenu) performance = null;

    // 7. Energy: explicit values first, then lifecycle overrides
    let energy = state.energy;
    const perfEnergy = incoming.performance?.energy;
    if (typeof perfEnergy === "number") energy = perfEnergy;
    else if (data.event === "energyChanged" && typeof incoming.energy === "number") energy = incoming.energy;
    if (isSongStart) energy = INITIAL_ENERGY;
    if (data.event === "failed") energy = 0;

    const domainChanged =
        inSong !== state.inSong ||
        paused !== state.paused ||
        finishedCount !== state.finishedCount ||
        game !== state.game ||
        mod !== state.mod ||
        beatmap !== state.beatmap ||
        performance !== state.performance ||
        energy !== state.energy;

    if (!domainChanged && (!isSignificantEvent || data.event === state.lastEvent)) {
        return state;
    }

    return {
        connection: state.connection,
        inSong,
        paused,
        finishedCount,
        game,
        beatmap,
        performance,
        mod,
        energy,
        lastEvent: isSignificantEvent ? data.event : state.lastEvent,
    };
}
