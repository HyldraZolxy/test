import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { LOW_ENERGY_THRESHOLD, MAX_MULTIPLIER } from "../../config";
import { useBeatmap, useCombo, useConnectionState, useEnergy, useInSong, useScore } from "../../game/hooks";
import type { BeatmapInfo, Rank } from "../../game/protocol";
import { gameStore } from "../../game/store";
import { useOverlayOption } from "../../options/store";
import { rankedStore } from "../../pp/rankedService";
import type { LivePlatformPP } from "../../pp/types";
import { useLivePP } from "../../pp/useLivePP";
import { getSaberTheme, type SaberTheme } from "../../utils/color";
import {
    calculateNotesFromMaxScore,
    coverDataUrl,
    formatAcc,
    formatScore,
    getDifficultyStyle,
    type DifficultyStyle,
} from "../../utils/format";

/**
 * Display-ready values shared by every skin. Skins only decide how things look;
 * what is shown and how it is computed lives here.
 */

export interface ScoreDisplay {
    score: string;
    /** Accuracy percentage with 2 decimals, without the % sign. */
    acc: string;
    rank: Rank;
}

export function useScoreDisplay(): ScoreDisplay {
    const { score, acc, rank } = useScore();
    return { score: formatScore(score), acc: formatAcc(acc), rank };
}

export interface ComboDisplay {
    combo: number;
    multiplier: number;
    /** Multiplier bar fill, 0..1 (full once the max multiplier is reached). */
    fill: number;
}

export function useComboDisplay(): ComboDisplay {
    const { combo, multiplier, multiplierProgress } = useCombo();
    return { combo, multiplier, fill: multiplier >= MAX_MULTIPLIER ? 1 : multiplierProgress };
}

export interface EnergyDisplay {
    /** 0..1 */
    energy: number;
    percent: number;
    low: boolean;
}

export function useEnergyDisplay(): EnergyDisplay {
    const energy = useEnergy();
    return { energy, percent: Math.round(energy * 100), low: energy < LOW_ENERGY_THRESHOLD };
}

export interface PPDisplay {
    /** False when PP are hidden or the map is not ranked. */
    visible: boolean;
    beatleader: LivePlatformPP | null;
    scoresaber: LivePlatformPP | null;
    scoresaberV3: LivePlatformPP | null;
}

/** Live PP filtered by the user's provider choice (and without the gain when it is disabled). */
export function usePPDisplay(): PPDisplay {
    const showPP = useOverlayOption("showPP");
    const showPPv3 = useOverlayOption("showPPv3");
    const showPPGain = useOverlayOption("showPPGain");
    const ppProvider = useOverlayOption("ppProvider");
    const live = useLivePP({ enabled: showPP, provider: ppProvider, includeGain: showPPGain, includeV3: showPPv3 });
    return {
        visible: showPP && Boolean(live.beatleader || live.scoresaber || live.scoresaberV3),
        beatleader: live.beatleader,
        scoresaber: live.scoresaber,
        scoresaberV3: live.scoresaberV3,
    };
}

/**
 * Whether any PP badge would be rendered for the current map and settings,
 * without subscribing to accuracy or running PP formulas.
 */
export function useHasVisiblePP(): boolean {
    const showPP = useOverlayOption("showPP");
    const showPPv3 = useOverlayOption("showPPv3");
    const ppProvider = useOverlayOption("ppProvider");
    const data = useSyncExternalStore(rankedStore.subscribe, () => rankedStore.getState().data);
    const zenMode = useSyncExternalStore(gameStore.subscribe, () => Boolean(gameStore.getState().mod?.zenMode));

    if (!showPP || zenMode || !data) return false;
    return (
        (ppProvider !== "scoresaber" && Boolean(data.beatleader)) ||
        (ppProvider !== "beatleader" && Boolean(data.scoresaber)) ||
        (showPPv3 && Boolean(data.scoresaberV3))
    );
}

/** Saber colors of the current map (or defaults when disabled in settings). */
export function useSaberTheme(beatmap?: BeatmapInfo | null): SaberTheme {
    const storeBeatmap = useBeatmap();
    const useCustomSaberColors = useOverlayOption("useCustomSaberColors");
    const colors = (beatmap ?? storeBeatmap)?.color;
    return useMemo(() => getSaberTheme(colors, useCustomSaberColors), [colors, useCustomSaberColors]);
}

/** Note count of a map, recovered from its max score when the game does not send it. */
export function notesCountOf(beatmap: BeatmapInfo): number {
    return beatmap.notesCount > 0 ? beatmap.notesCount : calculateNotesFromMaxScore(beatmap.maxScore);
}

export interface BeatmapDisplay {
    beatmap: BeatmapInfo;
    cover: string | null;
    diff: DifficultyStyle;
    notes: number;
}

/** Memoized display data of the current beatmap (cover data URL, difficulty badge, note count). */
export function useBeatmapDisplay(): BeatmapDisplay | null {
    const beatmap = useBeatmap();
    return useMemo(() => {
        if (!beatmap) return null;
        return {
            beatmap,
            cover: coverDataUrl(beatmap.songCover),
            diff: getDifficultyStyle(beatmap.difficultyEnum, beatmap.difficulty),
            notes: notesCountOf(beatmap),
        };
    }, [beatmap]);
}

/** Whether the "waiting for a song" indicator should be shown. */
export function useStandbyVisible(): boolean {
    const showStandby = useOverlayOption("showStandby");
    const inSong = useInSong();
    const connection = useConnectionState();
    return showStandby && !inSong && connection === "connected";
}

/** Becomes false `delayMs` after `hideWhen` turns true; true again as soon as it turns false. */
export function useAutoHide(hideWhen: boolean, delayMs: number): boolean {
    const [cycle, setCycle] = useState(0);
    const [hiddenCycle, setHiddenCycle] = useState(-1);
    const [wasHiding, setWasHiding] = useState(hideWhen);

    if (hideWhen !== wasHiding) {
        setWasHiding(hideWhen);
        if (hideWhen) setCycle((c) => c + 1);
    }

    useEffect(() => {
        if (!hideWhen) return;
        const currentCycle = cycle;
        const timer = window.setTimeout(() => setHiddenCycle(currentCycle), delayMs);
        return () => window.clearTimeout(timer);
    }, [hideWhen, delayMs, cycle]);

    return !hideWhen || hiddenCycle !== cycle;
}
