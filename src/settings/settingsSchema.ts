import type { BooleanOptionKey, PPProvider } from "../options/schema";

export interface ToggleSetting {
    key: BooleanOptionKey;
    label: string;
    description: string;
}

/** Non-toggle controls rendered below a section's toggles. */
export type SectionControl = "ppProvider" | "playerId" | "uiScale";

export interface SettingsSection {
    id: string;
    title: string;
    icon: string;
    toggles: ToggleSetting[];
    controls?: SectionControl[];
}

/** Layout of the settings panel. Adding an on/off option only requires a new entry here. */
export const SETTINGS_SECTIONS: SettingsSection[] = [
    {
        id: "song",
        title: "Song & Track",
        icon: "🎵",
        toggles: [
            { key: "showSongCard", label: "Song card", description: "Title, artist, mapper, cover and BPM" },
            { key: "showSongProgress", label: "Progress bar & time", description: "Elapsed and remaining time" },
        ],
    },
    {
        id: "performance",
        title: "Score & Performance",
        icon: "⚡",
        toggles: [
            { key: "showScore", label: "Score panel", description: "Score and accuracy" },
            { key: "showRank", label: "Rank badge", description: "Live rank letter (SS, S, A…)" },
            { key: "showPP", label: "Performance Points", description: "Live PP on ranked maps" },
            {
                key: "showPPv3",
                label: "ScoreSaber PPv3",
                description: "Show a separate badge for ScoreSaber PPv3",
            },
            {
                key: "showPPGain",
                label: "PP gain",
                description: "Total PP the play would add to your profile (needs your player ID)",
            },
            { key: "showCombo", label: "Combo counter", description: "Consecutive notes hit" },
            { key: "showMultiplier", label: "Multiplier", description: "x1 / x2 / x4 / x8 steps and progress" },
        ],
        controls: ["ppProvider", "playerId"],
    },
    {
        id: "energy",
        title: "Energy",
        icon: "🔋",
        toggles: [{ key: "showEnergy", label: "Energy gauge", description: "Remaining health" }],
    },
    {
        id: "system",
        title: "System & Visuals",
        icon: "⚙️",
        toggles: [
            { key: "showConnectionBadge", label: "Connection badge", description: "Link state with the game" },
            { key: "showStandby", label: "Standby indicator", description: "Shown in menus, between songs" },
            {
                key: "useCustomSaberColors",
                label: "Map saber colors",
                description: "Tint the overlay with the map's custom saber colors",
            },
        ],
        controls: ["uiScale"],
    },
];

export const PP_PROVIDER_LABELS: Record<PPProvider, string> = {
    both: "Both",
    beatleader: "BeatLeader",
    scoresaber: "ScoreSaber",
};
