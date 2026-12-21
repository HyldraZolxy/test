import { afterEach, describe, expect, it, vi } from "vitest";
import {
    fetchPlayerScores,
    parseBeatLeaderPage,
    parseScoreSaberPage,
    parseScoreSaberV3Page,
    toPlayerScores,
} from "./playerScores";

const HASH = "a060f2b4d6e4157a28fca33139205955a7a98847";

describe("score page parsers", () => {
    it("reads ScoreSaber scores (game mode 'SoloStandard', numeric difficulty)", () => {
        const entries = parseScoreSaberPage({
            playerScores: [
                { score: { pp: 380.04 }, leaderboard: { songHash: HASH, difficulty: { difficulty: 9, gameMode: "SoloStandard" } } },
            ],
        });
        expect(entries).toEqual([{ key: `${HASH.toUpperCase()}_ExpertPlus_Standard`, pp: 380.04 }]);
    });

    it("reads ScoreSaber v2 (PPv3) scores", () => {
        const entries = parseScoreSaberV3Page({
            data: [
                {
                    score: { pp: 408.85 },
                    leaderboard: { map: { hash: HASH }, difficulty: { difficulty: 9, gameMode: "SoloStandard" } },
                },
            ],
        });
        expect(entries).toEqual([{ key: `${HASH.toUpperCase()}_ExpertPlus_Standard`, pp: 408.85 }]);
    });

    it("reads BeatLeader compact scores", () => {
        const entries = parseBeatLeaderPage({
            data: [{ score: { pp: 420.23 }, leaderboard: { songHash: HASH, difficulty: 7, modeName: "Standard" } }],
        });
        expect(entries).toEqual([{ key: `${HASH.toUpperCase()}_Expert_Standard`, pp: 420.23 }]);
    });
});

describe("toPlayerScores", () => {
    it("keeps ranked scores deduplicated by map, sorted best first", () => {
        const scores = toPlayerScores([
            { key: "A", pp: 100 },
            { key: "A", pp: 250 },
            { key: "B", pp: 300 },
            { key: "C", pp: 0 }, // unranked
            { key: "D", pp: Number.NaN },
        ]);
        expect(scores.sortedPP).toEqual([300, 250]);
        expect(scores.byMap.get("A")).toBe(250);
        expect(scores.byMap.has("C")).toBe(false);
        expect(scores.byMap.has("D")).toBe(false);
    });
});

describe("malformed page rows", () => {
    it("skips incomplete rows safely", () => {
        expect(
            parseScoreSaberPage({
                playerScores: [
                    {},
                    { score: { pp: 200 }, leaderboard: { songHash: "" } },
                    { score: { pp: 200 }, leaderboard: { songHash: HASH, difficulty: { difficulty: 9, gameMode: "SoloStandard" } } },
                ],
            }),
        ).toHaveLength(1);

        expect(
            parseBeatLeaderPage({
                data: [
                    {},
                    { score: { pp: Number.POSITIVE_INFINITY }, leaderboard: { songHash: HASH, difficulty: 9, modeName: "Standard" } },
                    { score: { pp: 150 }, leaderboard: { songHash: HASH, difficulty: 7, modeName: "Standard" } },
                ],
            }),
        ).toHaveLength(1);
    });
});

describe("fetchPlayerScores", () => {
    afterEach(() => vi.unstubAllGlobals());

    const page = (pps: number[], offset = 0) =>
        new Response(
            JSON.stringify({
                data: pps.map((pp, i) => ({
                    score: { pp },
                    leaderboard: { songHash: `${i + offset}`.padStart(40, "0"), difficulty: 9, modeName: "Standard" },
                })),
            }),
        );

    it("pages until the first unranked score", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(page(Array.from({ length: 100 }, (_, i) => 500 - i), 0))
            .mockResolvedValueOnce(page([300, 200, 0, 0], 100));
        vi.stubGlobal("fetch", fetchMock);

        const scores = await fetchPlayerScores("beatleader", "123");

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[1][0]).toContain("/player/123/scores/compact?sortBy=pp&order=desc&count=100&page=2");
        expect(scores?.sortedPP).toHaveLength(102);
    });

    it("returns null for an unknown player and rejects when unreachable", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
        expect(await fetchPlayerScores("scoresaber", "1")).toBeNull();

        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("CORS")));
        await expect(fetchPlayerScores("scoresaber", "1")).rejects.toThrow();
    });

    it("stops immediately when given an aborted AbortSignal", async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        const controller = new AbortController();
        controller.abort();

        await expect(fetchPlayerScores("scoresaber", "1", controller.signal)).rejects.toThrow();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("uses the v2 realm 2 endpoint for scoresaberV3", async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    data: [
                        {
                            score: { pp: 408.85 },
                            leaderboard: {
                                map: { hash: HASH },
                                difficulty: { difficulty: 9, gameMode: "SoloStandard" },
                            },
                        },
                    ],
                }),
            ),
        );
        vi.stubGlobal("fetch", fetchMock);

        const scores = await fetchPlayerScores("scoresaberV3", "123");

        expect(fetchMock.mock.calls[0][0]).toContain("/api/v2/players/123/scores?realmId=2&sort=top&limit=100&page=1");
        expect(scores?.sortedPP).toEqual([408.85]);
    });
});
