import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PLAYER_ID_PATTERN } from "../options/schema";
import { readCachedOptions } from "../options/storage";
import { canCallOfficialApis } from "../pp/sources/apiUrl";
import { loadPPv3Index, type PPv3IndexFile } from "../pp/sources/ppv3Index";
import { fetchBeatSaverMetaBatch, fetchPlayerV3DetailedScores, fetchPlayerV3Profile } from "./api";
import { MapCard } from "./MapCard";
import { buildPlaylist, downloadPlaylist } from "./playlist";
import { buildSkillProfile, recommendPPv3Maps } from "./recommend";
import { SkillCurveCard } from "./SkillCurveCard";
import type {
    DetailedV3Score,
    MapMeta,
    PlayerV3Profile,
    RecommendationMode,
    RecommendationSort,
} from "./types";

const STORAGE_KEY = "bs_ppv3_recommender_player_id";
const PAGE_STEP = 30;
const EXPORT_COUNTS = [20, 30, 50] as const;

const MODE_OPTIONS: readonly { value: RecommendationMode; label: string }[] = [
    { value: "all", label: "Toutes" },
    { value: "unplayed", label: "Non jouées" },
    { value: "improve", label: "À améliorer" },
    { value: "chokes", label: "Chokes" },
];

const SORT_OPTIONS: readonly { value: RecommendationSort; label: string }[] = [
    { value: "recommended", label: "Recommandées (Confiance × Gain)" },
    { value: "confidence", label: "Confiance la plus haute" },
    { value: "expectedGain", label: "Gain PP estimé" },
    { value: "potentialGain", label: "Gain PP potentiel" },
    { value: "expectedPP", label: "PP estimé" },
    { value: "stars", label: "Étoiles" },
];

function getInitialPlayerId(): string {
    const fromUrl = new URLSearchParams(window.location.search).get("player")?.trim() ?? "";
    if (PLAYER_ID_PATTERN.test(fromUrl)) return fromUrl;
    try {
        const stored = localStorage.getItem(STORAGE_KEY)?.trim() ?? "";
        if (PLAYER_ID_PATTERN.test(stored)) return stored;
    } catch {
        // Storage unavailable
    }
    return readCachedOptions().playerId;
}

function saveLastPlayerId(id: string): void {
    try {
        localStorage.setItem(STORAGE_KEY, id);
    } catch {
        // Storage unavailable
    }
}

interface LoadedData {
    profile: PlayerV3Profile | null;
    scores: DetailedV3Score[];
    index: PPv3IndexFile;
}

export function RecommenderApp() {
    const [playerIdInput, setPlayerIdInput] = useState(getInitialPlayerId);
    const [loading, setLoading] = useState(false);
    const [loadingText, setLoadingText] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [data, setData] = useState<LoadedData | null>(null);

    const [mode, setMode] = useState<RecommendationMode>("all");
    const [minStars, setMinStars] = useState(3);
    const [maxStars, setMaxStars] = useState(10);
    const [accOffsetPct, setAccOffsetPct] = useState(0);
    const [minConfidencePct, setMinConfidencePct] = useState(0);
    const [sortBy, setSortBy] = useState<RecommendationSort>("recommended");
    const [search, setSearch] = useState("");
    const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
    const [exportCount, setExportCount] = useState<(typeof EXPORT_COUNTS)[number]>(30);
    const [exporting, setExporting] = useState(false);

    const [metaByHash, setMetaByHash] = useState<Map<string, MapMeta>>(() => new Map());
    const abortRef = useRef<AbortController | null>(null);
    const apiReachable = canCallOfficialApis();

    const skillProfile = useMemo(() => (data ? buildSkillProfile(data.scores) : null), [data]);

    const analyze = useCallback(async (rawId: string) => {
        const id = rawId.trim();
        if (!PLAYER_ID_PATTERN.test(id)) {
            setError("Entre un Player ID numérique valide (Steam64 ou Quest ID).");
            return;
        }
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        setLoading(true);
        setError(null);
        setLoadingText("Chargement du profil ScoreSaber PPv3 et de l'index...");
        saveLastPlayerId(id);

        try {
            const [profileRes, indexRes] = await Promise.all([
                fetchPlayerV3Profile(id, controller.signal),
                loadPPv3Index(),
            ]);
            if (controller.signal.aborted) return;

            setLoadingText("Chargement des scores PPv3...");
            const scores = await fetchPlayerV3DetailedScores(
                id,
                (loaded, page) => setLoadingText(`Chargement des scores PPv3 (page ${page} · ${loaded} maps)...`),
                controller.signal,
            );
            if (controller.signal.aborted) return;

            const nextSkill = buildSkillProfile(scores);
            const initialMeta = new Map<string, MapMeta>();
            for (const s of scores) initialMeta.set(s.hash, s.meta);

            setData({ profile: profileRes, scores, index: indexRes });
            setMetaByHash(initialMeta);
            setMinStars(nextSkill.defaultMinStars);
            setMaxStars(nextSkill.defaultMaxStars);
            setVisibleCount(PAGE_STEP);
            setAccOffsetPct(0);
        } catch (err) {
            if (err instanceof Error && err.name === "AbortError") return;
            setError(err instanceof Error ? err.message : "Erreur lors de l'analyse.");
        } finally {
            if (abortRef.current === controller) {
                abortRef.current = null;
                setLoading(false);
                setLoadingText("");
            }
        }
    }, []);

    useEffect(() => {
        return () => abortRef.current?.abort();
    }, []);

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        void analyze(playerIdInput);
    };

    const allRecs = useMemo(() => {
        if (!data || !skillProfile) return [];
        return recommendPPv3Maps(data.index, data.scores, skillProfile, {
            mode: "all",
            minStars,
            maxStars,
            accOffset: accOffsetPct / 100,
            minConfidence: minConfidencePct / 100,
            sortBy,
        });
    }, [data, skillProfile, minStars, maxStars, accOffsetPct, minConfidencePct, sortBy]);

    const modeCounts = useMemo(() => {
        let unplayed = 0;
        let improve = 0;
        let chokes = 0;
        for (const r of allRecs) {
            if (!r.existing) unplayed++;
            else improve++;
            if (r.isChoke) chokes++;
        }
        return { all: allRecs.length, unplayed, improve, chokes };
    }, [allRecs]);

    const filteredRecs = useMemo(() => {
        const query = search.trim().toLowerCase();
        return allRecs.filter((r) => {
            if (mode === "unplayed" && r.existing !== null) return false;
            if (mode === "improve" && r.existing === null) return false;
            if (mode === "chokes" && !r.isChoke) return false;
            if (!query) return true;
            const meta = metaByHash.get(r.hash) ?? r.existing?.meta;
            return (
                r.hash.toLowerCase().includes(query) ||
                (meta?.songName.toLowerCase().includes(query) ?? false) ||
                (meta?.songAuthorName.toLowerCase().includes(query) ?? false) ||
                (meta?.levelAuthorName.toLowerCase().includes(query) ?? false)
            );
        });
    }, [allRecs, mode, search, metaByHash]);

    const visibleRecs = useMemo(() => filteredRecs.slice(0, visibleCount), [filteredRecs, visibleCount]);

    // Enrich visible unplayed maps with BeatSaver metadata (CORS open)
    useEffect(() => {
        const hashes = visibleRecs
            .filter((r) => !metaByHash.has(r.hash))
            .map((r) => r.hash);
        if (hashes.length === 0) return;

        const controller = new AbortController();
        void fetchBeatSaverMetaBatch(hashes, controller.signal)
            .then((fetched) => {
                if (controller.signal.aborted || fetched.size === 0) return;
                setMetaByHash((prev) => {
                    const next = new Map(prev);
                    for (const [k, v] of fetched) next.set(k, v);
                    return next;
                });
            })
            .catch(() => {
                // Metadata enrichment is best-effort
            });

        return () => controller.abort();
    }, [visibleRecs, metaByHash]);

    const handleExport = useCallback(async () => {
        const target = filteredRecs.slice(0, exportCount);
        if (target.length === 0) return;
        setExporting(true);
        try {
            const missing = target.filter((r) => !metaByHash.has(r.hash)).map((r) => r.hash);
            let combined = metaByHash;
            if (missing.length > 0) {
                const fetched = await fetchBeatSaverMetaBatch(missing);
                combined = new Map(metaByHash);
                for (const [k, v] of fetched) combined.set(k, v);
                setMetaByHash(combined);
            }
            const label = MODE_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
            const name = data?.profile?.name ?? playerIdInput;
            const playlist = buildPlaylist(
                target,
                combined,
                `PPv3 Picks — ${name}`,
                `${label} · ★${minStars}-${maxStars} · Top ${target.length} (ScoreSaber PPv3)`,
            );
            downloadPlaylist(playlist, `ppv3-${name.replace(/[^a-z0-9_-]/gi, "_")}-${mode}-top${target.length}.bplist`);
        } finally {
            setExporting(false);
        }
    }, [filteredRecs, exportCount, metaByHash, mode, data, playerIdInput, minStars, maxStars]);

    return (
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
            <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                    <div className="flex items-center gap-2.5">
                        <h1 className="text-2xl font-black tracking-tight text-white">ScoreSaber PPv3 Recommender</h1>
                        <span className="rounded border border-yellow-400/45 bg-yellow-500/20 px-2 py-0.5 text-[11px] font-black text-yellow-200">
                            Realm 2
                        </span>
                    </div>
                    <p className="mt-1 text-sm text-zinc-400">
                        Classe en priorité les maps où ta confiance de réussir un gain PP réel est la plus élevée.
                    </p>
                </div>
                <a
                    href="./"
                    className="self-start rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-cyan-400/50 hover:text-cyan-200 sm:self-auto"
                >
                    ← Retour à l&apos;overlay
                </a>
            </header>

            {!apiReachable && (
                <div className="mb-5 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                    Les APIs ScoreSaber bloquent les requêtes depuis <code>file:///</code> sans relay Cloudflare. Lance l&apos;outil
                    via <code>npm run dev</code> (sur <code>http://localhost:5173/recommender.html</code>) ou configure{" "}
                    <code>SCORE_RELAY_URL</code> dans <code>src/config.ts</code>.
                </div>
            )}

            <form
                onSubmit={handleSubmit}
                className="mb-6 flex flex-col gap-3 rounded-xl border border-white/10 bg-zinc-900/75 p-4 sm:flex-row sm:items-center"
            >
                <div className="flex-1">
                    <label htmlFor="player-id-input" className="mb-1 block text-xs font-semibold text-zinc-300">
                        ScoreSaber Player ID (Steam / Quest)
                    </label>
                    <input
                        id="player-id-input"
                        type="text"
                        inputMode="numeric"
                        placeholder="76561198…"
                        value={playerIdInput}
                        onChange={(e) => setPlayerIdInput(e.target.value.trim())}
                        className="w-full rounded-lg border border-white/15 bg-black/50 px-3 py-2 text-sm text-white outline-none transition-colors focus:border-yellow-400"
                    />
                </div>
                <button
                    type="submit"
                    disabled={loading}
                    className="cursor-pointer rounded-lg bg-yellow-400 px-5 py-2 text-sm font-black text-zinc-950 shadow-lg transition-colors hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-50 sm:mt-5"
                >
                    {loading ? "Analyse…" : "Analyser"}
                </button>
            </form>

            {loading && (
                <div className="mb-6 flex items-center gap-3 rounded-xl border border-white/10 bg-zinc-900/60 p-4 text-sm text-zinc-300">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-yellow-400" />
                    <span>{loadingText}</span>
                </div>
            )}

            {error && (
                <div role="alert" className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
                    {error}
                </div>
            )}

            {data && skillProfile && (
                <div className="space-y-5">
                    <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-zinc-900/75 p-4">
                        <div className="flex items-center gap-3.5">
                            {data.profile?.avatar && (
                                <img
                                    src={data.profile.avatar}
                                    alt=""
                                    className="h-14 w-14 rounded-full border border-white/15 object-cover"
                                />
                            )}
                            <div>
                                <div className="flex items-center gap-2">
                                    <h2 className="text-lg font-black text-white">{data.profile?.name ?? playerIdInput}</h2>
                                    {data.profile?.country && (
                                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300">
                                            {data.profile.country}
                                        </span>
                                    )}
                                </div>
                                <div className="text-xs text-zinc-400 tabular-nums">
                                    {data.profile?.rank ? `#${data.profile.rank.toLocaleString("en-US")}` : "—"}
                                    {data.profile?.countryRank ? ` (${data.profile.country} #${data.profile.countryRank})` : ""}
                                    {" · "}
                                    {data.scores.length} scores PPv3 analysés
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-5 tabular-nums">
                            <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">PPv3 total</div>
                                <div className="text-lg font-black text-yellow-300">
                                    {data.profile?.totalPP ? `${data.profile.totalPP.toFixed(2)}pp` : "—"}
                                </div>
                            </div>
                            <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Acc moyenne</div>
                                <div className="text-lg font-black text-cyan-300">
                                    {data.profile?.averageAccuracy
                                        ? `${data.profile.averageAccuracy.toFixed(2)}%`
                                        : `${(skillProfile.averageAcc * 100).toFixed(2)}%`}
                                </div>
                            </div>
                            <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Confort</div>
                                <div className="text-lg font-black text-white">★{skillProfile.comfortStars.toFixed(2)}</div>
                            </div>
                            <div>
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Index PPv3</div>
                                <div className="text-sm font-semibold text-zinc-300">
                                    {Object.keys(data.index.maps).length} maps
                                </div>
                            </div>
                        </div>
                    </section>

                    <SkillCurveCard profile={skillProfile} scores={data.scores} />

                    <section className="space-y-3 rounded-xl border border-white/10 bg-zinc-900/75 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                                {MODE_OPTIONS.map((option) => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        onClick={() => {
                                            setMode(option.value);
                                            setVisibleCount(PAGE_STEP);
                                        }}
                                        className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                            mode === option.value
                                                ? "border-yellow-400 bg-yellow-400/20 text-yellow-200"
                                                : "border-white/10 bg-white/5 text-zinc-300 hover:text-white"
                                        }`}
                                    >
                                        {option.label}{" "}
                                        <span className="ml-1 text-[10px] opacity-75 tabular-nums">
                                            ({modeCounts[option.value]})
                                        </span>
                                    </button>
                                ))}
                            </div>

                            <div className="flex items-center gap-2">
                                <select
                                    aria-label="Nombre de maps à exporter"
                                    value={exportCount}
                                    onChange={(e) => setExportCount(Number(e.target.value) as (typeof EXPORT_COUNTS)[number])}
                                    className="rounded-lg border border-white/15 bg-black/50 px-2 py-1.5 text-xs text-white outline-none"
                                >
                                    {EXPORT_COUNTS.map((count) => (
                                        <option key={count} value={count}>
                                            Top {count}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    disabled={exporting || filteredRecs.length === 0}
                                    onClick={() => void handleExport()}
                                    className="cursor-pointer rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-bold text-cyan-200 transition-colors hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {exporting ? "Export…" : "Exporter .bplist"}
                                </button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                            <div className="flex items-center gap-2">
                                <label className="text-xs text-zinc-400" htmlFor="min-stars">
                                    ★ Min
                                </label>
                                <input
                                    id="min-stars"
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="16"
                                    value={minStars}
                                    onChange={(e) => setMinStars(Number(e.target.value))}
                                    className="w-16 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs text-white tabular-nums outline-none focus:border-yellow-400"
                                />
                                <label className="text-xs text-zinc-400" htmlFor="max-stars">
                                    Max
                                </label>
                                <input
                                    id="max-stars"
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="16"
                                    value={maxStars}
                                    onChange={(e) => setMaxStars(Number(e.target.value))}
                                    className="w-16 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs text-white tabular-nums outline-none focus:border-yellow-400"
                                />
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMinStars(skillProfile.defaultMinStars);
                                        setMaxStars(skillProfile.defaultMaxStars);
                                    }}
                                    className="cursor-pointer text-[11px] text-zinc-400 hover:text-white"
                                    title="Réinitialiser la zone d'étoiles"
                                >
                                    ↺
                                </button>
                            </div>

                            <div className="flex items-center gap-2">
                                <label htmlFor="min-confidence" className="shrink-0 text-xs text-zinc-400">
                                    Conf. min:{" "}
                                    <span className="font-semibold text-emerald-300 tabular-nums">{minConfidencePct}%</span>
                                </label>
                                <input
                                    id="min-confidence"
                                    type="range"
                                    min="0"
                                    max="90"
                                    step="5"
                                    value={minConfidencePct}
                                    onChange={(e) => setMinConfidencePct(Number(e.target.value))}
                                    className="w-full accent-emerald-400"
                                />
                                <button
                                    type="button"
                                    onClick={() => setMinConfidencePct((v) => (v === 75 ? 0 : 75))}
                                    className={`shrink-0 cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-bold transition-colors ${
                                        minConfidencePct >= 75
                                            ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                                            : "border-white/15 bg-white/5 text-zinc-400 hover:text-white"
                                    }`}
                                >
                                    ≥75%
                                </button>
                            </div>

                            <div className="flex items-center gap-2">
                                <label htmlFor="acc-offset" className="shrink-0 text-xs text-zinc-400">
                                    Ajust. acc:{" "}
                                    <span className="font-semibold text-white tabular-nums">
                                        {accOffsetPct > 0 ? `+${accOffsetPct.toFixed(1)}%` : `${accOffsetPct.toFixed(1)}%`}
                                    </span>
                                </label>
                                <input
                                    id="acc-offset"
                                    type="range"
                                    min="-2"
                                    max="2"
                                    step="0.5"
                                    value={accOffsetPct}
                                    onChange={(e) => setAccOffsetPct(Number(e.target.value))}
                                    className="w-full accent-yellow-400"
                                />
                            </div>

                            <select
                                aria-label="Trier par"
                                value={sortBy}
                                onChange={(e) => setSortBy(e.target.value as RecommendationSort)}
                                className="rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-xs text-white outline-none focus:border-yellow-400"
                            >
                                {SORT_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                        Tri : {option.label}
                                    </option>
                                ))}
                            </select>

                            <input
                                type="search"
                                placeholder="Filtrer par titre, artiste, mapper…"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                className="rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-xs text-white outline-none focus:border-yellow-400"
                            />
                        </div>
                    </section>

                    <section className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                            <span>
                                {filteredRecs.length} map{filteredRecs.length > 1 ? "s" : ""} recommandée
                                {filteredRecs.length > 1 ? "s" : ""}
                            </span>
                            <span>
                                Priorité pondérée par la confiance (régularité P25–P80 + cible min) et la décroissance 0.965^n
                            </span>
                        </div>

                        {visibleRecs.length === 0 ? (
                            <div className="rounded-xl border border-white/10 bg-zinc-900/50 p-8 text-center text-sm text-zinc-400">
                                Aucune map ne correspond aux filtres actuels. Essaie d&apos;abaisser la confiance minimale ou
                                d&apos;élargir la plage d&apos;étoiles.
                            </div>
                        ) : (
                            visibleRecs.map((rec, index) => (
                                <MapCard key={rec.key} rec={rec} meta={metaByHash.get(rec.hash)} rank={index + 1} />
                            ))
                        )}

                        {visibleCount < filteredRecs.length && (
                            <div className="flex justify-center pt-2">
                                <button
                                    type="button"
                                    onClick={() => setVisibleCount((count) => count + PAGE_STEP)}
                                    className="cursor-pointer rounded-lg border border-white/15 bg-white/5 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-yellow-400/50 hover:text-yellow-200"
                                >
                                    Afficher plus ({filteredRecs.length - visibleCount} restantes)
                                </button>
                            </div>
                        )}
                    </section>
                </div>
            )}
        </main>
    );
}
