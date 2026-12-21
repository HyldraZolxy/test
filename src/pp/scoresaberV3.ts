import { interpolate, round2 } from "./curves";
import type { ModifierCode } from "./modifiers";
import { scoreSaberModifierMultiplier } from "./scoresaber";
import type { ScoreSaberV3MapInfo } from "./types";

/**
 * ScoreSaber PPv3 (Realm 2).
 *
 * Unlike Realm 1 (which applies a static curve to modifier-adjusted accuracy),
 * PPv3 assigns a dynamic per-map curve and zeroes out negative-modifier plays.
 */
export const SCORESABER_PPV3_ZERO_MODIFIERS: ReadonlySet<ModifierCode> = new Set([
    "NF",
    "NO",
    "NB",
    "NA",
    "SS",
]);

/**
 * Live ScoreSaber PPv3 for a modifier-neutral accuracy (0..1).
 */
export function calculateScoreSaberV3PP(
    map: ScoreSaberV3MapInfo,
    accuracy: number,
    modifiers: ReadonlySet<ModifierCode>,
): number {
    if (map.maxPP <= 0 || accuracy <= 0 || !Number.isFinite(accuracy) || map.curve.length === 0) {
        return 0;
    }
    for (const code of modifiers) {
        if (SCORESABER_PPV3_ZERO_MODIFIERS.has(code)) return 0;
    }

    const usePositiveCurve =
        map.positiveModifiers && map.positiveModifierCurve !== null && map.positiveModifierCurve.length > 0;
    const curve = usePositiveCurve ? map.positiveModifierCurve! : map.curve;
    const adjustedAcc = usePositiveCurve ? accuracy * scoreSaberModifierMultiplier(modifiers, true) : accuracy;

    return round2(Math.max(0, interpolate(curve, adjustedAcc) * map.maxPP));
}
