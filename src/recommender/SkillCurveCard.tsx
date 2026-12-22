import { memo, useMemo } from "react";
import type { DetailedV3Score, SkillProfile } from "./types";

interface Props {
    profile: SkillProfile;
    scores: readonly DetailedV3Score[];
}

const WIDTH = 680;
const HEIGHT = 180;
const PAD = { top: 18, right: 20, bottom: 28, left: 42 };
const INNER_W = WIDTH - PAD.left - PAD.right;
const INNER_H = HEIGHT - PAD.top - PAD.bottom;

/**
 * Pure SVG chart of the player's inferred PPv3 `Stars -> Accuracy` curve,
 * showing median expected accuracy, 80th-percentile potential accuracy, and actual plays.
 */
export const SkillCurveCard = memo(function SkillCurveCard({ profile, scores }: Props) {
    const chart = useMemo(() => {
        const samples = profile.samples;
        if (samples.length < 2) return null;

        const minX = samples[0].stars;
        const maxX = samples[samples.length - 1].stars;
        const spanX = Math.max(1, maxX - minX);

        const accValues = samples.flatMap((s) => [s.safeAcc, s.expectedAcc, s.potentialAcc]);
        const visibleScores = scores.filter((s) => s.stars >= minX && s.stars <= maxX && s.accuracy >= 0.5);
        for (const s of visibleScores) accValues.push(s.accuracy);

        const minY = Math.max(0.5, Math.floor((Math.min(...accValues) - 0.01) * 20) / 20);
        const maxY = Math.min(1.0, Math.ceil((Math.max(...accValues) + 0.01) * 20) / 20);
        const spanY = Math.max(0.05, maxY - minY);

        const toX = (stars: number) => PAD.left + ((stars - minX) / spanX) * INNER_W;
        const toY = (acc: number) => PAD.top + INNER_H - ((acc - minY) / spanY) * INNER_H;

        const safeLine = samples
            .map((s, i) => `${i === 0 ? "M" : "L"}${toX(s.stars).toFixed(1)},${toY(s.safeAcc).toFixed(1)}`)
            .join(" ");
        const expectedLine = samples
            .map((s, i) => `${i === 0 ? "M" : "L"}${toX(s.stars).toFixed(1)},${toY(s.expectedAcc).toFixed(1)}`)
            .join(" ");
        const potentialLine = samples
            .map((s, i) => `${i === 0 ? "M" : "L"}${toX(s.stars).toFixed(1)},${toY(s.potentialAcc).toFixed(1)}`)
            .join(" ");

        const bandArea = [
            ...samples.map((s, i) => `${i === 0 ? "M" : "L"}${toX(s.stars).toFixed(1)},${toY(s.potentialAcc).toFixed(1)}`),
            ...[...samples].reverse().map((s) => `L${toX(s.stars).toFixed(1)},${toY(s.safeAcc).toFixed(1)}`),
            "Z",
        ].join(" ");

        const yTicks: number[] = [];
        for (let y = minY; y <= maxY + 1e-6; y += spanY > 0.25 ? 0.1 : 0.05) {
            yTicks.push(Math.round(y * 100) / 100);
        }

        const xTicks: number[] = [];
        const stepX = spanX > 7 ? 2 : 1;
        for (let x = Math.ceil(minX); x <= Math.floor(maxX); x += stepX) {
            xTicks.push(x);
        }

        const dots = visibleScores.slice(0, 200).map((s) => ({
            key: s.key,
            cx: toX(s.stars),
            cy: toY(s.accuracy),
            fc: s.fullCombo,
        }));

        return { safeLine, expectedLine, potentialLine, bandArea, yTicks, xTicks, dots, toX, toY };
    }, [profile, scores]);

    if (!chart) return null;

    return (
        <section className="rounded-xl border border-white/10 bg-zinc-900/70 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h2 className="text-sm font-semibold text-white">Courbe de niveau estimée (Étoiles → Accuracy)</h2>
                    <p className="text-xs text-zinc-400">
                        Zone de confort autour de <span className="font-semibold text-yellow-300">★{profile.comfortStars.toFixed(2)}</span>
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-300">
                    <span className="flex items-center gap-1.5">
                        <span className="h-0.5 w-4 rounded bg-emerald-400" />
                        Plancher sûr (P25)
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span className="h-0.5 w-4 rounded bg-cyan-400" />
                        Estimée (médiane)
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span className="h-0.5 w-4 rounded bg-yellow-400" />
                        Potentiel (P80)
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-white/40" />
                        Tes scores
                    </span>
                </div>
            </div>

            <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full overflow-visible">
                {chart.yTicks.map((tick) => {
                    const y = chart.toY(tick);
                    return (
                        <g key={tick}>
                            <line
                                x1={PAD.left}
                                x2={WIDTH - PAD.right}
                                y1={y}
                                y2={y}
                                stroke="rgba(255,255,255,0.08)"
                                strokeDasharray="3 3"
                            />
                            <text x={PAD.left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#a1a1aa">
                                {Math.round(tick * 100)}%
                            </text>
                        </g>
                    );
                })}

                {chart.xTicks.map((tick) => (
                    <text
                        key={tick}
                        x={chart.toX(tick)}
                        y={HEIGHT - 8}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#a1a1aa"
                    >
                        ★{tick}
                    </text>
                ))}

                <path d={chart.bandArea} fill="rgba(52,211,153,0.09)" />

                {chart.dots.map((dot) => (
                    <circle
                        key={dot.key}
                        cx={dot.cx}
                        cy={dot.cy}
                        r={dot.fc ? 2.4 : 2.0}
                        fill={dot.fc ? "rgba(52,211,153,0.45)" : "rgba(255,255,255,0.28)"}
                    />
                ))}

                <path d={chart.safeLine} fill="none" stroke="#34d399" strokeWidth="1.6" strokeDasharray="4 3" strokeLinejoin="round" />
                <path d={chart.expectedLine} fill="none" stroke="#22d3ee" strokeWidth="2.2" strokeLinejoin="round" />
                <path d={chart.potentialLine} fill="none" stroke="#facc15" strokeWidth="2" strokeDasharray="5 3" strokeLinejoin="round" />
            </svg>
        </section>
    );
});
