import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS, parseImportedOptions, sanitizeOptions } from "./schema";

describe("sanitizeOptions", () => {
    it("returns defaults for invalid input", () => {
        expect(sanitizeOptions(null)).toEqual(DEFAULT_OPTIONS);
        expect(sanitizeOptions("nope")).toEqual(DEFAULT_OPTIONS);
        expect(sanitizeOptions([])).toEqual(DEFAULT_OPTIONS);
    });

    it("keeps valid values", () => {
        const options = sanitizeOptions({ showPP: false, ppProvider: "scoresaber", uiScale: 1.5 });
        expect(options).toMatchObject({ showPP: false, ppProvider: "scoresaber", uiScale: 1.5 });
    });

    it("drops unknown keys and wrongly typed or non-finite values", () => {
        const options = sanitizeOptions({ showPP: "yes", ppProvider: "osu", uiScale: 99, hacked: true });
        expect(options).toEqual(DEFAULT_OPTIONS);
        expect("hacked" in options).toBe(false);
        expect(sanitizeOptions({ uiScale: Number.NaN }).uiScale).toBe(DEFAULT_OPTIONS.uiScale);
        expect(sanitizeOptions({ uiScale: Number.POSITIVE_INFINITY }).uiScale).toBe(DEFAULT_OPTIONS.uiScale);
    });
});

describe("parseImportedOptions", () => {
    it("rejects non-objects, arrays, and objects with no known option keys", () => {
        expect(parseImportedOptions(null)).toBeNull();
        expect(parseImportedOptions("text")).toBeNull();
        expect(parseImportedOptions([])).toBeNull();
        expect(parseImportedOptions({})).toBeNull();
        expect(parseImportedOptions({ unknown: true })).toBeNull();
    });

    it("accepts and sanitizes partial or full profiles", () => {
        expect(parseImportedOptions({ showPP: false })).toMatchObject({ ...DEFAULT_OPTIONS, showPP: false });
        expect(parseImportedOptions({ ...DEFAULT_OPTIONS, playerId: "76561198059961776", hacked: 1 })).toEqual({
            ...DEFAULT_OPTIONS,
            playerId: "76561198059961776",
        });
    });
});
