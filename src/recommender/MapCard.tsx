import { memo } from "react";
import { formatTime, getDifficultyStyle } from "../utils/format";
import type { MapMeta, MapRecommendation, RecommendationReason } from "./types";

interface Props {
    rec: MapRecommendation;
    meta: MapMeta | undefined;
    rank?: number;
}

const REASON_LABELS: Record<RecommendationReason, { label: string; className: string }> = {
    choke: { label: "Choke récupérable", className: "border-amber-400/40 bg-amber-500/15 text-amber-200" },
    comfort: { label: "Zone confort", className: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200" },
    balanced: { label: "Bon équilibre", className: "border-cyan-400/35 bg-cyan-500/10 text-cyan-200" },
    stretch: { label: "Objectif ambitieux", className: "border-orange-400/35 bg-orange-500/10 text-orange-200" },
};

function confidenceStyle(confidence: number): string {
    if (confidence >= 0.75) return "border-emerald-400/45 bg-emerald-500/15 text-emerald-300";
    if (confidence >= 0.45) return "border-yellow-400/45 bg-yellow-500/15 text-yellow-200";
    return "border-orange-400/45 bg-orange-500/15 text-orange-300";
}

export const MapCard = memo(function MapCard({ rec, meta, rank }: Props) {
    const resolvedMeta = meta ?? rec.existing?.meta;
    const diff = getDifficultyStyle(rec.difficulty);
    const title = resolvedMeta?.songName ?? rec.hash.slice(0, 10);
    const subtitle = [resolvedMeta?.songAuthorName, resolvedMeta?.levelAuthorName].filter(Boolean).join(" · ");
    const bsid = resolvedMeta?.bsid ?? null;
    const mistakes = rec.existing ? rec.existing.missedNotes + rec.existing.badCuts : 0;
    const confidencePct = Math.round(rec.confidence * 100);
    const reason = REASON_LABELS[rec.reason];
    const targetText = rec.requiredAcc > 1 ? "100%+" : `${(rec.requiredAcc * 100).toFixed(2)}%`;

    return (
        <article className="flex flex-col gap-3 rounded-xl border border-white/10 bg-zinc-900/75 p-3.5 transition-colors hover:border-white/20 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 items-center gap-3">
                {rank !== undefined && (
                    <span
                        className={`w-7 shrink-0 text-center text-xs font-black tabular-nums ${
                            rank <= 3 ? "text-yellow-300" : "text-zinc-500"
                        }`}
                    >
                        #{rank}
                    </span>
                )}

                <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-zinc-800">
                    {resolvedMeta?.coverUrl ? (
                        <img
                            src={resolvedMeta.coverUrl}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                        />
                    ) : (
                        <div className="h-full w-full bg-linear-to-br from-yellow-500/20 to-cyan-500/20" />
                    )}
                </div>

                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-sm font-bold text-white">
                            {title}
                            {resolvedMeta?.songSubName && (
                                <span className="ml-1.5 text-xs font-normal text-zinc-400">
                                    {resolvedMeta.songSubName}
                                </span>
                            )}
                        </h3>
                        <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${confidenceStyle(rec.confidence)}`}
                        >
                            Confiance {confidencePct}%
                        </span>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${reason.className}`}>
                            {reason.label}
                        </span>
                        {rec.existing ? (
                            rec.isChoke ? (
                                <span className="rounded border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                    {mistakes} miss
                                </span>
                            ) : (
                                <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-300 tabular-nums">
                                    {(rec.existing.accuracy * 100).toFixed(2)}% · {rec.existing.pp.toFixed(1)}pp
                                </span>
                            )
                        ) : (
                            <span className="rounded border border-cyan-400/40 bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                                NEW
                            </span>
                        )}
                    </div>

                    <p className="truncate text-xs text-zinc-400">{subtitle || rec.hash}</p>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${diff.ring} ${diff.color} ${diff.bg}`}>
                            {diff.label}
                        </span>
                        <span className="font-bold text-yellow-300 tabular-nums">★{rec.stars.toFixed(2)}</span>
                        <span className="text-zinc-300 tabular-nums">Cible ≥ {targetText}</span>
                        {rec.safeGain > 0 && (
                            <span className="text-emerald-400/90 tabular-nums">Sûr: +{rec.safeGain.toFixed(2)}pp</span>
                        )}
                        {resolvedMeta?.bpm ? (
                            <span className="text-zinc-400 tabular-nums">{Math.round(resolvedMeta.bpm)} BPM</span>
                        ) : null}
                        {resolvedMeta?.duration ? (
                            <span className="text-zinc-400 tabular-nums">{formatTime(resolvedMeta.duration * 1000)}</span>
                        ) : null}
                    </div>
                </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 sm:justify-end">
                <div className="flex items-center gap-4 tabular-nums">
                    <div className="text-right">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                            Estimé ({(rec.expectedAcc * 100).toFixed(2)}%)
                        </div>
                        <div className="text-sm font-bold text-white">{rec.expectedPP.toFixed(1)}pp</div>
                        <div className={`text-xs font-bold ${rec.expectedGain > 0 ? "text-emerald-400" : "text-zinc-500"}`}>
                            +{rec.expectedGain.toFixed(2)}pp
                        </div>
                    </div>

                    <div className="h-9 w-px bg-white/10" />

                    <div className="text-right">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-yellow-300/80">
                            Potentiel ({(rec.potentialAcc * 100).toFixed(2)}%)
                        </div>
                        <div className="text-sm font-bold text-yellow-200">{rec.potentialPP.toFixed(1)}pp</div>
                        <div className={`text-xs font-bold ${rec.potentialGain > 0 ? "text-yellow-300" : "text-zinc-500"}`}>
                            +{rec.potentialGain.toFixed(2)}pp
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-1.5 text-xs">
                    <a
                        href={`https://scoresaber.com/leaderboard/${rec.leaderboardId}?realm=2`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 font-medium text-zinc-200 transition-colors hover:border-yellow-400/50 hover:text-yellow-200"
                    >
                        SS
                    </a>
                    {bsid && (
                        <>
                            <a
                                href={`https://beatsaver.com/maps/${bsid}`}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 font-medium text-zinc-200 transition-colors hover:border-cyan-400/50 hover:text-cyan-200"
                            >
                                BS
                            </a>
                            <a
                                href={`beatsaver://${bsid}`}
                                className="rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1.5 font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25"
                                title="OneClick install"
                            >
                                1-Click
                            </a>
                        </>
                    )}
                </div>
            </div>
        </article>
    );
});
