import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { resolveUpstream } from "./index";

const PLAYER = "76561198059961776";
const HASH = "395477673EEADF9B79B9C6B58E99D87C138E0D77";
const relay = (path: string) => new URL(`https://relay.example.workers.dev${path}`);

describe("resolveUpstream", () => {
    it("maps allowlisted endpoints to their upstream", () => {
        expect(resolveUpstream(relay(`/scoresaber/api/player/${PLAYER}/scores?sort=top&page=2`))).toBe(
            `https://scoresaber.com/api/player/${PLAYER}/scores?sort=top&page=2`,
        );
        expect(resolveUpstream(relay(`/scoresaber/api/leaderboard/by-hash/${HASH}/info?difficulty=3`))).toBe(
            `https://scoresaber.com/api/leaderboard/by-hash/${HASH}/info?difficulty=3`,
        );
        expect(resolveUpstream(relay(`/scoresaber/api/v2/leaderboards/hash/${HASH}/SoloStandard/9?realmId=2`))).toBe(
            `https://scoresaber.com/api/v2/leaderboards/hash/${HASH}/SoloStandard/9?realmId=2`,
        );
        expect(resolveUpstream(relay(`/scoresaber/api/v2/realms/2/pp-curve?leaderboardId=692760`))).toBe(
            `https://scoresaber.com/api/v2/realms/2/pp-curve?leaderboardId=692760`,
        );
        expect(resolveUpstream(relay(`/scoresaber/api/v2/players/${PLAYER}/basic?realmId=2`))).toBe(
            `https://scoresaber.com/api/v2/players/${PLAYER}/basic?realmId=2`,
        );
        expect(resolveUpstream(relay(`/scoresaber/api/v2/players/${PLAYER}/scores?realmId=2&sort=top&limit=100&page=1`))).toBe(
            `https://scoresaber.com/api/v2/players/${PLAYER}/scores?realmId=2&sort=top&limit=100&page=1`,
        );
        expect(resolveUpstream(relay(`/beatleader/player/${PLAYER}/scores/compact?count=100`))).toBe(
            `https://api.beatleader.xyz/player/${PLAYER}/scores/compact?count=100`,
        );
        expect(resolveUpstream(relay(`/beatleader/map/hash/${HASH}`))).toBe(`https://api.beatleader.xyz/map/hash/${HASH}`);
    });

    it("refuses everything else (not an open proxy)", () => {
        expect(resolveUpstream(relay("/scoresaber/api/players"))).toBeNull();
        expect(resolveUpstream(relay("/scoresaber/api/v2/players"))).toBeNull();
        expect(resolveUpstream(relay("/scoresaber/api/v2/realms/1/pp-curve"))).toBeNull();
        expect(resolveUpstream(relay(`/beatleader/player/${PLAYER}`))).toBeNull();
        expect(resolveUpstream(relay("/example/anything"))).toBeNull();
        expect(resolveUpstream(relay(`/scoresaber/api/player/abc/scores`))).toBeNull();
        expect(resolveUpstream(relay(`/scoresaber/api/player/${PLAYER}/scores/../../admin`))).toBeNull();
    });
});

describe("worker.fetch", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("forwards the upstream response with CORS headers and strips Set-Cookie", async () => {
        const upstream = vi.fn().mockResolvedValue(
            new Response('{"ok":true}', {
                status: 200,
                headers: { "Content-Type": "application/json", "Set-Cookie": "secret=1" },
            }),
        );
        vi.stubGlobal("fetch", upstream);

        const res = await worker.fetch(new Request(relay(`/beatleader/map/hash/${HASH}`)));

        expect(upstream).toHaveBeenCalledWith(`https://api.beatleader.xyz/map/hash/${HASH}`, expect.anything());
        expect(res.status).toBe(200);
        expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect(res.headers.get("Cache-Control")).toBe("public, max-age=15");
        expect(res.headers.get("Content-Type")).toBe("application/json");
        expect(res.headers.get("Set-Cookie")).toBeNull();
        expect(await res.json()).toEqual({ ok: true });
    });

    it("does not cache 429/5xx upstream errors and replies 502 with CORS on failure", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("rate limited", { status: 429, headers: { "Retry-After": "3" } })));
        const rateLimited = await worker.fetch(new Request(relay(`/beatleader/map/hash/${HASH}`)));
        expect(rateLimited.status).toBe(429);
        expect(rateLimited.headers.get("Cache-Control")).toBe("no-store");
        expect(rateLimited.headers.get("Retry-After")).toBe("3");

        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
        const failed = await worker.fetch(new Request(relay(`/beatleader/map/hash/${HASH}`)));
        expect(failed.status).toBe(502);
        expect(failed.headers.get("Access-Control-Allow-Origin")).toBe("*");
        expect(failed.headers.get("Cache-Control")).toBe("no-store");
    });

    it("answers CORS preflight and rejects other methods and paths", async () => {
        expect((await worker.fetch(new Request(relay("/x"), { method: "OPTIONS" }))).status).toBe(204);
        expect((await worker.fetch(new Request(relay("/x"), { method: "POST" }))).status).toBe(405);
        expect((await worker.fetch(new Request(relay("/scoresaber/api/players")))).status).toBe(404);
    });
});
