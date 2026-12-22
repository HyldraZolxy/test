import { describe, expect, it } from "vitest";
import { encodePPv3Row, PPV3_INDEX_VERSION, type PPv3IndexFile } from "../pp/sources/ppv3Index";
import { buildSkillProfile, recommendPPv3Maps } from "./recommend";
import type { DetailedV3Score } from "./types";

const CURVE: readonly (readonly [number, number])[] = [
    [1.0, 5.2],
    [0.98, 1.7],
    [0.95, 1.0],
    [0.9, 0.8],
    [0.6, 0.18],
    [0.0, 0.0],
];

function makeScore(overrides: Partial<DetailedV3Score> & { key: string; hash: string; stars: number; pp: number; accuracy: number }): DetailedV3Score {
    return {
        leaderboardId: 1,
        difficulty: "ExpertPlus",
        characteristic: "Standard",
        missedNotes: 0,
        badCuts: 0,
        fullCombo: true,
        mods: [],
        meta: {
            songName: overrides.key,
            songSubName: "",
            songAuthorName: "Artist",
            levelAuthorName: "Mapper",
            bpm: 180,
            duration: 120,
            coverUrl: null,
            bsid: null,
        },
        ...overrides,
    };
}

const HASH_A = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const HASH_B = "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const HASH_C = "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC";

const SCORES: DetailedV3Score[] = [
    makeScore({ key: `${HASH_A}_ExpertPlus_Standard`, hash: HASH_A, leaderboardId: 10, stars: 8.0, pp: 300, accuracy: 0.94, missedNotes: 2, fullCombo: false }),
    makeScore({ key: "D_ExpertPlus_Standard", hash: "DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD", leaderboardId: 11, stars: 7.0, pp: 280, accuracy: 0.955 }),
    makeScore({ key: "E_ExpertPlus_Standard", hash: "EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE", leaderboardId: 12, stars: 7.5, pp: 290, accuracy: 0.95 }),
    makeScore({ key: "F_ExpertPlus_Standard", hash: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", leaderboardId: 13, stars: 8.2, pp: 260, accuracy: 0.92 }),
    makeScore({ key: "G_ExpertPlus_Standard", hash: "1111111111111111111111111111111111111111", leaderboardId: 14, stars: 7.8, pp: 295, accuracy: 0.945 }),
];

const INDEX: PPv3IndexFile = {
    version: PPV3_INDEX_VERSION,
    generatedAt: "2026-12-22T00:00:00.000Z",
    maps: {
        [`${HASH_A}_ExpertPlus_Standard`]: encodePPv3Row(10, {
            stars: 8.0,
            maxPP: 337,
            positiveModifiers: false,
            curve: CURVE,
            positiveModifierCurve: null,
        }),
        [`${HASH_B}_ExpertPlus_Standard`]: encodePPv3Row(20, {
            stars: 7.9,
            maxPP: 333,
            positiveModifiers: false,
            curve: CURVE,
            positiveModifierCurve: null,
        }),
        [`${HASH_C}_ExpertPlus_Standard`]: encodePPv3Row(30, {
            stars: 11.0,
            maxPP: 463,
            positiveModifiers: false,
            curve: CURVE,
            positiveModifierCurve: null,
        }),
    },
};

describe("buildSkillProfile", () => {
    it("infers a sensible default range and decays accuracy above max played stars", () => {
        const profile = buildSkillProfile(SCORES);
        expect(profile.playCount).toBe(5);
        expect(profile.comfortStars).toBeGreaterThanOrEqual(7);
        expect(profile.comfortStars).toBeLessThanOrEqual(8.5);

        const atPlayed = profile.predict(7.8);
        const atHard = profile.predict(11.0);
        expect(atPlayed.potentialAcc).toBeGreaterThan(atPlayed.expectedAcc);
        expect(atHard.expectedAcc).toBeLessThan(atPlayed.expectedAcc);
    });

    it("handles empty score lists gracefully", () => {
        const profile = buildSkillProfile([]);
        expect(profile.playCount).toBe(0);
        expect(profile.samples).toEqual([]);
    });
});

describe("recommendPPv3Maps", () => {
    const profile = buildSkillProfile(SCORES);

    it("filters unplayed, improve, and choke modes accurately", () => {
        const base = { minStars: 7, maxStars: 9, accOffset: 0, minConfidence: 0, sortBy: "expectedGain" as const };
        const unplayed = recommendPPv3Maps(INDEX, SCORES, profile, { ...base, mode: "unplayed" });
        expect(unplayed.map((r) => r.hash)).toEqual([HASH_B]);

        const chokes = recommendPPv3Maps(INDEX, SCORES, profile, { ...base, mode: "chokes" });
        expect(chokes.map((r) => r.hash)).toEqual([HASH_A]);
        expect(chokes[0].isChoke).toBe(true);
        expect(chokes[0].potentialGain).toBeGreaterThan(0);

        const improve = recommendPPv3Maps(INDEX, SCORES, profile, { ...base, mode: "improve" });
        expect(improve.map((r) => r.hash)).toEqual([HASH_A]);
    });

    it("raises predicted PP when accOffset is positive and sorts properly", () => {
        const neutral = recommendPPv3Maps(INDEX, SCORES, profile, {
            mode: "unplayed",
            minStars: 6,
            maxStars: 12,
            accOffset: 0,
            minConfidence: 0,
            sortBy: "stars",
        });
        const boosted = recommendPPv3Maps(INDEX, SCORES, profile, {
            mode: "unplayed",
            minStars: 6,
            maxStars: 12,
            accOffset: 0.02,
            minConfidence: 0,
            sortBy: "stars",
        });
        expect(neutral[0].stars).toBe(11);
        expect(boosted[0].expectedPP).toBeGreaterThan(neutral[0].expectedPP);
    });

    it("prioritizes high-confidence maps over risky stretch maps under recommended sort", () => {
        const recs = recommendPPv3Maps(INDEX, SCORES, profile, {
            mode: "unplayed",
            minStars: 6,
            maxStars: 12,
            accOffset: 0,
            minConfidence: 0,
            sortBy: "recommended",
        });
        const comfort = recs.find((r) => r.hash === HASH_B)!;
        const stretch = recs.find((r) => r.hash === HASH_C)!;
        expect(comfort.confidence).toBeGreaterThan(stretch.confidence);
        expect(recs[0].hash).toBe(HASH_B);
    });

    it("filters by minConfidence and sorts by confidence", () => {
        const filtered = recommendPPv3Maps(INDEX, SCORES, profile, {
            mode: "all",
            minStars: 6,
            maxStars: 12,
            accOffset: 0,
            minConfidence: 0.5,
            sortBy: "confidence",
        });
        expect(filtered.every((r) => r.confidence >= 0.5)).toBe(true);
        for (let i = 1; i < filtered.length; i++) {
            expect(filtered[i - 1].confidence).toBeGreaterThanOrEqual(filtered[i].confidence);
        }
    });
});
