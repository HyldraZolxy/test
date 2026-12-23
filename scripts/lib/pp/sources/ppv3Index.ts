import {
    HOSTED_PPV3_INDEX_URL,
    INDEX_FETCH_TIMEOUT_MS,
    PPV3_INDEX_RETRY_COOLDOWN_MS,
    RANKED_INDEX_TTL_MS,
} from "../../config";
import type { Curve } from "../curves";
import { round2 } from "../curves";
import { mapKey, type MapRef } from "../mapKey";
import type { RankedPlatformData, ScoreSaberV3MapInfo } from "../types";
import { fetchSignal } from "./apiUrl";

/**
 * Compact index of every ScoreSaber PPv3 (Realm 2) ranked difficulty and its simplified curve,
 * usable from `file:///` (served by GitHub with open CORS).
 *
 * Cached in IndexedDB instead of localStorage because the uncompressed JSON is ~4-5 MB.
 */

export const PPV3_INDEX_VERSION = 1;
/** Target max vertical curve approximation error in PP when simplifying raw API curves. */
export const PPV3_CURVE_TOLERANCE_PP = 0.25;

/** Compact row: `[leaderboardId, stars, maxPP, positiveModifiersFlag (0|1), x0, y0, x1, y1, ...]`. */
export type PPv3Row = number[];
/** Optional BeatLeader 3-axis ratings per map key: `[accRating, passRating, techRating, nps]`. */
export type PPv3FeatureTuple = [number, number, number, number];

export interface PPv3IndexFile {
    version: typeof PPV3_INDEX_VERSION;
    generatedAt: string;
    maps: Record<string, PPv3Row>;
    positiveModifierCurves?: Record<string, number[]>;
    features?: Record<string, PPv3FeatureTuple>;
}

const round5 = (value: number) => Math.round(value * 1e5) / 1e5;
const round4 = (value: number) => Math.round(value * 1e4) / 1e4;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// --- Simplification & encoding (shared with scripts/build-ppv3-index.ts) ---

/**
 * Iterative vertical-error Douglas-Peucker simplification.
 * Bounds `|y - lerp(x)|` directly, which maps linearly to PP error.
 */
export function simplifyCurve(points: Curve, maxYError: number): [number, number][] {
    if (points.length <= 2) return points.map(([x, y]) => [x, y]);

    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack: [number, number][] = [[0, points.length - 1]];

    while (stack.length > 0) {
        const [start, end] = stack.pop()!;
        const [x1, y1] = points[start];
        const [x2, y2] = points[end];
        let maxErr = 0;
        let splitIdx = -1;

        for (let i = start + 1; i < end; i++) {
            const [x, y] = points[i];
            const predicted = x1 === x2 ? y1 : y1 + ((x - x1) / (x2 - x1)) * (y2 - y1);
            const err = Math.abs(y - predicted);
            if (err > maxErr) {
                maxErr = err;
                splitIdx = i;
            }
        }

        if (maxErr > maxYError && splitIdx !== -1) {
            keep[splitIdx] = 1;
            stack.push([start, splitIdx], [splitIdx, end]);
        }
    }

    const simplified: [number, number][] = [];
    for (let i = 0; i < points.length; i++) {
        if (keep[i]) simplified.push([points[i][0], points[i][1]]);
    }
    return simplified;
}

/** Simplifies and flattens a curve to `[x0, y0, x1, y1, ...]` with 5-decimal x and 4-decimal y. */
export function encodeCurveFlat(curve: Curve, maxPP: number, tolerancePP = PPV3_CURVE_TOLERANCE_PP): number[] {
    const maxYError = maxPP > 0 ? tolerancePP / maxPP : 0.001;
    const simplified = simplifyCurve(curve, maxYError);
    const flat: number[] = [];
    for (const [x, y] of simplified) {
        flat.push(round5(x), round4(y));
    }
    return flat;
}

/** Decodes a flat `[x0, y0, x1, y1, ...]` array back into coordinate pairs. */
export function decodeCurveFlat(flat: readonly number[], offset = 0): [number, number][] {
    const pairs: [number, number][] = [];
    for (let i = offset; i + 1 < flat.length; i += 2) {
        const x = flat[i];
        const y = flat[i + 1];
        if (Number.isFinite(x) && Number.isFinite(y)) pairs.push([x, y]);
    }
    return pairs;
}

export function encodePPv3Row(
    leaderboardId: number,
    info: ScoreSaberV3MapInfo,
    tolerancePP = PPV3_CURVE_TOLERANCE_PP,
): PPv3Row {
    return [
        leaderboardId,
        round2(info.stars),
        round2(info.maxPP),
        info.positiveModifiers ? 1 : 0,
        ...encodeCurveFlat(info.curve, info.maxPP, tolerancePP),
    ];
}

export function decodePPv3Row(row: PPv3Row, posCurveFlat?: readonly number[]): ScoreSaberV3MapInfo | null {
    if (!Array.isArray(row) || row.length < 8) return null;
    const [, stars, maxPP, posFlag] = row;
    if (!Number.isFinite(stars) || !Number.isFinite(maxPP) || stars <= 0 || maxPP <= 0) return null;
    const curve = decodeCurveFlat(row, 4);
    if (curve.length < 2) return null;
    const posCurve = Array.isArray(posCurveFlat) ? decodeCurveFlat(posCurveFlat) : [];
    return {
        stars,
        maxPP,
        positiveModifiers: posFlag === 1,
        curve,
        positiveModifierCurve: posCurve.length >= 2 ? posCurve : null,
    };
}

export function isPPv3IndexFile(data: unknown): data is PPv3IndexFile {
    if (!isRecord(data)) return false;
    if (data.version !== PPV3_INDEX_VERSION) return false;
    if (typeof data.generatedAt !== "string") return false;
    if (!isRecord(data.maps)) return false;
    if (data.positiveModifierCurves !== undefined && !isRecord(data.positiveModifierCurves)) return false;
    if (data.features !== undefined && !isRecord(data.features)) return false;
    return true;
}

/** Looks a map up in an already-loaded PPv3 index. */
export function lookupPPv3IndexData(
    index: PPv3IndexFile,
    ref: MapRef,
): RankedPlatformData<ScoreSaberV3MapInfo> | null {
    const key = mapKey(ref);
    const row = index.maps[key];
    if (!Array.isArray(row)) return null;
    const info = decodePPv3Row(row, index.positiveModifierCurves?.[key]);
    return info ? { info, source: "index" } : null;
}

// --- Client-side loading and IndexedDB caching ---

const CACHE_DB_NAME = "BeatSaberOverlayCacheDB";
const CACHE_DB_VERSION = 1;
const CACHE_STORE_NAME = "cache";
const CACHE_KEY = "ppv3_index_v1";

interface LoadedPPv3Index {
    fetchedAt: number;
    index: PPv3IndexFile;
}

let cacheDbPromise: Promise<IDBDatabase> | null = null;
let loaded: LoadedPPv3Index | null = null;
let cacheReadDone = false;
let refreshing: Promise<LoadedPPv3Index> | null = null;
let lastFailedAt = 0;

function openCacheDB(): Promise<IDBDatabase> {
    if (cacheDbPromise) return cacheDbPromise;
    cacheDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        if (typeof indexedDB === "undefined") {
            reject(new Error("IndexedDB is not available"));
            return;
        }
        const req = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(CACHE_STORE_NAME)) {
                req.result.createObjectStore(CACHE_STORE_NAME);
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => {
                db.close();
                cacheDbPromise = null;
            };
            resolve(db);
        };
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error("IndexedDB cache open blocked"));
    }).catch((err) => {
        cacheDbPromise = null;
        throw err;
    });
    return cacheDbPromise;
}

async function readCache(): Promise<LoadedPPv3Index | null> {
    try {
        const db = await openCacheDB();
        const value = await new Promise<unknown>((resolve, reject) => {
            const req = db.transaction(CACHE_STORE_NAME, "readonly").objectStore(CACHE_STORE_NAME).get(CACHE_KEY);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        if (!isRecord(value) || typeof value.fetchedAt !== "number" || !isPPv3IndexFile(value.index)) return null;
        return { fetchedAt: value.fetchedAt, index: value.index };
    } catch {
        return null;
    }
}

async function writeCache(value: LoadedPPv3Index): Promise<void> {
    try {
        const db = await openCacheDB();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(CACHE_STORE_NAME, "readwrite");
            tx.objectStore(CACHE_STORE_NAME).put(value, CACHE_KEY);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    } catch {
        // Storage unavailable or full: index stays in memory
    }
}

async function downloadHostedPPv3Index(): Promise<PPv3IndexFile> {
    const res = await fetch(HOSTED_PPV3_INDEX_URL, { signal: fetchSignal(INDEX_FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data: unknown = await res.json();
    if (!isPPv3IndexFile(data)) throw new Error("Unexpected PPv3 index format");
    return data;
}

function refresh(): Promise<LoadedPPv3Index> {
    refreshing ??= (async () => {
        try {
            const value: LoadedPPv3Index = { fetchedAt: Date.now(), index: await downloadHostedPPv3Index() };
            loaded = value;
            lastFailedAt = 0;
            void writeCache(value);
            console.info(`[PP] Hosted PPv3 index loaded (generated ${value.index.generatedAt})`);
            return value;
        } catch (err) {
            lastFailedAt = Date.now();
            throw err;
        }
    })().finally(() => {
        refreshing = null;
    });
    return refreshing;
}

async function getIndex(): Promise<LoadedPPv3Index> {
    if (!loaded && !cacheReadDone) {
        cacheReadDone = true;
        loaded = await readCache();
    }
    if (!loaded) {
        if (lastFailedAt > 0 && Date.now() - lastFailedAt < PPV3_INDEX_RETRY_COOLDOWN_MS) {
            throw new Error("PPv3 index unavailable (cooling down)");
        }
        return refresh();
    }
    if (Date.now() - loaded.fetchedAt > RANKED_INDEX_TTL_MS && Date.now() - lastFailedAt >= PPV3_INDEX_RETRY_COOLDOWN_MS) {
        refresh().catch((err) => console.warn("[PP] PPv3 index refresh failed, keeping the cached one:", err));
    }
    return loaded;
}

/**
 * Returns the full PPv3 index (loaded from IndexedDB cache or downloaded from GitHub).
 * Rejects when the index cannot be loaded at all.
 */
export async function loadPPv3Index(): Promise<PPv3IndexFile> {
    return (await getIndex()).index;
}

/**
 * ScoreSaber PPv3 ranked data of a map from the hosted index.
 * Rejects when the index cannot be loaded at all (offline / not yet published and nothing cached).
 */
export async function lookupPPv3Index(ref: MapRef): Promise<RankedPlatformData<ScoreSaberV3MapInfo> | null> {
    const { index } = await getIndex();
    return lookupPPv3IndexData(index, ref);
}
