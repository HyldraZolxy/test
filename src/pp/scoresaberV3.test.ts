import { describe, expect, it } from "vitest";
import type { ModifierCode } from "./modifiers";
import { calculateScoreSaberV3PP } from "./scoresaberV3";
import type { ScoreSaberV3MapInfo } from "./types";

const mods = (...codes: ModifierCode[]) => new Set(codes);

/** Simplified fixture matching ScoreSaber PPv3 Delightful Introduction (#219995, 0.19★, maxPP 8.12638...). */
const DELIGHTFUL: ScoreSaberV3MapInfo = {
    stars: 0.19,
    maxPP: 8.126380350081615,
    positiveModifiers: false,
    curve: [
        [1, 6.526082351329386],
        [0.99, 2.305431110563543],
        [0.95, 1],
        [0.9, 0.8238611516337468],
        [0.6, 0.17854716109012136],
        [0, 0],
    ],
    positiveModifierCurve: null,
};

describe("calculateScoreSaberV3PP", () => {
    it("matches a real PPv3 100% score (Delightful Introduction #219995)", () => {
        expect(calculateScoreSaberV3PP(DELIGHTFUL, 1, mods())).toBeCloseTo(53.03, 2);
    });

    it("interpolates per-map curves at arbitrary accuracy", () => {
        expect(calculateScoreSaberV3PP(DELIGHTFUL, 0.95, mods())).toBeCloseTo(8.13, 2);
    });

    it("zeroes out negative-modifier plays in PPv3", () => {
        for (const mod of ["NF", "NO", "NB", "NA", "SS"] as const) {
            expect(calculateScoreSaberV3PP(DELIGHTFUL, 0.95, mods(mod))).toBe(0);
        }
    });

    it("ignores neutral and positive modifiers when positiveModifiers is false", () => {
        const plain = calculateScoreSaberV3PP(DELIGHTFUL, 0.95, mods());
        expect(calculateScoreSaberV3PP(DELIGHTFUL, 0.95, mods("FS", "SF", "DA", "PM", "SC", "BE"))).toBe(plain);
    });

    it("uses the positive modifier curve when enabled on the leaderboard", () => {
        const withPositive: ScoreSaberV3MapInfo = {
            ...DELIGHTFUL,
            positiveModifiers: true,
            positiveModifierCurve: [
                [1.1, 1.5],
                [1.0, 1.2],
                [0.95, 1.0],
                [0, 0],
            ],
        };
        // 0.95 * (1 + 0.08) = 1.026 → linearly between [1.1, 1.5] and [1.0, 1.2]
        const expected = (1.2 + ((1.026 - 1.0) / 0.1) * 0.3) * withPositive.maxPP;
        expect(calculateScoreSaberV3PP(withPositive, 0.95, mods("FS"))).toBeCloseTo(expected, 1);
    });

    it("returns 0 for invalid accuracy or empty curve", () => {
        expect(calculateScoreSaberV3PP(DELIGHTFUL, 0, mods())).toBe(0);
        expect(calculateScoreSaberV3PP(DELIGHTFUL, Number.NaN, mods())).toBe(0);
        expect(calculateScoreSaberV3PP({ ...DELIGHTFUL, curve: [] }, 0.95, mods())).toBe(0);
    });
});
