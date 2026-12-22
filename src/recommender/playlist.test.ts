import { describe, expect, it } from "vitest";
import { buildPlaylist } from "./playlist";
import type { MapMeta, MapRecommendation } from "./types";

const HASH = "91C70392FC1B3E2888405E9AD9831CAC066C3615";

const rec = (difficulty: MapRecommendation["difficulty"]): MapRecommendation => ({
    key: `${HASH}_${difficulty}_Standard`,
    hash: HASH,
    leaderboardId: 1,
    difficulty,
    characteristic: "Standard",
    stars: 9,
    maxPP: 380,
    existing: null,
    isChoke: false,
    safeAcc: 0.93,
    safeGain: 6,
    expectedAcc: 0.94,
    expectedPP: 360,
    expectedGain: 12,
    potentialAcc: 0.96,
    potentialPP: 410,
    potentialGain: 25,
    requiredAcc: 0.91,
    confidence: 0.85,
    recommendScore: 7.7,
    reason: "comfort",
});

describe("buildPlaylist", () => {
    it("deduplicates hashes and merges difficulties", () => {
        const meta = new Map<string, MapMeta>([
            [
                HASH,
                {
                    songName: "Appassionata",
                    songSubName: "",
                    songAuthorName: "Cashew",
                    levelAuthorName: "Jabob",
                    bpm: 160,
                    duration: 120,
                    coverUrl: null,
                    bsid: "4b615",
                },
            ],
        ]);
        const playlist = buildPlaylist(
            [rec("Expert"), rec("ExpertPlus"), rec("Expert")],
            meta,
            "PPv3 Picks",
            "Recommended maps",
        );

        expect(playlist.songs).toHaveLength(1);
        expect(playlist.songs[0]).toEqual({
            hash: HASH,
            songName: "Appassionata",
            levelAuthorName: "Jabob",
            difficulties: [
                { characteristic: "Standard", name: "Expert" },
                { characteristic: "Standard", name: "ExpertPlus" },
            ],
        });
    });
});
