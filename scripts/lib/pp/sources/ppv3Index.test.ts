import { describe, expect, it } from "vitest";
import { interpolate } from "../curves";
import { makeMapRef } from "../mapKey";
import type { ScoreSaberV3MapInfo } from "../types";
import {
    decodePPv3Row,
    encodeCurveFlat,
    encodePPv3Row,
    isPPv3IndexFile,
    lookupPPv3IndexData,
    PPV3_INDEX_VERSION,
    simplifyCurve,
    type PPv3IndexFile,
} from "./ppv3Index";

const HASH = "91C70392FC1B3E2888405E9AD9831CAC066C3615";

const SAMPLE_INFO: ScoreSaberV3MapInfo = {
    stars: 14.57,
    maxPP: 613.53,
    positiveModifiers: false,
    curve: [
        [1, 5.5],
        [0.99, 2.2],
        [0.97, 1.3],
        [0.95, 1.0],
        [0.925, 0.9], // nearly collinear with [0.95, 1.0] and [0.9, 0.8]
        [0.9, 0.8],
        [0.6, 0.18],
        [0, 0],
    ],
    positiveModifierCurve: null,
};

describe("simplifyCurve", () => {
    it("drops collinear interior points while preserving endpoints", () => {
        const simplified = simplifyCurve(SAMPLE_INFO.curve, 0.005);
        expect(simplified[0]).toEqual([1, 5.5]);
        expect(simplified[simplified.length - 1]).toEqual([0, 0]);
        expect(simplified.find(([x]) => x === 0.925)).toBeUndefined();
    });

    it("bounds approximation error within the requested PP tolerance", () => {
        const flat = encodeCurveFlat(SAMPLE_INFO.curve, SAMPLE_INFO.maxPP, 0.25);
        const decoded = decodePPv3Row([692760, 14.57, 613.53, 0, ...flat])!;
        for (const [x, y] of SAMPLE_INFO.curve) {
            expect(Math.abs(interpolate(decoded.curve, x) - y) * SAMPLE_INFO.maxPP).toBeLessThanOrEqual(0.5);
        }
    });
});

describe("PPv3 index encoding and lookup", () => {
    it("round-trips rows and optional positive modifier curves", () => {
        const row = encodePPv3Row(692760, { ...SAMPLE_INFO, positiveModifiers: true });
        const posCurve = encodeCurveFlat(
            [
                [1.1, 1.4],
                [1.0, 1.15],
                [0, 0],
            ],
            SAMPLE_INFO.maxPP,
        );
        const decoded = decodePPv3Row(row, posCurve);
        expect(decoded).not.toBeNull();
        expect(decoded?.stars).toBe(14.57);
        expect(decoded?.maxPP).toBe(613.53);
        expect(decoded?.positiveModifiers).toBe(true);
        expect(decoded?.positiveModifierCurve).toEqual([
            [1.1, 1.4],
            [1, 1.15],
            [0, 0],
        ]);
    });

    it("validates index shape and version", () => {
        const valid: PPv3IndexFile = {
            version: PPV3_INDEX_VERSION,
            generatedAt: "2026-12-21T00:00:00.000Z",
            maps: { [`${HASH}_ExpertPlus_Standard`]: encodePPv3Row(692760, SAMPLE_INFO) },
        };
        expect(isPPv3IndexFile(valid)).toBe(true);
        expect(isPPv3IndexFile({ ...valid, version: PPV3_INDEX_VERSION + 1 })).toBe(false);
        expect(isPPv3IndexFile({ ...valid, maps: [] })).toBe(false);
        expect(isPPv3IndexFile({ ...valid, positiveModifierCurves: "bad" })).toBe(false);
        expect(isPPv3IndexFile(null)).toBe(false);

        const found = lookupPPv3IndexData(valid, makeMapRef(HASH.toLowerCase(), "Expert+", "Standard"));
        expect(found?.source).toBe("index");
        expect(found?.info.stars).toBe(14.57);
        expect(lookupPPv3IndexData(valid, makeMapRef(HASH, "Hard", "Standard"))).toBeNull();
    });
});
