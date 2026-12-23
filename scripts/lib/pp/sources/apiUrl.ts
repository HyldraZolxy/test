import { SCORE_RELAY_URL } from "../../config";

export type Platform = "scoresaber" | "beatleader";

const API_ORIGINS: Record<Platform, string> = {
    scoresaber: "https://scoresaber.com",
    beatleader: "https://api.beatleader.xyz",
};

/**
 * Whether ScoreSaber/BeatLeader official APIs can be reached from the current environment.
 * On `file:///` (OBS local file) without a configured relay, browsers block these calls via CORS.
 */
export function canCallOfficialApis(): boolean {
    if (SCORE_RELAY_URL.trim().length > 0) return true;
    if (typeof window === "undefined") return true;
    return window.location.protocol !== "file:";
}

/** Builds a fetch AbortSignal combining a timeout with an optional caller signal. */
export function fetchSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * URL of a ScoreSaber/BeatLeader API endpoint, routed through the CORS relay when one is configured
 * (required from file:///). Every path used here must be allowlisted in `relay/src/index.ts`.
 */
export function apiUrl(platform: Platform, pathAndQuery: string): string {
    const relay = SCORE_RELAY_URL.trim().replace(/\/+$/, "");
    return relay ? `${relay}/${platform}${pathAndQuery}` : `${API_ORIGINS[platform]}${pathAndQuery}`;
}
