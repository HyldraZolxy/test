import { API_FETCH_TIMEOUT_MS } from "../../config";
import { mapKey, normalizeCharacteristic, normalizeDifficulty } from "../mapKey";
import { apiUrl, fetchSignal, type Platform } from "./apiUrl";

/** Score leaderboard sources (ScoreSaber v1/Default, ScoreSaber PPv3, BeatLeader). */
export type ScorePlatform = Platform | "scoresaberV3";

/** A player's ranked scores on one leaderboard platform. */
export interface PlayerScores {
    /** PP of every ranked score, best first. */
    sortedPP: number[];
    /** Best PP per map key (see `mapKey`). */
    byMap: Map<string, number>;
}

const PAGE_SIZE = 100;
/** Safety cap: 40 pages = 4000 ranked scores. */
const MAX_PAGES = 40;

interface ScoreSaberScoresPage {
    playerScores?: {
        score?: { pp?: number };
        leaderboard?: { songHash?: string; difficulty?: { difficulty?: number; gameMode?: string } };
    }[];
}

interface ScoreSaberV2ScoresPage {
    data?: {
        score?: { pp?: number };
        leaderboard?: {
            map?: { hash?: string };
            difficulty?: { difficulty?: number; gameMode?: string };
        };
    }[];
}

interface BeatLeaderCompactPage {
    data?: {
        score?: { pp?: number };
        leaderboard?: { songHash?: string; difficulty?: number; modeName?: string };
    }[];
}

interface ScoreEntry {
    key: string;
    pp: number;
}

function entryKey(hash: string, difficulty: number | undefined, characteristic: string | undefined): string {
    return mapKey({
        hash: hash.toUpperCase(),
        difficulty: normalizeDifficulty(String(difficulty ?? "")),
        // ScoreSaber game modes look like "SoloStandard"
        characteristic: normalizeCharacteristic((characteristic ?? "").replace(/^Solo/, "")),
    });
}

export function parseScoreSaberPage(page: ScoreSaberScoresPage): ScoreEntry[] {
    if (!Array.isArray(page?.playerScores)) return [];
    const entries: ScoreEntry[] = [];
    for (const item of page.playerScores) {
        const pp = item?.score?.pp;
        const hash = item?.leaderboard?.songHash;
        const diff = item?.leaderboard?.difficulty;
        if (typeof pp !== "number" || !Number.isFinite(pp) || typeof hash !== "string" || !hash.trim() || !diff) {
            continue;
        }
        entries.push({ key: entryKey(hash, diff.difficulty, diff.gameMode), pp });
    }
    return entries;
}

export function parseScoreSaberV3Page(page: ScoreSaberV2ScoresPage): ScoreEntry[] {
    if (!Array.isArray(page?.data)) return [];
    const entries: ScoreEntry[] = [];
    for (const item of page.data) {
        const pp = item?.score?.pp;
        const hash = item?.leaderboard?.map?.hash;
        const diff = item?.leaderboard?.difficulty;
        if (typeof pp !== "number" || !Number.isFinite(pp) || typeof hash !== "string" || !hash.trim() || !diff) {
            continue;
        }
        entries.push({ key: entryKey(hash, diff.difficulty, diff.gameMode), pp });
    }
    return entries;
}

export function parseBeatLeaderPage(page: BeatLeaderCompactPage): ScoreEntry[] {
    if (!Array.isArray(page?.data)) return [];
    const entries: ScoreEntry[] = [];
    for (const item of page.data) {
        const pp = item?.score?.pp;
        const hash = item?.leaderboard?.songHash;
        if (typeof pp !== "number" || !Number.isFinite(pp) || typeof hash !== "string" || !hash.trim()) {
            continue;
        }
        entries.push({ key: entryKey(hash, item.leaderboard?.difficulty, item.leaderboard?.modeName), pp });
    }
    return entries;
}

const API_PLATFORMS: Record<ScorePlatform, Platform> = {
    scoresaber: "scoresaber",
    scoresaberV3: "scoresaber",
    beatleader: "beatleader",
};

const PAGE_REQUESTS: Record<ScorePlatform, (playerId: string, page: number) => string> = {
    scoresaber: (id, page) => `/api/player/${id}/scores?sort=top&limit=${PAGE_SIZE}&page=${page}`,
    scoresaberV3: (id, page) => `/api/v2/players/${id}/scores?realmId=2&sort=top&limit=${PAGE_SIZE}&page=${page}`,
    beatleader: (id, page) => `/player/${id}/scores/compact?sortBy=pp&order=desc&count=${PAGE_SIZE}&page=${page}`,
};

const PAGE_PARSERS: Record<ScorePlatform, (body: unknown) => ScoreEntry[]> = {
    scoresaber: (body) => parseScoreSaberPage(body as ScoreSaberScoresPage),
    scoresaberV3: (body) => parseScoreSaberV3Page(body as ScoreSaberV2ScoresPage),
    beatleader: (body) => parseBeatLeaderPage(body as BeatLeaderCompactPage),
};

/** Builds the lookup structure deduplicated by map key (keeping each map's best PP), sorted best first. */
export function toPlayerScores(entries: readonly ScoreEntry[]): PlayerScores {
    const byMap = new Map<string, number>();
    for (const { key, pp } of entries) {
        if (!Number.isFinite(pp) || pp <= 0) continue;
        byMap.set(key, Math.max(pp, byMap.get(key) ?? 0));
    }
    const sortedPP = [...byMap.values()].sort((a, b) => b - a);
    return { sortedPP, byMap };
}

/**
 * Downloads every ranked score of a player (pages sorted by PP, stopping at the first unranked one).
 * Resolves to null when the player does not exist on the platform; rejects when unreachable or aborted.
 */
export async function fetchPlayerScores(
    platform: ScorePlatform,
    playerId: string,
    signal?: AbortSignal,
): Promise<PlayerScores | null> {
    const entries: ScoreEntry[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
        signal?.throwIfAborted();
        const res = await fetch(apiUrl(API_PLATFORMS[platform], PAGE_REQUESTS[platform](playerId, page)), {
            signal: fetchSignal(API_FETCH_TIMEOUT_MS, signal),
        });
        if (res.status === 404) return page === 1 ? null : toPlayerScores(entries);
        if (!res.ok) throw new Error(`${platform} HTTP ${res.status}`);

        const pageEntries = PAGE_PARSERS[platform](await res.json());
        entries.push(...pageEntries);
        if (pageEntries.length < PAGE_SIZE || pageEntries.some((entry) => entry.pp <= 0)) break;
    }
    return toPlayerScores(entries);
}
