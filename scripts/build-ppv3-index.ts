/**
 * Builds the ScoreSaber PPv3 (Realm 2) ranked curve index (scripts/lib/pp/sources/ppv3Index.ts),
 * published by .github/workflows/ranked-index.yml alongside ranked-index.json.
 *
 * Performs incremental updates when PREVIOUS_PPV3_INDEX_URL is set: only new maps or maps
 * whose leaderboardId, stars, or positiveModifiers flag changed are re-fetched from `/pp-curve`.
 *
 * Usage: npm run build:ppv3-index -- [output file] [--limit N]
 * Env: PREVIOUS_PPV3_INDEX_URL (optional) — previously published ppv3-index.json.
 */
import { writeFileSync } from "node:fs";
import { round2 } from "./lib/pp/curves";
import { mapKey, normalizeCharacteristic, normalizeDifficulty } from "./lib/pp/mapKey";
import {
    encodeCurveFlat,
    encodePPv3Row,
    isPPv3IndexFile,
    PPV3_INDEX_VERSION,
    type PPv3FeatureTuple,
    type PPv3IndexFile,
    type PPv3Row,
} from "./lib/pp/sources/ppv3Index";

const args = process.argv.slice(2);
let output = "ppv3-index.json";
let limit: number | null = null;
for (let i = 0; i < args.length; i++) {
    if (args[i] === "--limit" && args[i + 1]) {
        const parsed = Number(args[++i]);
        if (Number.isInteger(parsed) && parsed > 0) limit = parsed;
    } else if (!args[i].startsWith("--")) {
        output = args[i];
    }
}

const PREVIOUS_INDEX_URL = process.env.PREVIOUS_PPV3_INDEX_URL;

const SCORESABER_ORIGIN = "https://scoresaber.com";
const PPV3_REALM_ID = 2;
const PAGE_SIZE = 100;
const MIN_PPV3_ENTRIES = 3000;

const CURVE_CONCURRENCY = 3;
const PAGE_DELAY_MS = 150;
const CURVE_DELAY_MS = 150;
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000];
const REQUEST_HEADERS = {
    "User-Agent": "beat-saber-overlay-ranked-index/1.0 (GitHub Actions; +https://github.com)",
    Accept: "application/json",
};

interface LeaderboardsPage {
    metadata?: { totalPages?: number; totalItems?: number };
    data?: {
        id?: number;
        map?: { hash?: string };
        difficulty?: { difficulty?: number; gameMode?: string };
        realm?: {
            leaderboardStatus?: string;
            stars?: number;
            positiveModifiers?: boolean;
        };
    }[];
}

interface CurveResponse {
    maxPP?: number;
    curve?: unknown;
    positiveModifierCurve?: unknown;
}

interface RankedTarget {
    key: string;
    leaderboardId: number;
    stars: number;
    positiveModifiers: boolean;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let sharedCooldownUntil = 0;

async function waitForCooldown(): Promise<void> {
    const remaining = sharedCooldownUntil - Date.now();
    if (remaining > 0) await sleep(remaining);
}

function parseRetryAfterMs(header: string | null): number | null {
    if (!header) return null;
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
    const dateMs = Date.parse(header);
    if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
    return null;
}

async function fetchJson<T>(url: string): Promise<T | null> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
        await waitForCooldown();
        try {
            const res = await fetch(url, {
                headers: REQUEST_HEADERS,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });
            if (res.status === 404) return null;
            if (res.ok) return (await res.json()) as T;

            if (res.status === 429) {
                const retryMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? RETRY_DELAYS_MS[attempt] ?? 30_000;
                sharedCooldownUntil = Math.max(sharedCooldownUntil, Date.now() + retryMs);
                lastError = new Error(`HTTP 429 for ${url} (retry in ${retryMs}ms)`);
                if (attempt < RETRY_DELAYS_MS.length) continue;
            } else if (res.status >= 500) {
                lastError = new Error(`HTTP ${res.status} for ${url}`);
                if (attempt < RETRY_DELAYS_MS.length) {
                    await sleep(RETRY_DELAYS_MS[attempt]);
                    continue;
                }
            } else {
                throw new Error(`HTTP ${res.status} for ${url}`);
            }
        } catch (err) {
            lastError = err;
            if (attempt < RETRY_DELAYS_MS.length) {
                await sleep(RETRY_DELAYS_MS[attempt]);
                continue;
            }
        }
    }
    throw lastError;
}

function parseCurvePoints(raw: unknown): [number, number][] {
    if (!Array.isArray(raw)) return [];
    const points: [number, number][] = [];
    for (const item of raw) {
        if (
            Array.isArray(item) &&
            item.length >= 2 &&
            typeof item[0] === "number" &&
            typeof item[1] === "number" &&
            Number.isFinite(item[0]) &&
            Number.isFinite(item[1])
        ) {
            points.push([item[0], item[1]]);
        }
    }
    return points;
}

async function loadPreviousIndex(): Promise<PPv3IndexFile | null> {
    if (!PREVIOUS_INDEX_URL) return null;
    try {
        const res = await fetch(PREVIOUS_INDEX_URL, {
            headers: REQUEST_HEADERS,
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const data: unknown = await res.json();
        if (!isPPv3IndexFile(data)) return null;
        console.log(
            `Loaded previous PPv3 index (${Object.keys(data.maps).length} maps, generated ${data.generatedAt})`,
        );
        return data;
    } catch {
        return null;
    }
}

async function listRankedTargets(): Promise<RankedTarget[]> {
    const targets: RankedTarget[] = [];
    const seen = new Set<string>();

    for (let page = 1; ; page++) {
        const url = `${SCORESABER_ORIGIN}/api/v2/leaderboards?realmId=${PPV3_REALM_ID}&status=RANKED&limit=${PAGE_SIZE}&page=${page}`;
        const body = await fetchJson<LeaderboardsPage>(url);
        const rows = body?.data ?? [];
        if (rows.length === 0) break;

        for (const item of rows) {
            const lbId = item.id;
            const hash = item.map?.hash;
            const diff = item.difficulty?.difficulty;
            const gameMode = item.difficulty?.gameMode;
            const stars = item.realm?.stars;
            if (
                typeof lbId !== "number" ||
                typeof hash !== "string" ||
                !hash.trim() ||
                typeof diff !== "number" ||
                typeof gameMode !== "string" ||
                typeof stars !== "number" ||
                !Number.isFinite(stars) ||
                stars <= 0
            ) {
                continue;
            }
            const key = mapKey({
                hash: hash.toUpperCase(),
                difficulty: normalizeDifficulty(String(diff)),
                characteristic: normalizeCharacteristic(gameMode.replace(/^Solo/, "")),
            });
            if (seen.has(key)) continue;
            seen.add(key);
            targets.push({
                key,
                leaderboardId: lbId,
                stars: round2(stars),
                positiveModifiers: item.realm?.positiveModifiers === true,
            });
            if (limit !== null && targets.length >= limit) return targets;
        }

        const totalPages = body?.metadata?.totalPages;
        if (typeof totalPages === "number" && page >= totalPages) break;
        if (rows.length < PAGE_SIZE) break;
        await sleep(PAGE_DELAY_MS);
    }

    return targets;
}

const sortKeys = <T>(record: Record<string, T>) =>
    Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

const previous = await loadPreviousIndex();
const targets = await listRankedTargets();
if (limit === null && targets.length < MIN_PPV3_ENTRIES) {
    throw new Error(`Suspicious PPv3 list: only ${targets.length} ranked maps returned`);
}

const maps: Record<string, PPv3Row> = {};
const positiveModifierCurves: Record<string, number[]> = {};
const toFetch: RankedTarget[] = [];
let reused = 0;

for (const target of targets) {
    const prevRow = previous?.maps[target.key];
    const posFlag = target.positiveModifiers ? 1 : 0;
    if (
        Array.isArray(prevRow) &&
        prevRow.length >= 8 &&
        prevRow[0] === target.leaderboardId &&
        prevRow[1] === target.stars &&
        prevRow[3] === posFlag
    ) {
        maps[target.key] = prevRow;
        const prevPosCurve = previous?.positiveModifierCurves?.[target.key];
        if (target.positiveModifiers && Array.isArray(prevPosCurve) && prevPosCurve.length >= 4) {
            positiveModifierCurves[target.key] = prevPosCurve;
        }
        reused++;
    } else {
        toFetch.push(target);
    }
}

console.log(`PPv3 targets: ${targets.length} total, ${reused} reused, ${toFetch.length} to fetch`);

let nextIdx = 0;
let fetched = 0;
let skipped = 0;
let completed = 0;

async function worker(): Promise<void> {
    while (true) {
        const idx = nextIdx++;
        if (idx >= toFetch.length) return;
        const target = toFetch[idx];
        try {
            const url = `${SCORESABER_ORIGIN}/api/v2/realms/${PPV3_REALM_ID}/pp-curve?leaderboardId=${target.leaderboardId}`;
            const body = await fetchJson<CurveResponse>(url);
            const curve = parseCurvePoints(body?.curve);
            const maxPP = body?.maxPP;
            if (!body || curve.length < 2 || typeof maxPP !== "number" || !Number.isFinite(maxPP) || maxPP <= 0) {
                skipped++;
            } else {
                const posCurve = parseCurvePoints(body.positiveModifierCurve);
                const info = {
                    stars: target.stars,
                    maxPP,
                    positiveModifiers: target.positiveModifiers,
                    curve,
                    positiveModifierCurve: posCurve.length >= 2 ? posCurve : null,
                };
                maps[target.key] = encodePPv3Row(target.leaderboardId, info);
                if (target.positiveModifiers && info.positiveModifierCurve) {
                    positiveModifierCurves[target.key] = encodeCurveFlat(info.positiveModifierCurve, maxPP);
                }
                fetched++;
            }
        } catch (err) {
            console.warn(`[PPv3] Failed to fetch curve for ${target.key} (#${target.leaderboardId}):`, err);
            skipped++;
        }
        completed++;
        if (completed % 250 === 0 || completed === toFetch.length) {
            console.log(`Progress: ${completed}/${toFetch.length} (fetched: ${fetched}, skipped: ${skipped})`);
        }
        await sleep(CURVE_DELAY_MS);
    }
}

await Promise.all(Array.from({ length: Math.min(CURVE_CONCURRENCY, toFetch.length) }, () => worker()));

const BEATLEADER_ORIGIN = "https://api.beatleader.com";
const BL_PAGE_SIZE = 100;
const BL_HASH_FALLBACK_CAP = 350;
const BL_HASH_CONCURRENCY = 4;

interface BeatLeaderDiff {
    difficultyName?: string;
    modeName?: string;
    accRating?: number;
    passRating?: number;
    techRating?: number;
    nps?: number;
}

interface BeatLeaderMap {
    hash?: string;
    difficulties?: BeatLeaderDiff[];
}

interface BeatLeaderMapsPage {
    metadata?: { total?: number; itemsPerPage?: number };
    data?: BeatLeaderMap[];
}

function storeBeatLeaderDiffs(
    map: BeatLeaderMap,
    validKeys: Set<string>,
    features: Record<string, PPv3FeatureTuple>,
): number {
    const hash = typeof map.hash === "string" ? map.hash.trim().toUpperCase() : "";
    if (!hash || !Array.isArray(map.difficulties)) return 0;

    let added = 0;
    for (const d of map.difficulties) {
        if (typeof d.difficultyName !== "string" || typeof d.modeName !== "string") continue;
        const key = mapKey({
            hash,
            difficulty: normalizeDifficulty(d.difficultyName),
            characteristic: normalizeCharacteristic(d.modeName),
        });
        if (!validKeys.has(key) || features[key]) continue;

        const acc = typeof d.accRating === "number" && Number.isFinite(d.accRating) ? d.accRating : 0;
        const pass = typeof d.passRating === "number" && Number.isFinite(d.passRating) ? d.passRating : 0;
        const tech = typeof d.techRating === "number" && Number.isFinite(d.techRating) ? d.techRating : 0;
        const nps = typeof d.nps === "number" && Number.isFinite(d.nps) ? d.nps : 0;
        if (acc <= 0 && pass <= 0 && tech <= 0) continue;

        features[key] = [round2(acc), round2(pass), round2(tech), round2(nps)];
        added++;
    }
    return added;
}

async function fetchBeatLeaderFeatures(
    validKeys: Set<string>,
    previousFeatures?: Record<string, PPv3FeatureTuple>,
): Promise<Record<string, PPv3FeatureTuple>> {
    const features: Record<string, PPv3FeatureTuple> = {};
    let reused = 0;

    if (previousFeatures) {
        for (const key of validKeys) {
            const prev = previousFeatures[key];
            if (Array.isArray(prev) && prev.length >= 4) {
                features[key] = [prev[0], prev[1], prev[2], prev[3]];
                reused++;
            }
        }
    }

    let bulkAdded = 0;
    try {
        // Bulk pass over BeatLeader ranked maps (usually ~17 pages total).
        for (let page = 1; page <= 40; page++) {
            const url = `${BEATLEADER_ORIGIN}/maps?count=${BL_PAGE_SIZE}&type=ranked&page=${page}`;
            const body = await fetchJson<BeatLeaderMapsPage>(url);
            const rows = body?.data ?? [];
            if (rows.length === 0) break;

            for (const item of rows) {
                bulkAdded += storeBeatLeaderDiffs(item, validKeys, features);
            }

            const total = body?.metadata?.total;
            if (typeof total === "number" && page * BL_PAGE_SIZE >= total) break;
            if (rows.length < BL_PAGE_SIZE) break;
            await sleep(PAGE_DELAY_MS);
        }
    } catch (err) {
        console.warn("[PPv3/BL] Bulk BeatLeader ranked fetch failed, keeping partial features:", err);
    }

    // Incremental per-hash fallback for remaining PPv3 maps missing BeatLeader ratings.
    const missingHashes = new Set<string>();
    for (const key of validKeys) {
        if (features[key]) continue;
        const hash = key.split("_")[0];
        if (hash) missingHashes.add(hash);
    }

    const fallbackHashes = Array.from(missingHashes).slice(0, limit !== null ? Math.min(limit, 10) : BL_HASH_FALLBACK_CAP);
    let fallbackIdx = 0;
    let fallbackAdded = 0;

    async function blWorker(): Promise<void> {
        while (true) {
            const idx = fallbackIdx++;
            if (idx >= fallbackHashes.length) return;
            const hash = fallbackHashes[idx];
            try {
                const body = await fetchJson<BeatLeaderMap>(`${BEATLEADER_ORIGIN}/map/hash/${hash.toLowerCase()}`);
                if (body) fallbackAdded += storeBeatLeaderDiffs(body, validKeys, features);
            } catch {
                // Non-fatal: map simply stays without BeatLeader features
            }
            await sleep(CURVE_DELAY_MS);
        }
    }

    if (fallbackHashes.length > 0) {
        await Promise.all(Array.from({ length: Math.min(BL_HASH_CONCURRENCY, fallbackHashes.length) }, () => blWorker()));
    }

    console.log(
        `[PPv3/BL] Features: ${Object.keys(features).length}/${validKeys.size} keys ` +
            `(reused: ${reused}, bulk: ${bulkAdded}, fallback: ${fallbackAdded})`,
    );
    return features;
}

const totalMaps = Object.keys(maps).length;
if (limit === null && totalMaps < MIN_PPV3_ENTRIES) {
    throw new Error(`Too few PPv3 maps built: ${totalMaps} (< ${MIN_PPV3_ENTRIES})`);
}

const features = await fetchBeatLeaderFeatures(new Set(Object.keys(maps)), previous?.features);

const index: PPv3IndexFile = {
    version: PPV3_INDEX_VERSION,
    generatedAt: new Date().toISOString(),
    maps: sortKeys(maps),
    ...(Object.keys(positiveModifierCurves).length > 0
        ? { positiveModifierCurves: sortKeys(positiveModifierCurves) }
        : {}),
    ...(Object.keys(features).length > 0 ? { features: sortKeys(features) } : {}),
};

const json = JSON.stringify(index);
writeFileSync(output, json);
console.log(
    `${output}: ${totalMaps} PPv3 maps (reused: ${reused}, fetched: ${fetched}, skipped: ${skipped}), ` +
        `${(json.length / 1024).toFixed(1)} KB`,
);
