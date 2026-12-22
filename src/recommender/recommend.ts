import { round2 } from "../pp/curves";
import { normalizeCharacteristic, normalizeDifficulty } from "../pp/mapKey";
import type { ModifierCode } from "../pp/modifiers";
import { ppGain, weightedTotal } from "../pp/ppGain";
import { calculateScoreSaberV3PP } from "../pp/scoresaberV3";
import { decodePPv3Row, type PPv3IndexFile } from "../pp/sources/ppv3Index";
import type { ScoreSaberV3MapInfo } from "../pp/types";
import type {
    DetailedV3Score,
    MapRecommendation,
    RecommendationFilters,
    RecommendationReason,
    SkillPoint,
    SkillPrediction,
    SkillProfile,
} from "./types";

const EMPTY_MODS: ReadonlySet<ModifierCode> = new Set();
const KERNEL_BANDWIDTH = 0.75;
const EXTRAPOLATION_DECAY_PER_STAR = 0.025;
const EXTRAPOLATION_STD_PER_STAR = 0.008;
const MIN_PREDICTED_ACC = 0.5;
const MAX_PREDICTED_ACC = 0.996;
const MIN_POTENTIAL_GAP = 0.004;
const CHOKE_MAX_MISTAKES = 5;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

function roundHalf(value: number): number {
    return Math.round(value * 2) / 2;
}

/** Standard normal CDF using Abramowitz & Stegun 7.1.26 approximation. */
function normalCdf(z: number): number {
    const sign = z < 0 ? -1 : 1;
    const x = Math.abs(z) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * x);
    const y =
        1 -
        ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
            t *
            Math.exp(-x * x);
    return 0.5 * (1 + sign * y);
}

/** Weighted quantile (0..1) over `(value, weight)` samples. */
function weightedQuantile(pairs: readonly { value: number; weight: number }[], quantile: number): number {
    const sorted = [...pairs].sort((a, b) => a.value - b.value);
    const totalWeight = sorted.reduce((sum, item) => sum + item.weight, 0);
    if (totalWeight <= 0) return 0;
    const target = totalWeight * quantile;
    let cumulative = 0;
    for (const item of sorted) {
        cumulative += item.weight;
        if (cumulative >= target) return item.value;
    }
    return sorted[sorted.length - 1].value;
}

function weightedSpread(pairs: readonly { value: number; weight: number }[]): number {
    const totalWeight = pairs.reduce((sum, item) => sum + item.weight, 0);
    if (totalWeight <= 1e-6) return 0.02;
    const mean = pairs.reduce((sum, item) => sum + item.value * item.weight, 0) / totalWeight;
    const variance = pairs.reduce((sum, item) => sum + (item.value - mean) ** 2 * item.weight, 0) / totalWeight;
    return clamp(Math.sqrt(variance), 0.008, 0.05);
}

/** Binary search for the smallest PP giving at least `minGain` on an unplayed map. */
function findMinUnplayedPP(sortedPP: readonly number[], currentTotal: number, minGain: number): number {
    let low = 0;
    let high = Math.max(100, (sortedPP[0] ?? 400) * 1.5);
    for (let i = 0; i < 22; i++) {
        const mid = (low + high) / 2;
        if (ppGain(sortedPP, 0, mid, currentTotal) >= minGain) high = mid;
        else low = mid;
    }
    return high;
}

/** Binary search for the lowest accuracy (0..1) reaching `neededPP`; returns 1.01 if unreachable. */
function findRequiredAcc(info: ScoreSaberV3MapInfo, neededPP: number): number {
    if (neededPP <= 0) return 0;
    if (calculateScoreSaberV3PP(info, 1, EMPTY_MODS) < neededPP) return 1.01;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 20; i++) {
        const mid = (low + high) / 2;
        if (calculateScoreSaberV3PP(info, mid, EMPTY_MODS) >= neededPP) high = mid;
        else low = mid;
    }
    return high;
}

/**
 * Infers a player's safe (P25), expected (median), and potential (P80) accuracy curve
 * as a function of PPv3 star rating using a Gaussian kernel over their ranked plays.
 */
export function buildSkillProfile(scores: readonly DetailedV3Score[]): SkillProfile {
    const valid = scores.filter(
        (s) => s.pp > 0 && s.stars > 0 && Number.isFinite(s.accuracy) && s.accuracy > 0 && s.accuracy <= 1,
    );

    if (valid.length === 0) {
        return {
            playCount: 0,
            comfortStars: 5,
            maxPlayedStars: 0,
            defaultMinStars: 3,
            defaultMaxStars: 8,
            averageAcc: 0.92,
            predict: () => ({
                safeAcc: 0.9,
                expectedAcc: 0.92,
                potentialAcc: 0.95,
                accStd: 0.025,
                sampleWeight: 0,
            }),
            samples: [],
        };
    }

    const averageAcc = valid.reduce((sum, s) => sum + s.accuracy, 0) / valid.length;
    const topSlice = valid.slice(0, Math.min(50, valid.length));
    const topStars = topSlice.map((s) => s.stars).sort((a, b) => a - b);
    const comfortStars = topStars[Math.floor(topStars.length / 2)];
    const minTop = topStars[Math.floor(topStars.length * 0.1)];
    const maxTop = topStars[Math.floor(topStars.length * 0.9)];
    const maxPlayedStars = valid.reduce((max, s) => Math.max(max, s.stars), 0);

    const defaultMinStars = Math.max(0.5, roundHalf(minTop - 1));
    const defaultMaxStars = Math.min(16, roundHalf(Math.max(maxTop, comfortStars) + 1.5));

    const predict = (stars: number): SkillPrediction => {
        const clampedStars = Math.min(stars, maxPlayedStars);
        const weighted = valid.map((s) => {
            const dist = (s.stars - clampedStars) / KERNEL_BANDWIDTH;
            return { value: s.accuracy, weight: Math.exp(-0.5 * dist * dist) };
        });
        const sampleWeight = weighted.reduce((sum, w) => sum + w.weight, 0);

        let safeAcc = averageAcc - 0.015;
        let expectedAcc = averageAcc;
        let potentialAcc = averageAcc + 0.015;
        let accStd = 0.02;

        if (sampleWeight > 1e-6) {
            safeAcc = weightedQuantile(weighted, 0.25);
            expectedAcc = weightedQuantile(weighted, 0.5);
            potentialAcc = Math.max(expectedAcc + MIN_POTENTIAL_GAP, weightedQuantile(weighted, 0.8));
            accStd = weightedSpread(weighted);
        }

        if (stars > maxPlayedStars) {
            const extraStars = stars - maxPlayedStars;
            const penalty = extraStars * EXTRAPOLATION_DECAY_PER_STAR;
            safeAcc -= penalty;
            expectedAcc -= penalty;
            potentialAcc -= penalty * 0.85;
            accStd = clamp(accStd + extraStars * EXTRAPOLATION_STD_PER_STAR, 0.008, 0.08);
        }

        expectedAcc = clamp(expectedAcc, MIN_PREDICTED_ACC, MAX_PREDICTED_ACC - MIN_POTENTIAL_GAP);
        safeAcc = clamp(Math.min(safeAcc, expectedAcc), MIN_PREDICTED_ACC, expectedAcc);
        potentialAcc = clamp(
            Math.max(potentialAcc, expectedAcc + MIN_POTENTIAL_GAP),
            MIN_PREDICTED_ACC,
            MAX_PREDICTED_ACC,
        );
        return { safeAcc, expectedAcc, potentialAcc, accStd, sampleWeight };
    };

    const samples: SkillPoint[] = [];
    for (let s = defaultMinStars; s <= defaultMaxStars + 1e-9; s += 0.5) {
        const stars = roundHalf(s);
        const { safeAcc, expectedAcc, potentialAcc, sampleWeight } = predict(stars);
        samples.push({ stars, safeAcc, expectedAcc, potentialAcc, sampleWeight });
    }

    return {
        playCount: valid.length,
        comfortStars: round2(comfortStars),
        maxPlayedStars: round2(maxPlayedStars),
        defaultMinStars,
        defaultMaxStars,
        averageAcc,
        predict,
        samples,
    };
}

function parseMapKey(
    key: string,
): { hash: string; difficulty: MapRecommendation["difficulty"]; characteristic: MapRecommendation["characteristic"] } | null {
    const parts = key.split("_");
    if (parts.length !== 3) return null;
    const [hash, difficulty, characteristic] = parts;
    if (!hash) return null;
    return {
        hash,
        difficulty: normalizeDifficulty(difficulty),
        characteristic: normalizeCharacteristic(characteristic),
    };
}

function compareRecommendations(
    a: MapRecommendation,
    b: MapRecommendation,
    sortBy: RecommendationFilters["sortBy"],
): number {
    switch (sortBy) {
        case "confidence":
            return b.confidence - a.confidence || b.recommendScore - a.recommendScore || b.expectedGain - a.expectedGain;
        case "potentialGain":
            return b.potentialGain - a.potentialGain || b.expectedGain - a.expectedGain || b.stars - a.stars;
        case "expectedPP":
            return b.expectedPP - a.expectedPP || b.expectedGain - a.expectedGain;
        case "stars":
            return b.stars - a.stars || b.expectedGain - a.expectedGain;
        case "expectedGain":
            return b.expectedGain - a.expectedGain || b.potentialGain - a.potentialGain || b.stars - a.stars;
        case "recommended":
        default:
            return b.recommendScore - a.recommendScore || b.confidence - a.confidence || b.expectedGain - a.expectedGain;
    }
}

/**
 * Evaluates every PPv3 map in the hosted index against the player's current scores
 * and skill curve, computing PP gain estimates and a confidence-weighted priority score.
 */
export function recommendPPv3Maps(
    index: PPv3IndexFile,
    scores: readonly DetailedV3Score[],
    profile: SkillProfile,
    filters: RecommendationFilters,
): MapRecommendation[] {
    const byMap = new Map<string, DetailedV3Score>();
    for (const s of scores) {
        const prev = byMap.get(s.key);
        if (!prev || s.pp > prev.pp) byMap.set(s.key, s);
    }
    const sortedPP = [...byMap.values()].map((s) => s.pp).sort((a, b) => b - a);
    const currentTotal = weightedTotal(sortedPP);
    const minGain = sortedPP.length < 20 ? 0.5 : clamp(currentTotal * 0.00025, 0.5, 2.5);
    const minUnplayedPP = findMinUnplayedPP(sortedPP, currentTotal, minGain);

    const results: MapRecommendation[] = [];

    for (const [key, row] of Object.entries(index.maps)) {
        if (!Array.isArray(row) || row.length < 8) continue;
        const stars = row[1];
        if (stars < filters.minStars || stars > filters.maxStars) continue;

        const existing = byMap.get(key) ?? null;
        const mistakes = existing ? existing.missedNotes + existing.badCuts : 0;
        const isChoke = Boolean(existing && !existing.fullCombo && mistakes > 0 && mistakes <= CHOKE_MAX_MISTAKES);

        if (filters.mode === "unplayed" && existing !== null) continue;
        if (filters.mode === "improve" && existing === null) continue;
        if (filters.mode === "chokes" && !isChoke) continue;

        const parsed = parseMapKey(key);
        if (!parsed) continue;
        const info = decodePPv3Row(row, index.positiveModifierCurves?.[key]);
        if (!info) continue;

        const base = profile.predict(info.stars);
        const expectedAcc = clamp(base.expectedAcc + filters.accOffset, MIN_PREDICTED_ACC, 0.998);
        const safeAcc = clamp(Math.min(base.safeAcc + filters.accOffset, expectedAcc), MIN_PREDICTED_ACC, expectedAcc);
        let potentialAcc = clamp(base.potentialAcc + filters.accOffset, MIN_PREDICTED_ACC, 0.998);
        potentialAcc = Math.max(potentialAcc, Math.min(0.998, expectedAcc + MIN_POTENTIAL_GAP));

        if (existing && existing.accuracy > expectedAcc) {
            const lift = existing.fullCombo ? 0.005 : 0.012;
            potentialAcc = Math.max(potentialAcc, Math.min(MAX_PREDICTED_ACC, existing.accuracy + lift));
        }

        const safePP = calculateScoreSaberV3PP(info, safeAcc, EMPTY_MODS);
        const expectedPP = calculateScoreSaberV3PP(info, expectedAcc, EMPTY_MODS);
        const potentialPP = calculateScoreSaberV3PP(info, potentialAcc, EMPTY_MODS);
        const currentPP = existing?.pp ?? 0;

        const safeGain = round2(ppGain(sortedPP, currentPP, safePP, currentTotal));
        const expectedGain = round2(ppGain(sortedPP, currentPP, expectedPP, currentTotal));
        const potentialGain = round2(ppGain(sortedPP, currentPP, potentialPP, currentTotal));

        if (expectedGain <= 0 && potentialGain <= 0) continue;

        const neededPP = existing ? existing.pp + Math.max(1, existing.pp * 0.01) : minUnplayedPP;
        const requiredAcc = findRequiredAcc(info, neededPP);

        const support = 1 - Math.exp(-base.sampleWeight / 5);
        const stretch =
            info.stars > profile.maxPlayedStars ? Math.exp(-(info.stars - profile.maxPlayedStars) * 0.9) : 1;
        let dataConfidence = support * stretch;
        if (existing) {
            dataConfidence = Math.max(dataConfidence, existing.fullCombo ? 0.85 : 0.92);
        }

        const mu =
            isChoke && existing
                ? Math.max(expectedAcc, existing.accuracy + Math.min(0.02, mistakes * 0.004))
                : expectedAcc;
        const hitConfidence = requiredAcc > 1 ? 0 : normalCdf((mu - requiredAcc) / base.accStd);
        const confidence = clamp(dataConfidence * hitConfidence, 0.01, 0.99);

        if (confidence < filters.minConfidence) continue;

        const coreGain = 0.65 * expectedGain + 0.35 * safeGain;
        const recommendScore =
            coreGain > 0 ? coreGain * confidence ** 1.5 : 0.25 * potentialGain * confidence ** 2;

        let reason: RecommendationReason;
        if (isChoke && confidence >= 0.55) reason = "choke";
        else if (confidence >= 0.75 && safeGain > 0) reason = "comfort";
        else if (confidence >= 0.45) reason = "balanced";
        else reason = "stretch";

        results.push({
            key,
            hash: parsed.hash,
            leaderboardId: row[0],
            difficulty: parsed.difficulty,
            characteristic: parsed.characteristic,
            stars: info.stars,
            maxPP: info.maxPP,
            existing,
            isChoke,
            safeAcc,
            safeGain,
            expectedAcc,
            expectedPP,
            expectedGain,
            potentialAcc,
            potentialPP,
            potentialGain,
            requiredAcc,
            confidence,
            recommendScore,
            reason,
        });
    }

    results.sort((a, b) => compareRecommendations(a, b, filters.sortBy));
    return results;
}
