import { API_FETCH_TIMEOUT_MS } from "../../config";
import type { Curve } from "../curves";
import { SCORESABER_DIFFICULTY_IDS, type MapRef } from "../mapKey";
import { scoreSaberMaxPP } from "../scoresaber";
import type { ScoreSaberV3MapInfo } from "../types";
import { apiUrl, fetchSignal } from "./apiUrl";

/** ScoreSaber v2 realm ID for PPv3. */
export const SCORESABER_PPV3_REALM_ID = 2;

interface ScoreSaberV2Leaderboard {
    id?: number;
    realm?: {
        leaderboardStatus?: string;
        stars?: number;
        positiveModifiers?: boolean;
    };
}

interface ScoreSaberV2CurveResponse {
    maxPP?: number;
    curve?: unknown;
    positiveModifierCurve?: unknown;
}

function parseCurve(raw: unknown): [number, number][] {
    if (!Array.isArray(raw)) return [];
    const points: [number, number][] = [];
    for (const item of raw) {
        if (
            Array.isArray(item) &&
            item.length >= 2 &&
            typeof item[0] === "number" &&
            typeof item[1] === "number" &&
            Number.isFinite(item[0]) &&
            Number.isFinite(item[1])
        ) {
            points.push([item[0], item[1]]);
        }
    }
    return points;
}

/**
 * ScoreSaber PPv3 (Realm 2) leaderboard info and dynamic per-map curve.
 * Rejects when the API is unreachable (CORS on file:///, network…); resolves to null when not ranked.
 */
export async function fetchScoreSaberV3Map(ref: MapRef, signal?: AbortSignal): Promise<ScoreSaberV3MapInfo | null> {
    if (ref.characteristic !== "Standard") return null; // Only SoloStandard leaderboards are ranked
    const diffId = SCORESABER_DIFFICULTY_IDS[ref.difficulty];
    const lbRes = await fetch(
        apiUrl(
            "scoresaber",
            `/api/v2/leaderboards/hash/${ref.hash}/SoloStandard/${diffId}?realmId=${SCORESABER_PPV3_REALM_ID}`,
        ),
        { signal: fetchSignal(API_FETCH_TIMEOUT_MS, signal) },
    );
    if (lbRes.status === 404) return null;
    if (!lbRes.ok) throw new Error(`ScoreSaber v2 HTTP ${lbRes.status}`);

    const lb = (await lbRes.json()) as ScoreSaberV2Leaderboard;
    const stars = lb?.realm?.stars;
    if (
        typeof lb?.id !== "number" ||
        lb.realm?.leaderboardStatus !== "RANKED" ||
        typeof stars !== "number" ||
        !Number.isFinite(stars) ||
        stars <= 0
    ) {
        return null;
    }

    const curveRes = await fetch(
        apiUrl("scoresaber", `/api/v2/realms/${SCORESABER_PPV3_REALM_ID}/pp-curve?leaderboardId=${lb.id}`),
        { signal: fetchSignal(API_FETCH_TIMEOUT_MS, signal) },
    );
    if (curveRes.status === 404) return null;
    if (!curveRes.ok) throw new Error(`ScoreSaber v2 curve HTTP ${curveRes.status}`);

    const curveData = (await curveRes.json()) as ScoreSaberV2CurveResponse;
    const curve: Curve = parseCurve(curveData?.curve);
    if (curve.length < 2) return null;

    const posCurve = parseCurve(curveData?.positiveModifierCurve);
    const maxPP =
        typeof curveData?.maxPP === "number" && Number.isFinite(curveData.maxPP) && curveData.maxPP > 0
            ? curveData.maxPP
            : scoreSaberMaxPP(stars);

    return {
        stars,
        maxPP,
        positiveModifiers: lb.realm?.positiveModifiers === true,
        curve,
        positiveModifierCurve: posCurve.length >= 2 ? posCurve : null,
    };
}
