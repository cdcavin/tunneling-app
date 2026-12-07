import { useEffect, useState } from "react";
import type { Pitcher, PitcherSummary, PitchRow } from "../../lib/types";
import type { Pin } from "../../lib/trends";
import { WVU_CODES } from "../../lib/pairs";
import { loadWvu } from "../../lib/wvuStaff";
import { Z975, driftOuting, freshScores, inOrder, median, pickNull, type StateMap } from "../../lib/fatigue";

/**
 * Cross-checks for the Fatigue tab, run on every WVU pitcher:
 *   Outs      our outs per outing vs official innings pitched x 3 (pipeline/box_check.py)
 *   Pace      our seconds between pitches (Trackman release times) vs AWRE's own timestamps for the same pitches
 *   Drift     false alarms: how often the monitors fire in the first two stretches of an outing, where nothing
 *             should be happening yet (the line is set so about 2.5% of normal stretches cross it)
 *   Pins      whether the monitors fired around grip / mechanics changes the staff pinned
 */
interface OutsCheck { compared: number; match: number; mismatches: { date: string; name: string; ours: number; box: number }[] }
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}%` : "—");
const games = (p: Pitcher) => {
  const g = new Map<string, PitchRow[]>();
  for (const r of p.pitches) { if (r.pen) continue; const k = `${r.date}|${r.opponent}`; const a = g.get(k); if (a) a.push(r); else g.set(k, [r]); }
  return [...g.values()].filter((rs) => rs.length >= 20).sort((a, b) => a[0].date.localeCompare(b[0].date));
};

export default function FatigueChecks({ staff, st }: { staff: PitcherSummary[]; st: StateMap | null }) {
  const [outs, setOuts] = useState<OutsCheck | null | undefined>(undefined);
  const [res, setRes] = useState<null | { pace: { n: number; med: number; within: number; w05: number } | null; drift: Record<"shape" | "delivery", { early: number; earlyN: number; all: number; allN: number }>; pins: { n: number; hit: number; rows: { who: string; date: string; kind: string; hit: boolean }[] } }>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/data/checks/outs.json").then((r) => (r.ok ? r.json() : null)).then(setOuts).catch(() => setOuts(null)); }, []);
  const [carry, setCarry] = useState<{ n: number; parks: number; test_textbook: { mae: number; bias: number }; test_fitted: { mae: number; bias: number; within20: number }; data_per_1pct_air: number; data_per_mph_tail: number } | null>(null);
  useEffect(() => { fetch("/data/checks/carry.json").then((r) => (r.ok ? r.json() : null)).then(setCarry).catch(() => {}); }, []);

  const run = async () => {
    setBusy(true);
    const all = await loadWvu(staff.filter((p) => p.team && WVU_CODES.has(p.team)));
    const drift = { shape: { early: 0, earlyN: 0, all: 0, allN: 0 }, delivery: { early: 0, earlyN: 0, all: 0, allN: 0 } };
    const diffs: number[] = [];
    const pinRows: { who: string; date: string; kind: string; hit: boolean }[] = [];
    const staffN = { shape: new Map<string, number[]>(), delivery: new Map<string, number[]>() };
    for (const p of all) { const gs0 = games(p); staffN.shape.set(p.id, freshScores(gs0, "shape", "usual").flat()); staffN.delivery.set(p.id, freshScores(gs0, "delivery", "usual").flat()); }
    const rest = (k: "shape" | "delivery", id: string) => [...staffN[k].entries()].filter(([x]) => x !== id).flatMap(([, v]) => v);
    for (const p of all) {
      const gs = games(p);
      // Leave-one-out: each outing is judged against the fresh stretches of his other outings only.
      const nS = freshScores(gs, "shape", "usual"), nD = freshScores(gs, "delivery", "usual");
      const reads = gs.map((rs, j) => ({ rs, shape: driftOuting(rs, gs, "shape", "usual", pickNull(nS.filter((_, i) => i !== j).flat(), rest("shape", p.id))), delivery: driftOuting(rs, gs, "delivery", "usual", pickNull(nD.filter((_, i) => i !== j).flat(), rest("delivery", p.id))) }));
      for (const r of reads) for (const k of ["shape", "delivery"] as const) r[k].bins.forEach((b, i) => {
        drift[k].allN++; if (b.z > Z975) drift[k].all++;
        if (i < 2) { drift[k].earlyN++; if (b.z > Z975) drift[k].early++; }
      });
      if (st) for (const rs of gs) {
        const seq = inOrder(rs);
        for (let i = 1; i < seq.length; i++) {
          const a = seq[i - 1], b = seq[i], sa = st[String(a.id)], sb = st[String(b.id)];
          if (!a.utc || !b.utc || a.pa !== b.pa || a.inning !== b.inning || !sa || !sb) continue;
          const ta = Number(sa[5]), tb = Number(sb[5]);
          if (!Number.isFinite(ta) || !Number.isFinite(tb)) continue;
          const ours = (Date.parse(b.utc) - Date.parse(a.utc)) / 1000;
          if (!(ours > 0 && ours <= 60)) continue;
          diffs.push(Math.abs(ours - (tb - ta)));
        }
      }
      const pins: Pin[] = await fetch(`/api/pins?pitcher=${encodeURIComponent(p.id)}`).then((r) => (r.ok ? r.json() : { pins: [] })).then((j) => j.pins ?? []).catch(() => []);
      for (const pin of pins.filter((x) => x.kind === "grip" || x.kind === "mechanics")) {
        const i = reads.findIndex((r) => r.rs[0].date >= pin.date);
        if (i < 0) continue;
        const near = reads.slice(i, i + 2);
        pinRows.push({ who: p.name, date: pin.date, kind: pin.kind, hit: near.some((r) => r.shape.maxZ > Z975 || r.delivery.maxZ > Z975) });
      }
    }
    setRes({
      pace: diffs.length ? { n: diffs.length, med: median(diffs), within: diffs.filter((d) => d <= 1).length / diffs.length, w05: diffs.filter((d) => d <= 0.5).length / diffs.length } : null,
      drift, pins: { n: pinRows.length, hit: pinRows.filter((r) => r.hit).length, rows: pinRows },
    });
    setBusy(false);
  };

  const v = (ok: boolean | null) => (ok == null ? "dim" : ok ? "ok" : "bad");
  return (
    <section className="card tr-sec">
      <div className="tv-head"><div className="sec-title">Checks <span className="ars-sub">is the Fatigue tab right? cross-checked on every WVU pitcher</span></div>
        <button type="button" className="primary" onClick={run} disabled={busy}>{busy ? "Running…" : res ? "Run again" : "Run checks"}</button></div>
      <table className="ars-table fz-t fz-checks">
        <thead><tr><th>Check</th><th>Result</th><th>Pass if</th></tr></thead>
        <tbody>
          <tr className={v(outs ? outs.match / outs.compared >= 0.95 : null)}><td>Outs per outing vs official box scores</td>
            <td>{outs === undefined ? "loading…" : !outs ? "not run yet" : <>{outs.match} of {outs.compared} outings exact ({pct(outs.match, outs.compared)}); misses are almost all 1 out (pickoffs and caught stealing aren't pitches)</>}</td><td>95%+ exact</td></tr>
          <tr className={v(res?.pace ? res.pace.within >= 0.95 : null)}><td>Seconds between pitches vs AWRE's clock</td>
            <td>{!res ? "press Run checks" : !res.pace ? (st ? "AWRE has no timestamps for these pitches" : "AWRE runner/clock data not built yet") : <>median gap {res.pace.med.toFixed(2)} s · within 1 s on {(100 * res.pace.within).toFixed(1)}% · within 0.5 s on {(100 * res.pace.w05).toFixed(1)}% ({res.pace.n.toLocaleString()} gaps)</>}</td><td>95%+ within 1 s</td></tr>
          {(["shape", "delivery"] as const).map((k) => { const d = res?.drift[k]; const r = d && d.earlyN ? d.early / d.earlyN : null; return (
            <tr key={k} className={v(r == null ? null : r <= 0.05)}><td>{k === "shape" ? "Shape" : "Delivery"} drift: false alarms in pitches 1–30</td>
              <td>{!d ? "press Run checks" : <>{pct(d.early, d.earlyN)} of {d.earlyN.toLocaleString()} early stretches crossed the line · {pct(d.all, d.allN)} of all stretches</>}</td><td>about 2.5% early (5% at most)</td></tr>); })}
          <tr className={v(carry ? carry.test_fitted.mae <= 20 && Math.abs(carry.test_fitted.bias) <= 5 : null)}><td>Fly-ball carry model (Game prep weather) vs real D1 fly balls</td>
            <td>{!carry ? "not run yet" : <>{carry.n.toLocaleString()} fly balls, {carry.parks} parks · textbook model was {carry.test_textbook.bias >= 0 ? "+" : ""}{carry.test_textbook.bias} ft off on average; fitted model: average miss {carry.test_fitted.mae} ft, bias {carry.test_fitted.bias >= 0 ? "+" : ""}{carry.test_fitted.bias} ft, {Math.round(100 * carry.test_fitted.within20)}% within 20 ft (scored on balls it wasn't fit on) · weather in the data: {carry.data_per_1pct_air} ft per 1% denser air, +{carry.data_per_mph_tail} ft per mph of tailwind</>}</td><td>within 20 ft on average, bias under 5 ft</td></tr>
          <tr className={v(res && res.pins.n ? res.pins.hit / res.pins.n >= 0.5 : null)}><td>Flags around pinned grip / mechanics changes</td>
            <td>{!res ? "press Run checks" : res.pins.n ? <>{res.pins.hit} of {res.pins.n} pins had a flag in the next 2 outings</> : "no grip or mechanics pins yet"}</td><td>most pins flagged</td></tr>
        </tbody>
      </table>
      {outs && outs.mismatches.length > 0 && <details className="howto"><summary>Outs mismatches ({outs.mismatches.length})</summary><p className="hint">{outs.mismatches.map((m) => `${m.date} ${m.name}: ours ${m.ours}, box ${m.box}`).join(" · ")}</p></details>}
      {res && res.pins.rows.length > 0 && <details className="howto"><summary>Pins checked</summary><p className="hint">{res.pins.rows.map((r) => `${r.date} ${r.who} (${r.kind}): ${r.hit ? "flagged" : "no flag"}`).join(" · ")}</p></details>}
    </section>
  );
}
