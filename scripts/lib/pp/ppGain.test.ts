import { describe, expect, it } from "vitest";
import { ppGain, weightedTotal } from "./ppGain";

/** Reference implementation: rebuild the whole list and recompute the total. */
function bruteForceGain(sortedDesc: number[], currentOnMap: number, livePP: number): number {
    if (livePP <= currentOnMap) return 0;
    const list = [...sortedDesc];
    const index = list.indexOf(currentOnMap);
    if (currentOnMap > 0 && index >= 0) list.splice(index, 1);
    list.push(livePP);
    list.sort((a, b) => b - a);
    return weightedTotal(list) - weightedTotal(sortedDesc);
}

const SCORES = [420.2, 380.0, 377.5, 350.1, 301.9, 250.0, 199.3, 150.7, 120.4, 99.9];

describe("weightedTotal", () => {
    it("weights the n-th best score by 0.965^n", () => {
        expect(weightedTotal([100, 100])).toBeCloseTo(196.5);
        expect(weightedTotal([])).toBe(0);
    });
});

describe("ppGain", () => {
    it.each([
        { name: "new map, becomes the top score", currentOnMap: 0, livePP: 500 },
        { name: "new map, lands in the middle", currentOnMap: 0, livePP: 260 },
        { name: "new map, below every score", currentOnMap: 0, livePP: 50 },
        { name: "improves an existing score", currentOnMap: 301.9, livePP: 360 },
        { name: "improves the top score", currentOnMap: 420.2, livePP: 430 },
        { name: "improves the last score", currentOnMap: 99.9, livePP: 110 },
    ])("matches a full recomputation: $name", ({ currentOnMap, livePP }) => {
        expect(ppGain(SCORES, currentOnMap, livePP)).toBeCloseTo(bruteForceGain(SCORES, currentOnMap, livePP), 6);
    });

    it("is 0 when the play does not beat the current score on this map", () => {
        expect(ppGain(SCORES, 350.1, 340)).toBe(0);
        expect(ppGain(SCORES, 350.1, 350.1)).toBe(0);
        expect(ppGain(SCORES, 0, Number.NaN)).toBe(0);
        expect(ppGain(SCORES, 0, Number.POSITIVE_INFINITY)).toBe(0);
    });

    it("counts the whole PP for a first ranked score", () => {
        expect(ppGain([], 0, 123.45)).toBeCloseTo(123.45);
    });

    it("is much smaller than the raw PP for a score far down the list", () => {
        expect(ppGain(SCORES, 0, 60)).toBeLessThan(60 * 0.965 ** 9 + 1e-9);
    });
});
