import { useState } from "react";
import { useSize } from "../../lib/useSize";
import { pinColor, pinLabel, type Axis, type Outing, type Pin } from "../../lib/trends";

export interface Series { name: string; color: string; values: (number | null)[]; band?: [number, number] | null; bars?: boolean }

/** One outing-by-outing chart on the shared calendar axis; pins as dashed lines. */
export default function TrendChart({ title, unit, outs, axis, series, pins, selPin, onPin, fmt = (v) => v.toFixed(1), zero = false, legend = false }: {
  title: string; unit?: string; outs: Outing[]; axis: Axis; series: Series[]; pins: Pin[]; selPin: string | null; onPin: (id: string) => void;
  fmt?: (v: number) => string; zero?: boolean; legend?: boolean;
}) {
  const [box, size] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [pinHover, setPinHover] = useState<string | null>(null);
  const W = Math.max(280, size.w), H = 204, L = 44, R = 10, T = 24, B = 24;
  const n = outs.length;
  const all = series.flatMap((s) => [...s.values.filter((v): v is number => v != null && Number.isFinite(v)), ...(s.band ?? [])]);
  if (!n || !all.length) return <figure className="tc"><figcaption>{title}</figcaption><p className="hint">No data.</p></figure>;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (zero) lo = Math.min(0, lo);
  const pad = (hi - lo) * 0.08 || 1; lo -= zero && lo === 0 ? 0 : pad; hi += pad;
  const IN = 16;   // keep the first and last outing clear of the axis labels and the edge
  const X = (d: string) => L + IN + axis.pos(d) * (W - L - R - 2 * IN);   // same calendar on every chart
  const x = (i: number) => X(outs[i].date);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = Array.from({ length: 4 }, (_, k) => lo + ((k + 0.5) * (hi - lo)) / 4);
  const PW = W - L - R - 2 * IN, xt = axis.ticksFor(PW);
  const pinX = (p: Pin) => Math.max(L, Math.min(W - R, X(p.date) - 3));
  const bw = Math.max(3, Math.min(18, ((W - L - R) / Math.max(1, n)) * 0.6));
  return (
    <figure className="tc">
      <figcaption>{title}{unit && <span> {unit}</span>}{legend && series.map((s) => <span key={s.name} className="tc-leg"><i style={{ background: s.color }} />{s.name}</span>)}</figcaption>
      <div ref={box} className="tc-box">
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = e.clientX - r.left; let best = 0; for (let i = 1; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; setHover(best); }}>
          {ticks.map((t) => <g key={t}><line className="tc-grid" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text className="tc-tick" x={L - 6} y={y(t) + 4} textAnchor="end">{fmt(t)}</text></g>)}
          {xt.map((t) => <line key={`g${t.d}`} className="tc-vgrid" x1={L + IN + t.at * PW} x2={L + IN + t.at * PW} y1={T} y2={H - B} />)}
          {axis.breaks.map((b) => { const bx = L + IN + b * (W - L - R - 2 * IN); return <g key={`b${b}`} className="tc-break"><line x1={bx} x2={bx} y1={T} y2={H - B} /><text x={bx} y={T + 8} textAnchor="middle">≈</text></g>; })}
          {series.map((s) => s.band && <rect key={`band-${s.name}`} x={L} width={W - L - R} y={y(s.band[1])} height={Math.max(1, y(s.band[0]) - y(s.band[1]))} fill={s.color} opacity={0.09} />)}
          {series.map((s) => s.bars
            ? s.values.map((v, i) => v != null && <rect key={`${s.name}${i}`} x={x(i) - bw / 2} width={bw} y={y(v)} height={Math.max(0, y(lo) - y(v))} fill={s.color} opacity={hover === i ? 1 : 0.75} rx={2} />)
            : (() => {
                const segs: string[] = []; let cur = "";
                let last = -1;
                s.values.forEach((v, i) => {
                  if (v == null || !Number.isFinite(v)) { if (cur) segs.push(cur); cur = ""; return; }
                  if (cur && last >= 0 && axis.breaks.some((b) => b > axis.pos(outs[last].date) && b < axis.pos(outs[i].date))) { segs.push(cur); cur = ""; }
                  cur += `${cur ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; last = i;
                });
                if (cur) segs.push(cur);
                return <g key={s.name}>{segs.map((d, k) => <path key={k} d={d} fill="none" stroke={s.color} strokeWidth={2} />)}
                  {s.values.map((v, i) => v != null && Number.isFinite(v) && <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 4.5 : outs[i].pen ? 3.2 : 2.8} fill={outs[i].pen ? "#0f1d33" : s.color} stroke={s.color} strokeWidth={outs[i].pen ? 1.6 : 0} />)}</g>;
              })())}
          {pins.map((p) => {
            const px = pinX(p), on = selPin === p.id, lab = pinLabel(p.kind), fw = lab.length * 6.2 + 12;
            const fx = Math.min(W - R - fw, Math.max(L, px - fw / 2));
            return (
              <g key={p.id} className={`tc-pin${on ? " is-on" : ""}`} onClick={() => onPin(p.id)} onMouseEnter={() => setPinHover(p.id)} onMouseLeave={() => setPinHover(null)}>
                {on && <rect x={px} y={T} width={Math.max(0, W - R - px)} height={H - B - T} fill={pinColor(p.kind)} opacity={0.07} />}
                <line x1={px} x2={px} y1={18} y2={H - B} stroke={pinColor(p.kind)} strokeWidth={on ? 3 : 2} />
                <rect x={px - 7} y={T} width={14} height={H - B - T} fill="transparent" />
                <rect x={fx} y={2} width={fw} height={16} rx={4} fill={pinColor(p.kind)} />
                <text x={fx + fw / 2} y={13.5} textAnchor="middle" className="tc-pin-flag">{lab}</text>
              </g>
            );
          })}
          {xt.map((t) => <text key={`d${t.d}`} className="tc-tick" x={L + IN + t.at * PW} y={H - 6} textAnchor="middle">{t.label}</text>)}
          {hover != null && <line className="tc-hover" x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} />}
        </svg>
        {(() => {
          const p = pins.find((q) => q.id === (pinHover ?? selPin));
          if (!p) return null;
          const after = outs.map((o, i) => (o.date >= p.date ? i : -1)).filter((i) => i >= 0), before = outs.map((o, i) => (o.date < p.date ? i : -1)).filter((i) => i >= 0);
          const mean = (s: Series, idx: number[]) => { const v = idx.map((i) => s.values[i]).filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
          const left = Math.min(W - 230, Math.max(0, pinX(p) + 8));
          return (
            <div className="tc-pincard" style={{ left, borderColor: pinColor(p.kind) }}>
              <b>Since {pinLabel(p.kind).toLowerCase()} · {p.date}</b>
              {p.note && <em>{p.note}</em>}
              {!after.length ? <span className="dim">No outings since this pin yet.</span> : (
                <>
                  <span className="dim">{after.length} outing{after.length === 1 ? "" : "s"} since · vs {before.length} before (in this range)</span>
                  {series.map((sr) => {
                    const a = mean(sr, after), b0 = mean(sr, before);
                    if (a == null) return null;
                    const d = b0 == null ? null : a - b0;
                    return <span key={sr.name}><i style={{ background: sr.color }} />{sr.name}: <b>{fmt(a)}</b>{d != null && <small> {fmt(Math.abs(d)) === fmt(0) ? "no change" : `${d > 0 ? "+" : "−"}${fmt(Math.abs(d))} vs before`}</small>}</span>;
                  })}
                </>
              )}
            </div>
          );
        })()}
        {hover != null && !pinHover && (
          <div className="tc-tip" style={{ left: Math.min(W - 170, Math.max(0, x(hover) + 10)) }}>
            <b>{outs[hover].date} {outs[hover].pen ? "· bullpen" : `vs ${outs[hover].opp}`}</b>
            {series.map((s) => s.values[hover] != null && <span key={s.name}><i style={{ background: s.color }} />{s.name}: {fmt(s.values[hover]!)}</span>)}
          </div>
        )}
      </div>
    </figure>
  );
}
