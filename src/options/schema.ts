import { DEFAULT_UI_SCALE, MAX_UI_SCALE, MIN_UI_SCALE } from "../config";

/** Which leaderboard(s) the live PP display shows. */
export type PPProvider = "beatleader" | "scoresaber" | "both";

export const PP_PROVIDERS: readonly PPProvider[] = ["both", "beatleader", "scoresaber"];

/**
 * User-configurable overlay options, persisted locally and shared between OBS sources.
 * To add an option: add it here, to {@link DEFAULT_OPTIONS}, and to `settings/settingsSchema.ts`.
 */
export interface OverlayOptions {
    showSongCard: boolean;
    showSongProgress: boolean;
    showScore: boolean;
    showRank: boolean;
    showPP: boolean;
    /** Shows a separate badge for ScoreSaber PPv3 (Realm 2). */
    showPPv3: boolean;
    /** Shows the total PP the current play would add to the player's profile. */
    showPPGain: boolean;
    ppProvider: PPProvider;
    showCombo: boolean;
    showMultiplier: boolean;
    showEnergy: boolean;
    showConnectionBadge: boolean;
    showStandby: boolean;
    useCustomSaberColors: boolean;
    uiScale: number;
    /** ScoreSaber / BeatLeader player ID (Steam or Quest ID), used for the PP gain. Empty: disabled. */
    playerId: string;
}

/** Keys of the on/off options (rendered as toggles in the settings panel). */
export type BooleanOptionKey = {
    [K in keyof OverlayOptions]: OverlayOptions[K] extends boolean ? K : never;
}[keyof OverlayOptions];

export const DEFAULT_OPTIONS: Readonly<OverlayOptions> = {
    showSongCard: true,
    showSongProgress: true,
    showScore: true,
    showRank: true,
    showPP: true,
    showPPv3: true,
    showPPGain: true,
    ppProvider: "both",
    showCombo: true,
    showMultiplier: true,
    showEnergy: true,
    showConnectionBadge: true,
    showStandby: true,
    useCustomSaberColors: true,
    uiScale: DEFAULT_UI_SCALE,
    playerId: "",
};

/** Steam64 and Quest IDs are numeric. */
export const PLAYER_ID_PATTERN = /^\d{1,20}$/;

/**
 * Builds valid options from untrusted input (imported file, storage, other windows):
 * unknown keys are dropped and invalid values fall back to their defaults.
 */
export function sanitizeOptions(input: unknown): OverlayOptions {
    const result: OverlayOptions = { ...DEFAULT_OPTIONS };
    if (!input || typeof input !== "object" || Array.isArray(input)) return result;
    const raw = input as Record<string, unknown>;

    for (const key of Object.keys(DEFAULT_OPTIONS) as (keyof OverlayOptions)[]) {
        const value = raw[key];
        if (typeof DEFAULT_OPTIONS[key] === "boolean" && typeof value === "boolean") {
            (result as unknown as Record<string, unknown>)[key] = value;
        }
    }
    if (PP_PROVIDERS.includes(raw.ppProvider as PPProvider)) {
        result.ppProvider = raw.ppProvider as PPProvider;
    }
    if (typeof raw.playerId === "string" && (raw.playerId === "" || PLAYER_ID_PATTERN.test(raw.playerId))) {
        result.playerId = raw.playerId;
    }
    if (
        typeof raw.uiScale === "number" &&
        Number.isFinite(raw.uiScale) &&
        raw.uiScale >= MIN_UI_SCALE &&
        raw.uiScale <= MAX_UI_SCALE
    ) {
        result.uiScale = raw.uiScale;
    }
    return result;
}

/**
 * Validates an imported profile JSON object.
 * Returns null when the input is not a plain object containing at least one known option key.
 */
export function parseImportedOptions(input: unknown): OverlayOptions | null {
    if (!input || typeof input !== "object" || Array.isArray(input)) return null;
    const raw = input as Record<string, unknown>;
    const hasKnownKey = (Object.keys(DEFAULT_OPTIONS) as (keyof OverlayOptions)[]).some((key) =>
        Object.hasOwn(raw, key),
    );
    return hasKnownKey ? sanitizeOptions(raw) : null;
}
