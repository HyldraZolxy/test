import { useMemo, useSyncExternalStore } from "react";
import { usePPInputs } from "../game/hooks";
import type { PPProvider } from "../options/schema";
import { calculateBeatLeaderPP } from "./beatleader";
import { round2 } from "./curves";
import { getActiveModifiers } from "./modifiers";
import { playerScoresStore, type PlatformScores } from "./playerScoresService";
import { ppGain } from "./ppGain";
import { rankedStore } from "./rankedService";
import { calculateScoreSaberPP } from "./scoresaber";
import { calculateScoreSaberV3PP } from "./scoresaberV3";
import type { LivePlatformPP, LivePP } from "./types";

const roundStars = (stars: number) => Math.round(stars * 10) / 10;

const DISABLED_PP: LivePP = { isRanked: false, isLoading: false, scoresaber: null, scoresaberV3: null, beatleader: null };

export interface UseLivePPOptions {
    enabled?: boolean;
    provider?: PPProvider;
    includeGain?: boolean;
    includeV3?: boolean;
}

function platformPP(
    stars: number,
    pp: number,
    scores: PlatformScores | null,
    key: string,
    includeGain: boolean,
): LivePlatformPP {
    const gain =
        includeGain && scores ? round2(ppGain(scores.sortedPP, scores.byMap.get(key) ?? 0, pp, scores.total)) : null;
    return { stars: roundStars(stars), pp, gain };
}

/**
 * Live PP of the current play on ScoreSaber, ScoreSaber PPv3 and BeatLeader, recomputed on every
 * accuracy, modifier or soft-fail change. A null platform means the map is not ranked there.
 * `gain` is the total PP the play would add to the player's profile (null without player data).
 */
export function useLivePP(options?: UseLivePPOptions): LivePP {
    const enabled = options?.enabled ?? true;
    const provider = options?.provider ?? "both";
    const includeGain = options?.includeGain ?? true;
    const includeV3 = options?.includeV3 ?? true;

    const { data, isLoading } = useSyncExternalStore(rankedStore.subscribe, rankedStore.getState);
    const player = useSyncExternalStore(playerScoresStore.subscribe, playerScoresStore.getState);
    const { acc, mod, softFailed } = usePPInputs();

    return useMemo(() => {
        if (!enabled) return DISABLED_PP;
        // Zen mode is never scored
        const modifiers = getActiveModifiers(mod, softFailed);
        const ss = mod?.zenMode || provider === "beatleader" ? null : data?.scoresaber?.info;
        const ssV3 = mod?.zenMode || !includeV3 ? null : data?.scoresaberV3?.info;
        const bl = mod?.zenMode || provider === "scoresaber" ? null : data?.beatleader?.info;
        const key = data?.key ?? "";
        const scoresaber = ss
            ? platformPP(ss.stars, calculateScoreSaberPP(ss, acc, modifiers), player.scoresaber, key, includeGain)
            : null;
        const scoresaberV3 = ssV3
            ? platformPP(
                  ssV3.stars,
                  calculateScoreSaberV3PP(ssV3, acc, modifiers),
                  player.scoresaberV3,
                  key,
                  includeGain,
              )
            : null;
        const beatleader = bl
            ? platformPP(bl.stars, calculateBeatLeaderPP(bl, acc, modifiers), player.beatleader, key, includeGain)
            : null;
        return {
            isRanked: Boolean(scoresaber || scoresaberV3 || beatleader),
            isLoading,
            scoresaber,
            scoresaberV3,
            beatleader,
        };
    }, [enabled, provider, includeGain, includeV3, data, isLoading, player, acc, mod, softFailed]);
}
