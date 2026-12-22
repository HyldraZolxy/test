import type { Difficulty } from "../game/protocol";
import type { Characteristic } from "../pp/mapKey";

export interface PlayerV3Profile {
    id: string;
    name: string;
    avatar: string | null;
    country: string;
    rank: number;
    countryRank: number;
    totalPP: number;
    /** 0..100 as returned by ScoreSaber v2. */
    averageAccuracy: number;
    /** 0..100 as returned by ScoreSaber v2. */
    weightedAverageAccuracy: number;
    totalPlayedRankedLeaderboards: number;
}

export interface MapMeta {
    songName: string;
    songSubName: string;
    songAuthorName: string;
    levelAuthorName: string;
    bpm: number;
    /** Song length in seconds, if known. */
    duration: number | null;
    coverUrl: string | null;
    bsid: string | null;
}

export interface DetailedV3Score {
    key: string;
    hash: string;
    leaderboardId: number;
    difficulty: Difficulty;
    characteristic: Characteristic;
    stars: number;
    pp: number;
    /** Modifier-neutral accuracy, 0..1. */
    accuracy: number;
    missedNotes: number;
    badCuts: number;
    fullCombo: boolean;
    mods: string[];
    meta: MapMeta;
}

export interface SkillPoint {
    stars: number;
    safeAcc: number;
    expectedAcc: number;
    potentialAcc: number;
    sampleWeight: number;
}

export interface SkillPrediction {
    safeAcc: number;
    expectedAcc: number;
    potentialAcc: number;
    accStd: number;
    sampleWeight: number;
}

export interface SkillProfile {
    playCount: number;
    comfortStars: number;
    maxPlayedStars: number;
    defaultMinStars: number;
    defaultMaxStars: number;
    /** 0..1 */
    averageAcc: number;
    predict: (stars: number) => SkillPrediction;
    samples: SkillPoint[];
}

export type RecommendationMode = "all" | "unplayed" | "improve" | "chokes";
export type RecommendationSort =
    | "recommended"
    | "confidence"
    | "expectedGain"
    | "potentialGain"
    | "expectedPP"
    | "stars";
export type RecommendationReason = "choke" | "comfort" | "balanced" | "stretch";

export interface RecommendationFilters {
    mode: RecommendationMode;
    minStars: number;
    maxStars: number;
    /** Added to predicted accuracy (e.g. +0.01 for +1%). */
    accOffset: number;
    /** Minimum confidence (0..1) to include a map. */
    minConfidence: number;
    sortBy: RecommendationSort;
}

export interface MapRecommendation {
    key: string;
    hash: string;
    leaderboardId: number;
    difficulty: Difficulty;
    characteristic: Characteristic;
    stars: number;
    maxPP: number;
    existing: DetailedV3Score | null;
    isChoke: boolean;
    safeAcc: number;
    safeGain: number;
    expectedAcc: number;
    expectedPP: number;
    expectedGain: number;
    potentialAcc: number;
    potentialPP: number;
    potentialGain: number;
    /** Minimum accuracy (0..1+) required to achieve a worthwhile PP gain on this map. */
    requiredAcc: number;
    /** Estimated probability (0..1) of reaching a worthwhile score. */
    confidence: number;
    /** Composite priority score combining expected/safe gain with confidence. */
    recommendScore: number;
    reason: RecommendationReason;
}
