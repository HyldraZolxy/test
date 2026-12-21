/**
 * Weighted total PP and live PP gain.
 *
 * ScoreSaber and BeatLeader compute a player's total the same way: ranked scores sorted by PP,
 * the n-th best (0-based) counts for `pp × 0.965^n`. A new score only counts if it beats the
 * player's current score on the same leaderboard, and it then replaces it.
 * Verified against both APIs on a real profile (1266 SS / 671 BL scores, < 0.02 pp difference).
 */

export const PP_WEIGHT_DECAY = 0.965;

/** Weighted total of PP values sorted from best to worst. */
export function weightedTotal(sortedDesc: readonly number[]): number {
    let total = 0;
    let weight = 1;
    for (const pp of sortedDesc) {
        total += pp * weight;
        weight *= PP_WEIGHT_DECAY;
    }
    return total;
}

/**
 * Total PP the player would gain if the current play were uploaded now.
 *
 * @param sortedDesc the player's ranked score PP, best first
 * @param currentOnMap the player's current PP on this leaderboard (0 if none)
 * @param livePP PP of the play in progress
 * @param currentTotal `weightedTotal(sortedDesc)`, when already known
 */
export function ppGain(
    sortedDesc: readonly number[],
    currentOnMap: number,
    livePP: number,
    currentTotal = weightedTotal(sortedDesc),
): number {
    if (!Number.isFinite(livePP) || livePP <= currentOnMap) return 0;

    let total = 0;
    let weight = 1;
    let replaced = currentOnMap <= 0;
    let inserted = false;
    for (const pp of sortedDesc) {
        if (!replaced && pp === currentOnMap) {
            replaced = true; // the old score on this map is superseded
            continue;
        }
        if (!inserted && livePP >= pp) {
            total += livePP * weight;
            weight *= PP_WEIGHT_DECAY;
            inserted = true;
        }
        total += pp * weight;
        weight *= PP_WEIGHT_DECAY;
    }
    if (!inserted) total += livePP * weight;

    return Math.max(0, total - currentTotal);
}
