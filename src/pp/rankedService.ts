import { RANKED_CACHE_MAX_ENTRIES } from "../config";
import { gameStore } from "../game/store";
import { makeMapRef, mapKey, type MapRef } from "./mapKey";
import { canCallOfficialApis } from "./sources/apiUrl";
import { fetchBeatLeaderMap } from "./sources/beatleaderApi";
import { fetchBeatSaverStars } from "./sources/beatsaverApi";
import { lookupPPv3Index } from "./sources/ppv3Index";
import { lookupRankedIndex, type RankedIndexEntry } from "./sources/rankedIndex";
import { fetchScoreSaberMap } from "./sources/scoresaberApi";
import { fetchScoreSaberV3Map } from "./sources/scoresaberV3Api";
import type { MapRankedData, RankedPlatformData } from "./types";

/**
 * Resolves the ranked data of the map being played and exposes it as a store.
 *
 * Each platform goes down this chain and stops at the first source that answers
 * (an answer of "not ranked" is final, only unreachable sources are skipped):
 * 1. official API (skipped on file:/// without a relay to avoid CORS errors);
 * 2. ranked index (hosted index, else SongDetails dump);
 * 3. BeatSaver (possibly stale stars).
 */

export interface RankedState {
    data: MapRankedData | null;
    isLoading: boolean;
}

type PlatformResolution<T> = { resolved: true; data: RankedPlatformData<T> | null } | { resolved: false };

const IDLE: RankedState = { data: null, isLoading: false };

let state: RankedState = IDLE;
const listeners = new Set<() => void>();
/** LRU cache: Map iteration order is insertion order. */
const cache = new Map<string, MapRankedData>();
/** Static data served without network (e.g. the mock song). */
const staticData = new Map<string, MapRankedData>();
/** Incremented on every request: responses of outdated requests are dropped. */
let requestId = 0;
let activeController: AbortController | null = null;

function setState(next: RankedState): void {
    state = next;
    listeners.forEach((listener) => listener());
}

function remember(data: MapRankedData): void {
    cache.delete(data.key);
    cache.set(data.key, data);
    if (cache.size > RANKED_CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Walks the source chain of one platform. */
async function resolvePlatform<T>(
    label: string,
    fromApi: (() => Promise<T | null>) | null,
    fromIndex: () => Promise<RankedPlatformData<T> | null>,
    fromBeatSaver: (() => Promise<T | null>) | null,
    signal: AbortSignal,
): Promise<PlatformResolution<T>> {
    if (fromApi) {
        try {
            const info = await fromApi();
            return { resolved: true, data: info ? { info, source: "api" } : null };
        } catch {
            if (signal.aborted) return { resolved: false };
            // Official API unreachable: fall back to the ranked index
        }
    }
    try {
        return { resolved: true, data: await fromIndex() };
    } catch (err) {
        if (signal.aborted) return { resolved: false };
        if (!fromBeatSaver) return { resolved: false };
        console.warn(`[PP] Ranked index unavailable for ${label}, using BeatSaver:`, err);
    }
    try {
        const info = await fromBeatSaver();
        return { resolved: true, data: info ? { info, source: "beatsaver" } : null };
    } catch (err) {
        if (!signal.aborted) {
            console.warn(`[PP] No ranked data source reachable for ${label}:`, err);
        }
        return { resolved: false };
    }
}

/** Fetches (or reuses) the ranked data of a map difficulty and publishes it. */
export async function loadRankedData(ref: MapRef): Promise<void> {
    const key = mapKey(ref);
    const id = ++requestId;
    activeController?.abort();

    const staticEntry = staticData.get(key);
    if (staticEntry) {
        activeController = null;
        setState({ data: staticEntry, isLoading: false });
        return;
    }

    const cached = cache.get(key);
    if (cached) {
        activeController = null;
        remember(cached);
        setState({ data: cached, isLoading: false });
        return;
    }

    const controller = new AbortController();
    activeController = controller;
    setState({ data: null, isLoading: true });

    const useOfficialApis = canCallOfficialApis();

    // Share the fallback requests between both platforms (do not abort the shared index download)
    let indexPromise: Promise<RankedIndexEntry> | null = null;
    let beatsaverPromise: ReturnType<typeof fetchBeatSaverStars> | null = null;
    const index = () => (indexPromise ??= lookupRankedIndex(ref));
    const beatsaver = () => (beatsaverPromise ??= fetchBeatSaverStars(ref, controller.signal));

    const [ss, ssV3, bl] = await Promise.all([
        resolvePlatform(
            `ScoreSaber ${key}`,
            useOfficialApis ? () => fetchScoreSaberMap(ref, controller.signal) : null,
            async () => (await index()).scoresaber,
            async () => (await beatsaver()).scoresaber,
            controller.signal,
        ),
        resolvePlatform(
            `ScoreSaber PPv3 ${key}`,
            useOfficialApis ? () => fetchScoreSaberV3Map(ref, controller.signal) : null,
            () => lookupPPv3Index(ref),
            null,
            controller.signal,
        ),
        resolvePlatform(
            `BeatLeader ${key}`,
            useOfficialApis ? () => fetchBeatLeaderMap(ref, controller.signal) : null,
            async () => (await index()).beatleader,
            async () => (await beatsaver()).beatleader,
            controller.signal,
        ),
    ]);

    if (id !== requestId) return; // Another map started meanwhile
    activeController = null;

    const scoresaber = ss.resolved ? ss.data : null;
    const scoresaberV3 = ssV3.resolved ? ssV3.data : null;
    const beatleader = bl.resolved ? bl.data : null;
    const data: MapRankedData = { key, scoresaber, scoresaberV3, beatleader };
    if (ss.resolved && ssV3.resolved && bl.resolved) remember(data);

    console.info(
        `[PP] ${key}: ScoreSaber ${scoresaber ? `★${scoresaber.info.stars} (${scoresaber.source})` : "unranked"}, ` +
            `PPv3 ${scoresaberV3 ? `★${scoresaberV3.info.stars} (${scoresaberV3.source})` : "unranked"}, ` +
            `BeatLeader ${beatleader ? `★${beatleader.info.stars} (${beatleader.source})` : "unranked"}`,
    );
    setState({ data, isLoading: false });
}

function clear(): void {
    requestId++;
    activeController?.abort();
    activeController = null;
    if (state !== IDLE) setState(IDLE);
}

export const rankedStore = {
    getState: (): RankedState => state,
    subscribe(listener: () => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
};

/** Serves ranked data for a map without any network request (used by the mock song). */
export function registerStaticRankedData(data: MapRankedData): void {
    staticData.set(data.key, data);
}

/**
 * Follows the game store and loads ranked data whenever a new map difficulty starts.
 * Call once at boot; returns an unsubscribe function.
 */
export function startRankedSync(): () => void {
    let currentKey = "";
    const sync = () => {
        const { inSong, beatmap } = gameStore.getState();
        if (!inSong || !beatmap?.songHash) {
            currentKey = "";
            clear();
            return;
        }
        const ref = makeMapRef(beatmap.songHash, beatmap.difficultyEnum || beatmap.difficulty, beatmap.characteristic);
        const key = mapKey(ref);
        if (key === currentKey) return;
        currentKey = key;
        void loadRankedData(ref);
    };
    sync();
    return gameStore.subscribe(sync);
}
