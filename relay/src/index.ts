/**
 * CORS relay for the overlay (Cloudflare Worker).
 *
 * ScoreSaber and BeatLeader only allow browser requests from localhost, so an overlay opened from
 * file:/// (the OBS setup) cannot read them. This worker forwards a strict allowlist of read-only
 * endpoints and adds `Access-Control-Allow-Origin: *`. It is not an open proxy.
 *
 * URL scheme: `https://<worker>/<platform><upstream path>?<query>`,
 * e.g. `/scoresaber/api/player/76561198000000000/scores?sort=top&limit=100&page=1`.
 */

interface Upstream {
    origin: string;
    paths: RegExp[];
}

const PLAYER_ID = String.raw`\d{1,20}`;
const MAP_HASH = "[0-9a-fA-F]{40}";

/** Every endpoint the overlay needs, and nothing else. */
export const UPSTREAMS: Record<string, Upstream> = {
    scoresaber: {
        origin: "https://scoresaber.com",
        paths: [
            new RegExp(`^/api/player/${PLAYER_ID}/scores$`),
            new RegExp(`^/api/leaderboard/by-hash/${MAP_HASH}/info$`),
            new RegExp(`^/api/v2/leaderboards/hash/${MAP_HASH}/SoloStandard/[13579]$`),
            new RegExp(`^/api/v2/realms/2/pp-curve$`),
            new RegExp(`^/api/v2/players/${PLAYER_ID}/basic$`),
            new RegExp(`^/api/v2/players/${PLAYER_ID}/scores$`),
        ],
    },
    beatleader: {
        origin: "https://api.beatleader.xyz",
        paths: [new RegExp(`^/player/${PLAYER_ID}/scores/compact$`), new RegExp(`^/map/hash/${MAP_HASH}$`)],
    },
};

/** Responses are cached at the edge briefly: absorbs bursts without delaying fresh scores much. */
const CACHE_SECONDS = 15;
const UPSTREAM_TIMEOUT_MS = 10_000;
const FORWARDED_HEADERS = ["Content-Type", "Retry-After"] as const;

const CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Max-Age": "86400",
};

/** Resolves a relay URL to its upstream URL, or null if it is not allowlisted. */
export function resolveUpstream(url: URL): string | null {
    const [, platform = "", ...rest] = url.pathname.split("/");
    const upstream = UPSTREAMS[platform];
    const path = `/${rest.join("/")}`;
    if (!upstream || !upstream.paths.some((pattern) => pattern.test(path))) return null;
    return `${upstream.origin}${path}${url.search}`;
}

function reply(status: number, body: string, cacheControl = "no-store"): Response {
    return new Response(body, {
        status,
        headers: { ...CORS_HEADERS, "Content-Type": "text/plain", "Cache-Control": cacheControl },
    });
}

export default {
    async fetch(request: Request): Promise<Response> {
        if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
        if (request.method !== "GET") return reply(405, "Method not allowed");

        const target = resolveUpstream(new URL(request.url));
        if (!target) return reply(404, "Not an allowed endpoint");

        let upstream: Response;
        try {
            upstream = await fetch(target, {
                headers: {
                    "User-Agent": "beat-saber-overlay-relay/1.0",
                    Accept: "application/json",
                },
                signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
                // Cloudflare-specific: cache successful/404 responses only, never 429/5xx errors
                cf: {
                    cacheEverything: true,
                    cacheTtlByStatus: {
                        "200-299": CACHE_SECONDS,
                        "404": CACHE_SECONDS,
                        "400-599": 0,
                    },
                },
            } as RequestInit);
        } catch {
            return reply(502, "Upstream unavailable");
        }

        const headers = new Headers(CORS_HEADERS);
        for (const name of FORWARDED_HEADERS) {
            const value = upstream.headers.get(name);
            if (value) headers.set(name, value);
        }
        const cacheable = upstream.ok || upstream.status === 404;
        headers.set("Cache-Control", cacheable ? `public, max-age=${CACHE_SECONDS}` : "no-store");

        return new Response(upstream.body, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers,
        });
    },
};
