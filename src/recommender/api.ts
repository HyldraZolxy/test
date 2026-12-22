import { API_FETCH_TIMEOUT_MS } from "../config";
import { mapKey, normalizeCharacteristic, normalizeDifficulty } from "../pp/mapKey";
import { apiUrl, fetchSignal } from "../pp/sources/apiUrl";
import { SCORESABER_PPV3_REALM_ID } from "../pp/sources/scoresaberV3Api";
import type { DetailedV3Score, MapMeta, PlayerV3Profile } from "./types";

const PAGE_SIZE = 100;
const MAX_PAGES = 40;
const BEATSAVER_BATCH_SIZE = 40;

const metaCache = new Map<string, MapMeta | null>();

interface V2PlayerBasicResponse {
    id?: string;
    name?: string;
    country?: string;
    avatar?: string | null;
    stats?: {
        rank?: number;
        countryRank?: number;
        totalPP?: number;
        averageAccuracy?: number;
        weightedAverageAccuracy?: number;
        totalPlayedRankedLeaderboards?: number;
    };
}

interface V2ScoreRow {
    score?: {
        pp?: number;
        accuracy?: number;
        unmodifiedScore?: number;
        missedNotes?: number;
        badCuts?: number;
        fullCombo?: boolean;
        mods?: string[];
    };
    leaderboard?: {
        id?: number;
        maxScore?: number;
        map?: {
            hash?: string;
            bsid?: string | null;
            songName?: string;
            songSubName?: string;
            songAuthorName?: string;
            levelAuthorName?: string;
            bpm?: number;
            coverUrl?: string | null;
        };
        difficulty?: {
            difficulty?: number;
            gameMode?: string;
        };
        realm?: {
            stars?: number;
        };
    };
}

interface V2ScoresPage {
    data?: V2ScoreRow[];
}

interface BeatSaverMapResponse {
    id?: string;
    metadata?: {
        songName?: string;
        songSubName?: string;
        songAuthorName?: string;
        levelAuthorName?: string;
        bpm?: number;
        duration?: number;
    };
    versions?: {
        hash?: string;
        coverURL?: string;
    }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Fetches the player's ScoreSaber PPv3 (Realm 2) basic profile. Returns null on 404. */
export async function fetchPlayerV3Profile(
    playerId: string,
    signal?: AbortSignal,
): Promise<PlayerV3Profile | null> {
    const res = await fetch(
        apiUrl("scoresaber", `/api/v2/players/${playerId}/basic?realmId=${SCORESABER_PPV3_REALM_ID}`),
        { signal: fetchSignal(API_FETCH_TIMEOUT_MS, signal) },
    );
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`ScoreSaber v2 HTTP ${res.status}`);

    const data = (await res.json()) as V2PlayerBasicResponse;
    if (typeof data?.id !== "string" || typeof data?.name !== "string") {
        throw new Error("Unexpected ScoreSaber player profile format");
    }
    const stats = data.stats ?? {};
    return {
        id: data.id,
        name: data.name,
        avatar: typeof data.avatar === "string" ? data.avatar : null,
        country: typeof data.country === "string" ? data.country : "",
        rank: typeof stats.rank === "number" ? stats.rank : 0,
        countryRank: typeof stats.countryRank === "number" ? stats.countryRank : 0,
        totalPP: typeof stats.totalPP === "number" ? stats.totalPP : 0,
        averageAccuracy: typeof stats.averageAccuracy === "number" ? stats.averageAccuracy : 0,
        weightedAverageAccuracy:
            typeof stats.weightedAverageAccuracy === "number" ? stats.weightedAverageAccuracy : 0,
        totalPlayedRankedLeaderboards:
            typeof stats.totalPlayedRankedLeaderboards === "number" ? stats.totalPlayedRankedLeaderboards : 0,
    };
}

function parseScoreRow(row: V2ScoreRow): DetailedV3Score | null {
    const score = row?.score;
    const lb = row?.leaderboard;
    const map = lb?.map;
    const diff = lb?.difficulty;
    const pp = score?.pp;
    const hashRaw = map?.hash;
    const stars = lb?.realm?.stars;
    const lbId = lb?.id;

    if (
        typeof pp !== "number" ||
        !Number.isFinite(pp) ||
        typeof hashRaw !== "string" ||
        !hashRaw.trim() ||
        typeof lbId !== "number" ||
        typeof stars !== "number" ||
        !Number.isFinite(stars) ||
        !diff
    ) {
        return null;
    }

    let accuracy = 0;
    if (typeof score?.accuracy === "number" && Number.isFinite(score.accuracy) && score.accuracy > 0) {
        accuracy = score.accuracy;
    } else if (
        typeof score?.unmodifiedScore === "number" &&
        typeof lb?.maxScore === "number" &&
        lb.maxScore > 0
    ) {
        accuracy = score.unmodifiedScore / lb.maxScore;
    }
    if (!Number.isFinite(accuracy) || accuracy <= 0) return null;

    const hash = hashRaw.toUpperCase();
    const difficulty = normalizeDifficulty(String(diff.difficulty ?? ""));
    const characteristic = normalizeCharacteristic((diff.gameMode ?? "").replace(/^Solo/, ""));
    const key = mapKey({ hash, difficulty, characteristic });

    const meta: MapMeta = {
        songName: map?.songName ?? hash.slice(0, 8),
        songSubName: map?.songSubName ?? "",
        songAuthorName: map?.songAuthorName ?? "",
        levelAuthorName: map?.levelAuthorName ?? "",
        bpm: typeof map?.bpm === "number" ? map.bpm : 0,
        duration: null,
        coverUrl: typeof map?.coverUrl === "string" ? map.coverUrl : null,
        bsid: typeof map?.bsid === "string" ? map.bsid : null,
    };

    return {
        key,
        hash,
        leaderboardId: lbId,
        difficulty,
        characteristic,
        stars,
        pp,
        accuracy: Math.min(1, accuracy),
        missedNotes: typeof score?.missedNotes === "number" ? score.missedNotes : 0,
        badCuts: typeof score?.badCuts === "number" ? score.badCuts : 0,
        fullCombo: score?.fullCombo === true,
        mods: Array.isArray(score?.mods) ? score.mods.filter((m): m is string => typeof m === "string") : [],
        meta,
    };
}

/**
 * Downloads all ranked PPv3 scores of a player with accuracy, misses, and map metadata.
 * Deduplicates by map key keeping the highest PP play.
 */
export async function fetchPlayerV3DetailedScores(
    playerId: string,
    onProgress?: (loaded: number, page: number) => void,
    signal?: AbortSignal,
): Promise<DetailedV3Score[]> {
    const byMap = new Map<string, DetailedV3Score>();

    for (let page = 1; page <= MAX_PAGES; page++) {
        signal?.throwIfAborted();
        const url = apiUrl(
            "scoresaber",
            `/api/v2/players/${playerId}/scores?realmId=${SCORESABER_PPV3_REALM_ID}&sort=top&limit=${PAGE_SIZE}&page=${page}`,
        );
        const res = await fetch(url, { signal: fetchSignal(API_FETCH_TIMEOUT_MS, signal) });
        if (res.status === 404) {
            if (page === 1) throw new Error("Player not found on ScoreSaber PPv3");
            break;
        }
        if (!res.ok) throw new Error(`ScoreSaber v2 HTTP ${res.status}`);

        const body = (await res.json()) as V2ScoresPage;
        const rows = Array.isArray(body?.data) ? body.data : [];
        let sawUnranked = false;

        for (const row of rows) {
            if (typeof row?.score?.pp === "number" && row.score.pp <= 0) {
                sawUnranked = true;
                continue;
            }
            const parsed = parseScoreRow(row);
            if (!parsed || parsed.pp <= 0) continue;
            const prev = byMap.get(parsed.key);
            if (!prev || parsed.pp > prev.pp) byMap.set(parsed.key, parsed);
            // Warm the BeatSaver metadata cache when the score already carries map details
            if (!metaCache.has(parsed.hash) && parsed.meta.bsid) {
                metaCache.set(parsed.hash, parsed.meta);
            }
        }

        onProgress?.(byMap.size, page);
        if (rows.length < PAGE_SIZE || sawUnranked) break;
    }

    return [...byMap.values()].sort((a, b) => b.pp - a.pp);
}

function parseBeatSaverMap(map: BeatSaverMapResponse, fallbackHash: string): MapMeta | null {
    const metadata = map?.metadata;
    if (!metadata || typeof map.id !== "string") return null;
    const versions = Array.isArray(map.versions) ? map.versions : [];
    const latest = versions[versions.length - 1];
    return {
        songName: metadata.songName || fallbackHash.slice(0, 8),
        songSubName: metadata.songSubName ?? "",
        songAuthorName: metadata.songAuthorName ?? "",
        levelAuthorName: metadata.levelAuthorName ?? "",
        bpm: typeof metadata.bpm === "number" ? metadata.bpm : 0,
        duration: typeof metadata.duration === "number" && metadata.duration > 0 ? metadata.duration : null,
        coverUrl: typeof latest?.coverURL === "string" ? latest.coverURL : null,
        bsid: map.id,
    };
}

/**
 * Fetches map metadata from BeatSaver in batches of 40 hashes (open CORS).
 * Results are cached in memory for the session.
 */
export async function fetchBeatSaverMetaBatch(
    hashes: readonly string[],
    signal?: AbortSignal,
): Promise<Map<string, MapMeta>> {
    const result = new Map<string, MapMeta>();
    const missing: string[] = [];
    const seen = new Set<string>();

    for (const raw of hashes) {
        const hash = raw.toUpperCase();
        if (seen.has(hash)) continue;
        seen.add(hash);
        if (metaCache.has(hash)) {
            const cached = metaCache.get(hash);
            if (cached) result.set(hash, cached);
        } else {
            missing.push(hash);
        }
    }

    for (let i = 0; i < missing.length; i += BEATSAVER_BATCH_SIZE) {
        signal?.throwIfAborted();
        const chunk = missing.slice(i, i + BEATSAVER_BATCH_SIZE);
        const query = chunk.map((h) => h.toLowerCase()).join(",");
        const res = await fetch(`https://api.beatsaver.com/maps/hash/${query}`, {
            signal: fetchSignal(API_FETCH_TIMEOUT_MS, signal),
        });
        if (!res.ok) continue;

        const body: unknown = await res.json();
        if (!isRecord(body)) continue;

        if (chunk.length === 1 && typeof body.id === "string") {
            // BeatSaver returns a single map object instead of a hash-keyed dictionary for 1 hash
            const hash = chunk[0];
            const meta = parseBeatSaverMap(body as BeatSaverMapResponse, hash);
            metaCache.set(hash, meta);
            if (meta) result.set(hash, meta);
        } else {
            for (const hash of chunk) {
                const entry = body[hash.toLowerCase()];
                const meta = isRecord(entry) ? parseBeatSaverMap(entry as BeatSaverMapResponse, hash) : null;
                metaCache.set(hash, meta);
                if (meta) result.set(hash, meta);
            }
        }
    }

    return result;
}
