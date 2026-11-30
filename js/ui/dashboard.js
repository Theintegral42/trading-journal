import { html, useState, useEffect } from "../lib/preact-htm.js";
import { useStore, mutate, mainRows } from "../store.js";
import { computeStats, groupStats, periodFilter, dayOf, normDirection, isOpen, logKind, kindRows, hasBacktest } from "../data.js";
import { money, fmtR, num, pad, parseDate, round2, compactMoney, displayFactor, displaySymbol, baseCurrency, displayCurrency, todayStr, addDays, fmtDate } from "../util.js";
import { KINDS, eventsByDay, eventsInRange, isNoTrade, monthRange } from "../events.js";
import { Icon, Card, Segmented, Empty, ChartCanvas } from "./components.js";
import { LogPicker, currentLog } from "./tradelog.js";

const GREEN = "#22c55e", RED = "#ef4444", BLUE = "#60a5fa", AMBER = "#f59e0b", GRID = "rgba(255,255,255,0.06)";
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function Kpi({ label, value, tone = "", sub }) {
  return html`<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value ${tone}">${value}</div>${sub && html`<div class="kpi-sub">${sub}</div>`}</div>`;
}

const tone = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");

// Périodes du graphique Equity curve (seul endroit où l'on isole une période).
const CURVE_PERIODS = [
  { value: "All", label: "All" },
  { value: "YTD", label: "YTD" },
  { value: "Last 30 days", label: "30D" },
  { value: "This Month", label: "Month" },
  { value: "This Week", label: "Week" },
  { value: "Custom", label: "Custom" },
];

// Axe du bas de l'Equity curve : même distance entre chaque trade (position = numéro du trade), avec en repère le
// mois du premier trade de chaque mois. Période courte (~2 mois ou moins) : repères en jours. L'année est ajoutée
// au premier repère et en janvier.
function tradeAxis(rows) {
  const n = rows.length;
  const days = rows.map(dayOf);
  const span = n ? (parseDate(days[n - 1]) - parseDate(days[0])) / 86400000 : 0;
  const byMonth = span > 62;
  const key = (i) => (byMonth ? days[i].slice(0, 7) : days[i]);
  let marks = []; // index du premier trade de chaque mois (ou jour)
  for (let i = 0; i < n; i++) if (i === 0 || key(i) !== key(i - 1)) marks.push(i);
  const maxTicks = byMonth ? 12 : 8;
  const step = Math.max(1, Math.ceil(marks.length / maxTicks));
  marks = marks.filter((_, j) => j % step === 0);
  const fmt = (i) => {
    const d = parseDate(days[i]);
    if (!byMonth) return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const m = d.toLocaleDateString("en-US", { month: "short" });
    return i === marks[0] || d.getMonth() === 0 ? `${m} ${d.getFullYear()}` : m;
  };
  return {
    type: "linear",
    min: -0.4,
    max: Math.max(n - 1, 0) + 0.4,
    grid: { display: false },
    border: { display: false },
    afterBuildTicks: (scale) => { scale.ticks = marks.map((value) => ({ value })); },
    ticks: { color: "#8b93a7", autoSkip: false, maxRotation: 0, callback: (v) => fmt(Math.round(v)) },
  };
}

// Sélection d'une période en glissant la souris sur le graphique : onPick(tsDébut, tsFin).
// (souris uniquement : au doigt, le glissement fait défiler la page — utiliser alors les champs de date)
function dragSelect(onPick) {
  return {
    id: "dragSelect",
    afterInit(chart) {
      const cv = chart.canvas;
      const st = { on: false, x0: 0, x1: 0 };
      chart.$drag = st;
      const clampX = (e) => Math.min(Math.max(e.clientX - cv.getBoundingClientRect().left, chart.chartArea.left), chart.chartArea.right);
      const down = (e) => {
        if (e.pointerType === "touch" || e.button !== 0) return;
        const a = chart.chartArea;
        const y = e.clientY - cv.getBoundingClientRect().top;
        if (y < a.top || y > a.bottom) return;
        st.on = true;
        st.x0 = st.x1 = clampX(e);
        try { cv.setPointerCapture(e.pointerId); } catch {}
      };
      const move = (e) => { if (st.on) { st.x1 = clampX(e); chart.draw(); } };
      const up = (e) => {
        if (!st.on) return;
        st.on = false;
        st.x1 = clampX(e);
        chart.draw();
        if (Math.abs(st.x1 - st.x0) > 8) {
          const sx = chart.scales.x;
          onPick(sx.getValueForPixel(Math.min(st.x0, st.x1)), sx.getValueForPixel(Math.max(st.x0, st.x1)));
        }
      };
      const cancel = () => { st.on = false; chart.draw(); };
      cv.addEventListener("pointerdown", down);
      cv.addEventListener("pointermove", move);
      cv.addEventListener("pointerup", up);
      cv.addEventListener("pointercancel", cancel);
      cv.style.cursor = "crosshair";
      chart.$dragOff = () => {
        cv.removeEventListener("pointerdown", down);
        cv.removeEventListener("pointermove", move);
        cv.removeEventListener("pointerup", up);
        cv.removeEventListener("pointercancel", cancel);
      };
    },
    afterDestroy(chart) {
      chart.$dragOff?.();
    },
    afterDatasetsDraw(chart) {
      const st = chart.$drag;
      if (!st || !st.on) return;
      const { ctx, chartArea: a } = chart;
      const x = Math.min(st.x0, st.x1);
      ctx.save();
      ctx.fillStyle = "rgba(96,165,250,0.18)";
      ctx.strokeStyle = "rgba(96,165,250,0.8)";
      ctx.lineWidth = 1;
      ctx.fillRect(x, a.top, Math.abs(st.x1 - st.x0), a.bottom - a.top);
      ctx.strokeRect(x + 0.5, a.top, Math.abs(st.x1 - st.x0), a.bottom - a.top);
      ctx.restore();
    },
  };
}

export function DashboardView() {
  const s = useStore();
  const d = s.data;
  const log = currentLog(s);
  const [curvePeriod, setCurvePeriod] = useState("All"); // période de l'Equity curve uniquement
  const [curveFrom, setCurveFrom] = useState(""); // dates de la période "Custom"
  const [curveTo, setCurveTo] = useState("");
  const [month, setMonth] = useState(null);
  const [cmpMetric, setCmpMetric] = useState("$"); // carte Live vs Backtest : cumul en $ ou en R
  const hasBt = hasBacktest(d); // sans aucun log Backtest, le dashboard reste normal
  const kind = log === "Main" || !hasBt ? "" : logKind(d, log); // "live" | "backtest" pour un log précis

  const all = (log === "Main" ? mainRows() : d.trade_logs[log] || []).filter((r) => dayOf(r));
  const openN = all.filter(isOpen).length;
  const sorted = all.filter((r) => !isOpen(r)).map((r, i) => ({ r, i })).sort((a, b) => dayOf(a.r).localeCompare(dayOf(b.r)) || a.i - b.i).map((x) => x.r);
  const rows = sorted; // le dashboard porte toujours sur tout le log (pas de filtre global)
  const st = computeStats(rows);
  const allStats = st;
  // trades de la période choisie pour l'Equity curve ("Custom" = dates de début / fin libres)
  const firstDay = sorted.length ? dayOf(sorted[0]) : "";
  const lastDay = sorted.length ? dayOf(sorted[sorted.length - 1]) : "";
  const cFrom = curveFrom || firstDay;
  const cTo = curveTo || lastDay;
  const [lo, hi] = cFrom <= cTo ? [cFrom, cTo] : [cTo, cFrom];
  // Période choisie en glissant sur le graphique -> passe en "Custom" avec ces dates (bornées aux trades)
  const pickRange = (a, b) => {
    // a et b = positions sur l'axe (numéros de trades) : on prend la date des trades les plus proches
    const at = (v) => crows[Math.min(Math.max(Math.round(v), 0), crows.length - 1)];
    setCurveFrom(dayOf(at(a)));
    setCurveTo(dayOf(at(b)));
    setCurvePeriod("Custom");
  };
  const crows = curvePeriod === "Custom" ? sorted.filter((r) => dayOf(r) >= lo && dayOf(r) <= hi) : periodFilter(sorted, curvePeriod);
  const curvePnl = crows.reduce((a, r) => a + num(r.PnL), 0);

  // La cible est enregistrée dans la devise où elle a été saisie (log_target_cur), puis convertie dans la devise de base.
  const tVal = num(d.log_targets[log], 9000);
  const tCur = d.log_target_cur[log] || baseCurrency();
  const fxRate = Number(d.settings.fx_usdcad) > 0 ? Number(d.settings.fx_usdcad) : 0;
  const tBase = tCur === baseCurrency() || !fxRate ? tVal : tCur === "CAD" ? tVal / fxRate : tVal * fxRate;
  const target = log !== "Main" ? tBase : 0;
  const progress = target > 0 ? Math.min(Math.max(allStats.total / target, 0), 1) : 0;

  let cum = 0, peak = 0;
  const eq = crows.map((r) => (cum += num(r.PnL)));
  let cumAll = 0, peakAll = 0;
  const eqAll = rows.map((r) => (cumAll += num(r.PnL)));
  const dd = rows.map((r, i) => ((peakAll = Math.max(peakAll, eqAll[i])), eqAll[i] - peakAll));

  const header = html`<div class="page-head">
    <div><h1>Dashboard</h1><div class="muted">${log}${kind && html`<span class="kind-pill ${kind}">${kind === "live" ? "Live account" : "Backtest"}</span>`}</div></div>
  </div>`;

  if (!sorted.length) {
    return html`<div class="page">${header}<${LogPicker} />
      <${Card}><${Empty} icon="dashboard" title="No trades in this log">Add trades in the Trade Log tab to see your statistics.<//><//></div>`;
  }

  // --- calendrier ---
  const tradeMonths = [...new Set(rows.map((r) => dayOf(r).slice(0, 7)))].sort();
  const nowM = todayStr().slice(0, 7);
  const nextM = (k, n) => { const [yy, mm] = k.split("-").map(Number); const t = new Date(yy, mm - 1 + n, 1); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}`; };
  // + mois en cours et les 2 suivants : on y voit les jours No-trade à venir
  const months = [...new Set([...tradeMonths, nowM, nextM(nowM, 1), nextM(nowM, 2)])].sort();
  const calMonth = month && months.includes(month) ? month : tradeMonths[tradeMonths.length - 1];
  const today = todayStr();
  const soon = eventsInRange(d.plan, today, addDays(today, 1));
  const todayEv = soon.filter((e) => e.date === today);
  const tomorrowEv = soon.filter((e) => e.date !== today);
  const mi = months.indexOf(calMonth);

  // --- séries mensuelles ---
  const byMonth = groupStats(rows, (r) => dayOf(r).slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key));
  const bySetup = groupStats(rows, (r) => r.Setup).sort((a, b) => b.pnl - a.pnl);
  const byDir = groupStats(rows, (r) => normDirection(r.Direction)).sort((a, b) => ["Buy", "Sell"].indexOf(a.key) - ["Buy", "Sell"].indexOf(b.key));
  const byWd = groupStats(rows, (r) => WEEKDAYS[(parseDate(dayOf(r)).getDay() + 6) % 7]).sort((a, b) => WEEKDAYS.indexOf(a.key) - WEEKDAYS.indexOf(b.key));

  const F = displayFactor(); // conversion devise de base -> devise d'affichage (graphiques)
  const axis = { grid: { color: GRID }, border: { display: false }, ticks: { color: "#8b93a7" } };
  const tip = { backgroundColor: "#0b0d12", borderColor: "#2a2f3a", borderWidth: 1, padding: 10, titleColor: "#e6e9f0", bodyColor: "#c5cad6", displayColors: false };

  // --- Equity curve : en vue Main, une courbe par log coché ("Include in Main") + le total ---
  const logOf = new Map();
  for (const [nm, list] of Object.entries(d.trade_logs)) for (const r of list) logOf.set(r, nm);
  const linkedNames = Object.keys(d.trade_logs).filter((n) => n !== "Main" && d.log_linked[n] !== false);
  const LIVE_PAL = ["#60a5fa", "#34d399", "#a78bfa", "#f472b6", "#22d3ee", "#facc15"];
  const BT_PAL = ["#f59e0b", "#fb923c", "#fbbf24", "#f97316"];
  let liveI = 0, btI = 0;
  const lineDefs = log === "Main" && linkedNames.length > 1
    ? linkedNames
        .filter((n) => crows.some((r) => logOf.get(r) === n))
        .map((n) => {
          const bt = hasBt && logKind(d, n) === "backtest";
          return { n, bt, color: bt ? BT_PAL[btI++ % BT_PAL.length] : LIVE_PAL[liveI++ % LIVE_PAL.length] };
        })
    : [];
  const multiLines = lineDefs.length > 1;
  const eqDatasets = [
    ...(multiLines
      ? lineDefs.map((ld) => {
          let c = 0;
          return {
            label: ld.n + (ld.bt ? " (backtest)" : ""),
            data: crows.map((r, i) => ({ x: i, y: round2((c += logOf.get(r) === ld.n ? num(r.PnL) : 0) * F) })),
            borderColor: ld.color,
            backgroundColor: ld.color,
            borderDash: ld.bt ? [7, 5] : [],
            borderWidth: 1.8,
            pointRadius: 0,
            pointHoverRadius: 4,
            tension: 0.2,
          };
        })
      : []),
    {
      label: multiLines ? "Main (total)" : "Equity",
      data: eq.map((v, i) => ({ x: i, y: round2(v * F) })),
      borderColor: multiLines ? "#e5e7eb" : kind === "backtest" ? AMBER : BLUE,
      borderDash: !multiLines && kind === "backtest" ? [7, 5] : [],
      borderWidth: multiLines ? 2.6 : 2,
      pointRadius: multiLines ? 0 : crows.length > 80 ? 0 : 3,
      pointHoverRadius: 5,
      pointBackgroundColor: kind === "backtest" ? AMBER : BLUE,
      tension: 0.3, // courbe adoucie
      fill: !multiLines,
      backgroundColor: (c) => {
        const a = c.chart.chartArea;
        if (!a) return "transparent";
        const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
        const rgb = kind === "backtest" ? "245,158,11" : "96,165,250";
        g.addColorStop(0, `rgba(${rgb},0.35)`);
        g.addColorStop(1, `rgba(${rgb},0)`);
        return g;
      },
    },
  ];
  // --- comparaison Live vs Backtest (tous les logs de chaque type, quel que soit "Include in Main") ---
  const closedOf = (k) => kindRows(d, k).filter((r) => dayOf(r) && !isOpen(r));
  const cmp = ["live", "backtest"].map((k) => {
    const list = closedOf(k);
    let c = 0;
    const pts = [{ x: 0, y: 0 }, ...list.map((r, i) => ({ x: i + 1, y: round2((c += cmpMetric === "R" ? num(r.R) : num(r.PnL) * F)) }))];
    return { k, rows: list, st: computeStats(list), pts };
  });
  const [cLive, cBt] = cmp;
  const CMP_ROWS = [
    ["Trades", (x) => x.n, (v) => String(v), false],
    ["Net P&L", (x) => x.total, (v) => money(v, 0, true), true],
    ["Win rate", (x) => x.wr, (v) => v.toFixed(1) + "%", true],
    ["Profit factor", (x) => x.pf, (v) => (v === Infinity ? "∞" : v.toFixed(2)), true],
    ["Expectancy", (x) => x.expectancy, (v) => money(v, 0, true), true],
    ["Avg R", (x) => x.avgR, (v) => fmtR(v, true), true],
    ["Total R", (x) => x.totalR, (v) => fmtR(v, true), true],
    ["Max drawdown", (x) => x.maxDd, (v) => money(v, 0), true],
    ["Avg win", (x) => x.avgWin, (v) => money(v, 0), true],
    ["Avg loss", (x) => x.avgLoss, (v) => money(v, 0), true],
  ];

  return html`<div class="page">
    ${header}
    <${LogPicker} />

    ${openN > 0 && html`<div class="banner info"><${Icon} name="alert" size=${16} /><span><strong>${openN} open trade${openN > 1 ? "s" : ""}</strong> — not counted in the stats until you set Win or Loss.</span></div>`}
    ${todayEv.length > 0 && html`<div class="banner ${isNoTrade(todayEv) ? "err" : "info"}"><${Icon} name="alert" size=${16} /><span><strong>${isNoTrade(todayEv) ? "No-trade day today" : "Today"}</strong> — ${todayEv.map((e) => e.title.replace(/^No-trade — /, "")).join(" · ")}</span></div>`}
    ${!todayEv.length && tomorrowEv.length > 0 && html`<div class="banner info"><${Icon} name="alert" size=${16} /><span><strong>Tomorrow</strong> — ${tomorrowEv.map((e) => e.title.replace(/^No-trade — /, "")).join(" · ")}</span></div>`}

    ${log !== "Main" &&
    html`<div class="card target">
      <div class="row between wrap gap">
        <div class="row gap-s"><${Icon} name="target" size=${18} /><strong>Target</strong><span class="muted">${money(allStats.total, 0)} / ${money(target, 0)}</span></div>
        <div class="row gap-s"><span class="muted small-t">${"Target (" + displayCurrency() + ")"}</span><input class="input narrow" type="number" step="500" value=${Math.round(target * displayFactor())} onChange=${(e) => mutate((x) => { x.log_targets[log] = num(e.target.value); x.log_target_cur[log] = displayCurrency(); })} /></div>
      </div>
      <div class="progress"><div class="bar ${allStats.total < 0 ? "neg" : ""}" style=${{ width: progress * 100 + "%" }}></div></div>
      <div class="muted small-t">${(progress * 100).toFixed(0)}% reached</div>
    </div>`}

    <div class="kpi-grid">
      <${Kpi} label="Net P&L" value=${money(st.total, 0, true)} tone=${tone(st.total)} />
      <${Kpi} label="Win rate" value=${st.wr.toFixed(1) + "%"} sub=${`${st.wins}W · ${st.losses}L`} />
      <${Kpi} label="Profit factor" value=${st.pf === Infinity ? "∞" : st.pf.toFixed(2)} />
      <${Kpi} label="Expectancy" value=${money(st.expectancy, 0, true)} tone=${tone(st.expectancy)} />
      <${Kpi} label="Max drawdown" value=${money(st.maxDd, 0)} tone=${st.maxDd < 0 ? "neg" : ""} />
      <${Kpi} label="ATH" value=${money(st.ath, 0)} tone="pos" />
      <${Kpi} label="Trades" value=${st.n} sub=${`Streak ${st.maxWinStreak}W / ${st.maxLossStreak}L`} />
      <${Kpi} label="Total R" value=${fmtR(st.totalR, true)} tone=${tone(st.totalR)} />
      <${Kpi} label="Avg R" value=${fmtR(st.avgR, true)} tone=${tone(st.avgR)} />
      <${Kpi} label="Avg win / loss" value=${`${money(st.avgWin, 0)} / ${money(st.avgLoss, 0)}`} />
      <${Kpi} label="Best / worst R" value=${`${st.bestR.toFixed(2)} / ${st.worstR.toFixed(2)}`} />
    </div>

    <div class="dash-grid">
      <${Card} title=${html`Equity curve${kind && html`<span class="kind-pill ${kind}">${kind === "live" ? "Live" : "Backtest"}</span>`}`} class="span-all" actions=${html`<span class="muted small-t curve-sum">${crows.length} trade${crows.length === 1 ? "" : "s"} · <strong class=${tone(curvePnl)}>${money(curvePnl, 0, true)}</strong></span><${Segmented} value=${curvePeriod} options=${CURVE_PERIODS} onChange=${setCurvePeriod} />`}>
        ${curvePeriod === "Custom" && html`<div class="curve-range">
          <label class="muted small-t">From<input class="input" type="date" value=${cFrom} min=${firstDay} max=${lastDay} onInput=${(e) => setCurveFrom(e.target.value)} /></label>
          <label class="muted small-t">To<input class="input" type="date" value=${cTo} min=${firstDay} max=${lastDay} onInput=${(e) => setCurveTo(e.target.value)} /></label>
          <button class="btn small" onClick=${() => { setCurveFrom(""); setCurveTo(""); }}>Full range</button>
        </div>`}
        ${!crows.length
          ? html`<div class="muted" style="padding:60px 0;text-align:center">No trades in this period.</div>`
          : html`<${ChartCanvas}
          type="line"
          height=${300}
          plugins=${[dragSelect(pickRange)]}
          data=${{
            datasets: eqDatasets,
          }}
          options=${{
            interaction: { mode: multiLines ? "index" : "nearest", axis: "x", intersect: false },
            plugins: {
              legend: { display: multiLines, labels: { color: "#c5cad6", usePointStyle: true, boxWidth: 8 } },
              tooltip: multiLines
                ? { ...tip, displayColors: true, callbacks: { title: (i) => `Trade #${i[0].dataIndex + 1} · ${dayOf(crows[i[0].dataIndex])} · ${logOf.get(crows[i[0].dataIndex]) || ""}`, label: (c) => `${c.dataset.label}: ${money(c.parsed.y / F, 0)}`, afterBody: (i) => `This trade: ${money(crows[i[0].dataIndex].PnL, 0, true)}` } }
                : { ...tip, callbacks: { title: (i) => `Trade #${i[0].dataIndex + 1} · ${dayOf(crows[i[0].dataIndex])}`, label: (c) => `Equity ${money(c.parsed.y / F, 0)}  (trade ${money(crows[c.dataIndex].PnL, 0, true)})` } },
            },
            scales: { x: tradeAxis(crows), y: { ...axis, ticks: { ...axis.ticks, callback: (v) => displaySymbol() + v.toLocaleString() } } },
          }}
        />`}
        ${crows.length > 0 && html`<div class="muted small-t curve-tip">Tip: drag across the chart to zoom on a period.</div>`}
      <//>

      ${hasBt && html`<${Card} title=${html`Live vs Backtest`} class="span-2" actions=${html`<span class="muted small-t">All logs of each type</span><${Segmented} value=${cmpMetric} options=${[{ value: "$", label: displayCurrency() }, { value: "R", label: "R" }]} onChange=${setCmpMetric} />`}>
        ${cLive.rows.length + cBt.rows.length === 0
          ? html`<div class="muted" style="padding:30px 0;text-align:center">No closed trades yet. Mark each trade log as Live account or Backtest in the Trade Log tab.</div>`
          : html`<div class="cmp-grid">
              <div>
                <${ChartCanvas}
                  type="line"
                  height=${280}
                  data=${{
                    datasets: cmp.filter((x) => x.rows.length).map((x) => ({
                      label: (x.k === "live" ? "Live" : "Backtest") + " (" + x.rows.length + ")",
                      data: x.pts,
                      borderColor: x.k === "live" ? BLUE : AMBER,
                      backgroundColor: x.k === "live" ? BLUE : AMBER,
                      borderDash: x.k === "live" ? [] : [7, 5],
                      borderWidth: 2.2,
                      pointRadius: x.rows.length > 60 ? 0 : 2.5,
                      pointHoverRadius: 5,
                      tension: 0.25,
                    })),
                  }}
                  options=${{
                    interaction: { mode: "nearest", axis: "x", intersect: false },
                    plugins: {
                      legend: { display: true, labels: { color: "#c5cad6", usePointStyle: true, boxWidth: 8 } },
                      tooltip: { ...tip, displayColors: true, callbacks: { title: (i) => "Trade #" + i[0].parsed.x, label: (c) => c.dataset.label.split(" (")[0] + ": " + (cmpMetric === "R" ? fmtR(c.parsed.y, true) : money(c.parsed.y / F, 0, true)) } },
                    },
                    scales: {
                      x: { type: "linear", min: 0, grid: { display: false }, border: { display: false }, ticks: { color: "#8b93a7", precision: 0, maxTicksLimit: 10 }, title: { display: true, text: "Trade #", color: "#8b93a7" } },
                      y: { ...axis, ticks: { ...axis.ticks, callback: (v) => (cmpMetric === "R" ? v + "R" : displaySymbol() + v.toLocaleString()) } },
                    },
                  }}
                />
              </div>
              <div class="table-wrap">
                <table class="table compact cmp">
                  <thead><tr><th></th><th class="num"><span class="kind-pill live">Live</span></th><th class="num"><span class="kind-pill backtest">Backtest</span></th></tr></thead>
                  <tbody>${CMP_ROWS.map(([label, get, fmt, rank]) => {
                    const a = cLive.rows.length ? get(cLive.st) : null, b = cBt.rows.length ? get(cBt.st) : null;
                    const win = rank && a != null && b != null && a !== b ? (a > b ? "a" : "b") : "";
                    const t = (v) => (rank && label !== "Trades" && label !== "Win rate" && label !== "Profit factor" ? tone(v) : "");
                    return html`<tr><td class="muted">${label}</td>
                      <td class="num ${t(a)} ${win === "a" ? "best" : ""}">${a == null ? "—" : fmt(a)}</td>
                      <td class="num ${t(b)} ${win === "b" ? "best" : ""}">${b == null ? "—" : fmt(b)}</td></tr>`;
                  })}</tbody>
                </table>
                ${(!cLive.rows.length || !cBt.rows.length) && html`<div class="muted small-t" style="padding:8px 10px">${!cLive.rows.length ? "No live trades yet" : "No backtest trades yet"} — mark a log as ${!cLive.rows.length ? "Live account" : "Backtest"} in the Trade Log tab to compare.</div>`}
              </div>
            </div>`}
      <//>`}

      <${Card} title="Calendar" actions=${html`<button class="icon-btn" disabled=${mi <= 0} onClick=${() => setMonth(months[mi - 1])} aria-label="Previous month"><${Icon} name="left" /></button><button class="icon-btn" disabled=${mi >= months.length - 1} onClick=${() => setMonth(months[mi + 1])} aria-label="Next month"><${Icon} name="right" /></button>`}>
        <${CalendarGrid} month=${calMonth} rows=${rows} plan=${d.plan} />
      <//>

      <${Card} title="Drawdown">
        <${ChartCanvas}
          type="line"
          height=${200}
          data=${{ labels: rows.map((r, i) => i + 1), datasets: [{ data: dd.map((v) => round2(v * F)), borderColor: RED, borderWidth: 1.5, pointRadius: 0, fill: true, backgroundColor: "rgba(239,68,68,0.18)", tension: 0.2 }] }}
          options=${{ plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => money(c.parsed.y / F, 0) } } }, scales: { x: { display: false }, y: { ...axis, ticks: { ...axis.ticks, callback: (v) => displaySymbol() + v.toLocaleString() } } } }}
        />
      <//>

      <${Card} title="R by month">
        <${ChartCanvas}
          type="bar"
          height=${200}
          data=${{ labels: byMonth.map((m) => m.key), datasets: [{ data: byMonth.map((m) => round2(m.r)), backgroundColor: byMonth.map((m) => (m.r >= 0 ? "rgba(34,197,94,0.75)" : "rgba(239,68,68,0.75)")), borderRadius: 6, maxBarThickness: 38 }] }}
          options=${{ plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => fmtR(c.parsed.y, true) } } }, scales: { x: { ...axis, grid: { display: false } }, y: axis } }}
        />
      <//>

      <${Card} title="By setup"><${GroupTable} data=${bySetup} /><//>
      <${Card} title="By direction">${byDir.length ? html`<${GroupTable} data=${byDir} />` : html`<div class="muted">No direction recorded on your trades.</div>`}<//>
      <${Card} title="By weekday"><${GroupTable} data=${byWd} /><//>
      <${Card} title="By month"><${GroupTable} data=${[...byMonth].reverse()} /><//>
    </div>
  </div>`;
}

function GroupTable({ data }) {
  const max = Math.max(1, ...data.map((x) => Math.abs(x.pnl)));
  return html`<div class="table-wrap"><table class="table compact">
    <thead><tr><th></th><th class="num">Trades</th><th class="num">WR</th><th class="num">PnL</th><th class="num">R</th></tr></thead>
    <tbody>${data.map(
      (x) => html`<tr><td class="strong">${x.key}</td><td class="num">${x.trades}</td><td class="num">${x.wr.toFixed(0)}%</td>
        <td class="num ${tone(x.pnl)}"><div class="bar-cell"><span style=${{ width: (Math.abs(x.pnl) / max) * 100 + "%" }} class=${x.pnl >= 0 ? "g" : "r"}></span><b>${money(x.pnl, 0, true)}</b></div></td>
        <td class="num ${tone(x.r)}">${x.r.toFixed(2)}</td></tr>`
    )}</tbody></table></div>`;
}

function CalendarGrid({ month, rows, plan }) {
  const [pop, setPop] = useState(null); // { day, left, top } : bulle de détail d'une journée
  useEffect(() => {
    if (!pop) return;
    const close = (e) => { if (e.type === "scroll" || !e.target.closest?.(".cal-c")) setPop(null); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("scroll", close, true); };
  }, [pop]);
  const openPop = (e, key, n) => {
    const r = e.currentTarget.getBoundingClientRect();
    const w = 300, h = 74 + n * 46;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    const above = r.top > h + 16 || r.top > window.innerHeight - r.bottom;
    const top = above ? Math.max(8, r.top - h - 8) : Math.min(r.bottom + 8, window.innerHeight - h - 8);
    setPop({ key, left, top });
  };
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const daysIn = new Date(y, m, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const byDay = {};
  rows.forEach((r) => {
    const k = dayOf(r);
    if (k.slice(0, 7) === month) {
      const o = (byDay[k] ??= { pnl: 0, n: 0, r: 0, trades: [] });
      o.pnl += num(r.PnL);
      o.r += num(r.R);
      o.n++;
      o.trades.push(r);
    }
  });
  const max = Math.max(1, ...Object.values(byDay).map((v) => Math.abs(v.pnl)));
  const evDay = eventsByDay(plan, ...monthRange(month)); // jours No-trade / marché fermé
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let dnum = 1; dnum <= daysIn; dnum++) cells.push(dnum);
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const monthTotal = Object.values(byDay).reduce((a, v) => a + v.pnl, 0);
  return html`<div>
    <div class="cal-title"><strong>${first.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</strong><span class="${monthTotal >= 0 ? "pos" : "neg"} strong">${money(monthTotal, 0, true)}</span></div>
    <div class="cal">
      ${["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su", "Week"].map((h) => html`<div class="cal-h">${h}</div>`)}
      ${weeks.map((w) => {
        const wt = w.reduce((a, dn) => a + (dn ? byDay[`${month}-${pad(dn)}`]?.pnl || 0 : 0), 0);
        const any = w.some((dn) => dn && byDay[`${month}-${pad(dn)}`]);
        return [
          ...w.map((dn) => {
            if (!dn) return html`<div class="cal-c empty"></div>`;
            const key = `${month}-${pad(dn)}`;
            const v = byDay[key];
            const ev = evDay[key];
            const info = v || ev;
            const cnt = (v ? v.trades.length : 0) + (ev ? ev.length : 0);
            const a = v ? 0.18 + 0.55 * (Math.abs(v.pnl) / max) : 0;
            const bg = v ? (v.pnl >= 0 ? `rgba(34,197,94,${a})` : `rgba(239,68,68,${a})`) : "";
            const evCls = ev ? (isNoTrade(ev) ? "nt" : "cl") : "";
            const first = ev && (ev.find((e) => KINDS[e.kind].level === "no") || ev[0]);
            const tag = first && html`<span class="cal-ev ${evCls}">${KINDS[first.kind].code}${ev.length > 1 ? " +" + (ev.length - 1) : ""}</span>`;
            const we = (offset + dn - 1) % 7 >= 5 ? "we" : "";
            return html`<div class="cal-c ${v ? (v.pnl >= 0 ? "w" : "l") : ""} ${evCls} ${we}" style=${{ background: bg }} tabindex=${info ? 0 : undefined} onMouseEnter=${info ? (e) => openPop(e, key, cnt) : undefined} onMouseLeave=${info ? () => setPop(null) : undefined} onFocus=${info ? (e) => openPop(e, key, cnt) : undefined} onBlur=${info ? () => setPop(null) : undefined} onClick=${info ? (e) => (pop?.key === key ? setPop(null) : openPop(e, key, cnt)) : undefined}>
              <div class="cal-top"><span class="cal-d">${dn}</span>${first && v && tag}</div>${v ? html`<span class="cal-p">${compactMoney(v.pnl)}</span>` : first && tag}</div>`;
          }),
          html`<div class="cal-c week ${any ? (wt >= 0 ? "pos" : "neg") : ""}">${any ? compactMoney(wt) : ""}</div>`,
        ];
      })}
    </div>
    ${pop && (byDay[pop.key] || evDay[pop.key]) && html`<${DayPop} day=${pop.key} info=${byDay[pop.key]} events=${evDay[pop.key] || []} left=${pop.left} top=${pop.top} />`}
  </div>`;
}

// Bulle de détail d'une journée : P&L, R et chaque trade (symbole, setup, direction, résultat).
function DayPop({ day, info, events = [], left, top }) {
  const label = parseDate(day).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const wins = info ? info.trades.filter((t) => num(t.PnL) > 0).length : 0;
  const nt = isNoTrade(events);
  return html`<div class="cal-pop" style=${{ left: left + "px", top: top + "px" }}>
    <div class="cal-pop-head">
      ${info
        ? html`<div><strong>${label}</strong><div class="muted small-t">${info.n} trade${info.n > 1 ? "s" : ""} · ${wins}W / ${info.n - wins}L</div></div>
      <div class="right"><div class="strong ${info.pnl >= 0 ? "pos" : "neg"}">${money(info.pnl, 0, true)}</div><div class="muted small-t">${fmtR(info.r, true)}</div></div>`
        : html`<div><strong>${label}</strong><div class="muted small-t">${nt ? "No-trade day" : "Market info"}</div></div>`}
    </div>
    ${events.map((e) => html`<div class="cal-pop-row">
        <div class="cal-pop-main"><div class="strong">${e.title}</div>${e.note && html`<div class="muted small-t cal-pop-note">${e.note}</div>`}</div>
        <div class="right"><span class="pill ${KINDS[e.kind].level === "no" ? "sell" : ""}">${KINDS[e.kind].label}</span></div>
      </div>`)}
    ${info && nt && html`<div class="cal-pop-row"><div class="cal-pop-main"><span class="pill warn">You traded on a no-trade day</span></div></div>`}
    ${(info ? info.trades : []).map((t) => {
      const dir = normDirection(t.Direction);
      return html`<div class="cal-pop-row">
        <div class="cal-pop-main">
          <div class="strong">${t.Symbole || "—"} ${dir && html`<span class="pill ${dir === "Buy" ? "buy" : dir === "Sell" ? "sell" : ""}">${dir}</span>`}</div>
          <div class="muted small-t">${t.Setup || "No setup"}${t.log && t.log !== "Main" ? " · " + t.log : ""}${t.Risque != null && t.Risque !== "" ? " · risk " + t.Risque + "%" : ""}</div>
          ${t.Note && html`<div class="muted small-t cal-pop-note">${t.Note}</div>`}
        </div>
        <div class="right"><div class="strong ${num(t.PnL) >= 0 ? "pos" : "neg"}">${money(t.PnL, 0, true)}</div><div class="muted small-t">${fmtR(t.R, true)}</div></div>
      </div>`;
    })}
  </div>`;
}
