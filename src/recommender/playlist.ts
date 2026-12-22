import type { MapMeta, MapRecommendation } from "./types";

export interface BplistDifficulty {
    characteristic: string;
    name: string;
}

export interface BplistSong {
    hash: string;
    songName: string;
    levelAuthorName?: string;
    difficulties: BplistDifficulty[];
}

export interface BplistFile {
    playlistTitle: string;
    playlistAuthor: string;
    playlistDescription: string;
    songs: BplistSong[];
}

/**
 * Builds a Beat Saber `.bplist` playlist, deduplicating by hash and merging difficulties.
 */
export function buildPlaylist(
    recs: readonly MapRecommendation[],
    metaByHash: ReadonlyMap<string, MapMeta>,
    title: string,
    description: string,
): BplistFile {
    const byHash = new Map<string, BplistSong>();

    for (const rec of recs) {
        const hash = rec.hash.toUpperCase();
        const meta = metaByHash.get(hash) ?? rec.existing?.meta;
        let song = byHash.get(hash);
        if (!song) {
            song = {
                hash,
                songName: meta?.songName || hash.slice(0, 8),
                ...(meta?.levelAuthorName ? { levelAuthorName: meta.levelAuthorName } : {}),
                difficulties: [],
            };
            byHash.set(hash, song);
        }
        const exists = song.difficulties.some(
            (d) => d.characteristic === rec.characteristic && d.name === rec.difficulty,
        );
        if (!exists) {
            song.difficulties.push({ characteristic: rec.characteristic, name: rec.difficulty });
        }
    }

    return {
        playlistTitle: title,
        playlistAuthor: "ScoreSaber PPv3 Recommender",
        playlistDescription: description,
        songs: [...byHash.values()],
    };
}

/** Triggers a browser download of a `.bplist` playlist file. */
export function downloadPlaylist(playlist: BplistFile, filename: string): void {
    const blob = new Blob([JSON.stringify(playlist, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename.endsWith(".bplist") ? filename : `${filename}.bplist`;
    link.click();
    URL.revokeObjectURL(url);
}
