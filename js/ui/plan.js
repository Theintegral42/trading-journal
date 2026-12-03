import { html, useState } from "../lib/preact-htm.js";
import { useStore, mutate, mainRows } from "../store.js";
import { dayOf, logNames } from "../data.js";
import { money, num, round2, todayStr, addDays, parseDate, displayFactor, displaySymbol, baseCurrency } from "../util.js";
import { uid, tierRisk, tierPct, balanceOf, analyze } from "../plan.js";
import { KINDS, autoEvents, eventsInRange, daysFromToday } from "../events.js";
import { Icon, Card, Modal, Field, Select, Segmented, TextArea, ChartCanvas, toast, confirmDialog } from "./components.js";

const GREEN = "#22c55e", BLUE = "#60a5fa", GREY = "#64748b", AMBER = "#fbbf24";
const pctStr = (v) => String(Number(v.toFixed(2)));
const tone = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");

function Kpi({ label, value, tone: t = "", sub }) {
  return html`<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value ${t}">${value}</div>${sub && html`<div class="kpi-sub">${sub}</div>`}</div>`;
}

// Dessine le libellé de chaque palier sur le graphique (à droite de la ligne).
const tierLabels = {
  id: "tierLabels",
  afterDatasetsDraw(chart) {
    const { ctx, chartArea: a, scales } = chart;
    chart.data.datasets.forEach((ds) => {
      if (!ds._label) return;
      const y = scales.y.getPixelForValue(ds._value);
      if (y < a.top || y > a.bottom) return;
      ctx.save();
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillStyle = ds._color;
      ctx.fillText(ds._label, a.right - 6, y - 5);
      ctx.restore();
    });
  },
};

export function PlanView() {
  const s = useStore();
  const d = s.data;
  const plan = d.plan;
  const [edit, setEdit] = useState(null); // { id | null }
  const [settings, setSettings] = useState(false);

  const src = plan.source === "none" || plan.source === "manual" || plan.source === "Main" || d.trade_logs[plan.source] ? plan.source : "none";
  const track = src !== "none"; // false : pas de solde, on avance en cochant les paliers
  const rows = (src === "manual" || src === "none" ? [] : src === "Main" ? mainRows() : d.trade_logs[src] || [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => dayOf(r))
    .sort((a, b) => dayOf(a.r).localeCompare(dayOf(b.r)) || a.i - b.i)
    .map((x) => x.r);
  const { balance, series } = balanceOf({ ...plan, source: src }, rows);
  const an = analyze(plan, balance);
  const F = displayFactor();
  const growth = plan.start_balance ? ((balance - plan.start_balance) / plan.start_balance) * 100 : 0;
  const doneCount = an.tiers.filter((t) => t.done).length;
  const ready = track ? an.ready[an.ready.length - 1] : null; // plus haut palier atteint mais pas encore coché

  const toggle = (id) =>
    mutate((x) => {
      const t = x.plan.tiers.find((t) => t.id === id);
      t.done = !t.done;
      t.date = t.done ? todayStr() : "";
    });
  const remove = async (t) => {
    if (await confirmDialog({ title: "Delete milestone", message: `Remove the ${money(t.target, 0)} milestone?`, confirmText: "Delete", danger: true })) mutate((x) => (x.plan.tiers = x.plan.tiers.filter((y) => y.id !== t.id)));
  };

  // --- graphique : courbe du solde + lignes des paliers pertinents ---
  const minBal = series.length ? Math.min(...series.map((p) => p.bal)) : balance;
  const upper = Math.max(an.next ? an.next.target : 0, balance);
  const shown = an.tiers.filter((t) => t.target >= minBal * 0.9 && t.target <= upper);
  const labels = series.map((_, i) => (i === 0 ? "Start" : i));
  const datasets = [
    {
      label: "Balance", data: series.map((p) => round2(p.bal * F)), borderColor: BLUE, borderWidth: 2.5, tension: 0.25, fill: true,
      pointRadius: series.length > 60 ? 0 : 3, pointBackgroundColor: BLUE, pointBorderColor: "#141821",
      backgroundColor: (c) => {
        const a = c.chart.chartArea;
        if (!a) return "transparent";
        const g = c.chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
        g.addColorStop(0, "rgba(96,165,250,0.32)");
        g.addColorStop(1, "rgba(96,165,250,0)");
        return g;
      },
    },
    ...shown.map((t) => {
      const color = t.done ? GREEN : an.next && t.id === an.next.id ? AMBER : GREY;
      return {
        label: "tier", data: series.map(() => round2(t.target * F)), borderColor: color, borderDash: [6, 5], borderWidth: 1.5, pointRadius: 0, fill: false,
        _label: `${money(t.target, 0)} · risk ${money(tierRisk(plan, t), 0)}`, _value: round2(t.target * F), _color: color,
      };
    }),
  ];

  return html`<div class="page">
    <div class="page-head">
      <div><h1>Plan</h1><div class="muted">Scale your account milestone by milestone</div></div>
      <div class="row gap wrap">
        <button class="btn" onClick=${() => setSettings(true)}><${Icon} name="settings" size=${16} />Plan settings</button>
        <button class="btn primary" onClick=${() => setEdit({ id: null })}><${Icon} name="plus" size=${16} />Milestone</button>
      </div>
    </div>

    ${ready && html`<div class="banner ok"><${Icon} name="target" size=${16} /><span>Your balance reached <strong>${money(ready.target, 0)}</strong>${ready.label ? " (" + ready.label + ")" : ""}. Tick it to unlock a max risk of <strong>${money(tierRisk(plan, ready), 0)}</strong> per trade.</span><button class="btn small" onClick=${() => toggle(ready.id)}>Mark as reached</button></div>`}

    <div class="kpi-grid">
      ${track && html`<${Kpi} label="Account balance" value=${money(balance, 0)} sub=${`${growth >= 0 ? "+" : ""}${growth.toFixed(1)}% since ${money(plan.start_balance, 0)}`} tone=${tone(growth)} />`}
      <${Kpi} label="Max risk / trade now" value=${money(an.riskNow, 0)} sub=${(track && balance ? `${((an.riskNow / balance) * 100).toFixed(1)}% of balance · ` : "") + (an.riskTier ? `${money(an.riskTier.target, 0)} milestone` : `starting point ${money(plan.start_balance, 0)}`)} />
      <${Kpi} label="Current milestone" value=${an.current ? money(an.current.target, 0) : "Start"} sub=${an.current ? an.current.label || "Reached" : `Starting point · ${money(plan.start_balance, 0)}`} />
      <${Kpi} label="Next milestone" value=${an.next ? money(an.next.target, 0) : "Done"} sub=${an.next ? (track ? (balance >= an.next.target ? `Reached — tick it to unlock risk ${money(tierRisk(plan, an.next), 0)}` : `${money(an.next.target - balance, 0)} to go · risk ${money(tierRisk(plan, an.next), 0)}`) : `Risk ${money(tierRisk(plan, an.next), 0)} once ticked`) : "All milestones reached"} />
      ${!track && html`<${Kpi} label="Milestones reached" value=${`${doneCount} / ${an.tiers.length}`} sub=${an.tiers.length ? `${((doneCount / an.tiers.length) * 100).toFixed(0)}% of the plan` : ""} />`}
    </div>

    ${track && an.next && html`<div class="card plan-progress">
      <div class="row between wrap gap-s"><strong>Progress to ${money(an.next.target, 0)}</strong><span class="strong">${(an.pct * 100).toFixed(0)}%</span></div>
      <div class="plan-bar"><span style=${{ width: an.pct * 100 + "%" }}></span></div>
      <div class="row between small-t muted"><span>${money(an.current ? an.current.target : plan.start_balance, 0)}</span><span>${money(an.next.target, 0)}</span></div>
    </div>`}
    ${!track && an.tiers.length > 0 && html`<div class="card plan-progress">
      <div class="row between wrap gap-s"><strong>Plan progress</strong><span class="strong">${doneCount} / ${an.tiers.length}</span></div>
      <div class="plan-bar"><span style=${{ width: (doneCount / an.tiers.length) * 100 + "%" }}></span></div>
    </div>`}

    <div class="dash-grid">
      <${Card} title="Milestones" class="span-2" pad=${false}>
        ${true
          ? html`<div class="tiers">
            <div class="tier done start">
              <div class="tick on static" aria-hidden="true"><${Icon} name="target" size=${16} /></div>
              <div class="tier-main">
                <div class="tier-target">${money(plan.start_balance, 0)}</div>
                <div class="muted small-t">Max risk <strong>${money(an.startRisk, 0)}</strong> (${plan.risk_pct}%)</div>
              </div>
              <div class="tier-body"><div class="strong">Starting point</div><div class="muted small-t">Where the plan begins</div></div>
              <span class="pill ${an.current ? "" : "buy"}">${an.current ? "Passed" : "Current"}</span>
              <div class="actions"><button class="icon-btn" aria-label="Edit starting point" onClick=${() => setSettings(true)}><${Icon} name="edit" size=${16} /></button></div>
            </div>
            ${an.tiers.map((t) => {
              const isNext = an.next && t.id === an.next.id;
              const reached = track && !t.done && balance >= t.target;
              const cls = t.done ? "done" : reached ? "ready" : isNext ? "next" : "locked";
              return html`<div class="tier ${cls}">
                <button class="tick ${t.done ? "on" : ""}" aria-label=${t.done ? "Untick milestone" : "Tick milestone"} aria-pressed=${t.done} onClick=${() => toggle(t.id)}>${t.done && html`<${Icon} name="check" size=${18} />`}</button>
                <div class="tier-main">
                  <div class="tier-target">${money(t.target, 0)}${plan.start_balance > 0 && html` <span class="muted small-t">${t.target >= plan.start_balance ? "+" : ""}${pctStr(((t.target - plan.start_balance) / plan.start_balance) * 100)}%</span>`}</div>
                  <div class="muted small-t">Max risk <strong>${money(tierRisk(plan, t), 0)}</strong> (${pctStr(tierPct(plan, t))}%${t.risk != null ? " · custom" : t.risk_pct != null ? " · custom" : ""})</div>
                </div>
                <div class="tier-body">
                  <div class="strong">${t.label || html`<span class="muted">No title</span>`}</div>
                  ${t.note && html`<div class="muted small-t tier-note">${t.note}</div>`}
                  ${t.done && t.date && html`<div class="muted small-t">Reached ${t.date}</div>`}
                  ${track && isNext && !reached && html`<div class="plan-bar thin"><span style=${{ width: an.pct * 100 + "%" }}></span></div>`}
                </div>
                <span class="pill ${t.done ? "buy" : reached ? "warn" : isNext ? "info" : ""}">${t.done ? "Reached" : reached ? "Confirm" : isNext ? "Next" : "Locked"}</span>
                <div class="actions"><button class="icon-btn" aria-label="Edit" onClick=${() => setEdit({ id: t.id })}><${Icon} name="edit" size=${16} /></button><button class="icon-btn" aria-label="Delete" onClick=${() => remove(t)}><${Icon} name="trash" size=${16} /></button></div>
              </div>`;
            })}
            ${!an.tiers.length && html`<div class="muted">No milestones yet. Use the Milestone button to add your first one.</div>`}</div>`
          : null}
      <//>

      <${Card} title="Rules & conditions" actions=${html`<span class="muted small-t">When to scale up, when to step back</span>`}>
        <${TextArea} value=${plan.rules} minRows=${8} placeholder="e.g. Only move to the next tier after 2 consecutive green months. Drop back one tier if drawdown exceeds 10%." onInput=${(v) => mutate((x) => (x.plan.rules = v))} />
      <//>

      <${NoTradeCard} plan=${plan} />

      ${track && html`<${Card} title="Balance vs milestones" class="span-2">
        ${series.length > 1
          ? html`<${ChartCanvas} type="line" height=${300} plugins=${[tierLabels]}
              data=${{ labels, datasets }}
              options=${{
                interaction: { mode: "index", intersect: false },
                layout: { padding: { top: 8 } },
                plugins: {
                  legend: { display: false },
                  tooltip: { backgroundColor: "#0b0d12", borderColor: "#2a2f3a", borderWidth: 1, padding: 10, displayColors: false, filter: (i) => i.datasetIndex === 0,
                    callbacks: { title: (i) => (i[0].dataIndex === 0 ? "Start" : `Trade #${i[0].dataIndex} · ${series[i[0].dataIndex].date}`), label: (c) => `Balance ${money(c.parsed.y / F, 0)}  (trade ${money(series[c.dataIndex].pnl, 0, true)})` } },
                },
                scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: "rgba(255,255,255,0.06)" }, border: { display: false }, suggestedMax: upper * F * 1.06, ticks: { callback: (v) => displaySymbol() + v.toLocaleString() } } },
              }} />`
          : html`<div class="muted">${src === "manual" ? "The balance is entered by hand, so there is no curve. Pick a trade log in Plan settings to see it." : "Add trades to your log to see your balance move toward the next milestone."}</div>`}
      <//>`}
    </div>

    ${edit && html`<${TierModal} id=${edit.id} onClose=${() => setEdit(null)} />`}
    ${settings && html`<${PlanSettings} onClose=${() => setSettings(false)} />`}
  </div>`;
}

// ---------- Jours No-trade : liste des prochains jours, ajout / modification / masquage ----------
function NoTradeCard({ plan }) {
  const [edit, setEdit] = useState(null); // { ev } ou { ev: null } pour un nouveau jour
  const [showHidden, setShowHidden] = useState(false);
  const today = todayStr();
  const all = eventsInRange(plan, today, addDays(today, 180), { includeHidden: true });
  const hiddenN = all.filter((e) => e.hidden).length;
  const list = all.filter((e) => showHidden || !e.hidden);

  const setHidden = (e, hidden) =>
    mutate((x) => {
      const o = { ...(x.plan.ev_over[e.key] || {}), hidden };
      if (!o.hidden && !o.title && !o.note) delete x.plan.ev_over[e.key];
      else x.plan.ev_over[e.key] = o;
    });
  const remove = async (e) => {
    if (await confirmDialog({ title: "Delete day", message: `Remove "${e.title}" on ${e.date}?`, confirmText: "Delete", danger: true })) mutate((x) => (x.plan.ev_custom = x.plan.ev_custom.filter((c) => c.id !== e.id)));
  };
  const when = (s) => {
    const n = daysFromToday(s);
    return n === 0 ? "Today" : n === 1 ? "Tomorrow" : `in ${n} days`;
  };

  return html`<${Card} title="No-trade days" class="span-2" actions=${html`<button class="btn small" onClick=${() => setEdit({ ev: null })}><${Icon} name="plus" size=${14} />Add day</button>`}>
    <div class="muted small-t" style="margin-bottom:10px">FOMC, NFP, Jackson Hole, OPEX, triple witching, quarter end, year-end holidays and market closures (official dates built in). Shown on the Dashboard calendar. Add your own days, edit a title, or hide what you don't want.</div>
    ${list.length
      ? html`<div class="nt-list">${list.map((e) => html`<div class="nt-row ${e.hidden ? "hid" : ""}">
          <div class="nt-date"><div class="strong">${parseDate(e.date).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</div><div class="muted small-t">${when(e.date)}</div></div>
          <div class="nt-main">
            <div class="strong">${e.title}${e.edited ? html` <span class="muted small-t">(edited)</span>` : ""}</div>
            ${e.note && html`<div class="muted small-t">${e.note}</div>`}
          </div>
          <span class="pill ${KINDS[e.kind].level === "no" ? "sell" : ""}">${KINDS[e.kind].label}</span>
          <div class="actions">
            <button class="icon-btn" aria-label="Edit" onClick=${() => setEdit({ ev: e })}><${Icon} name="edit" size=${16} /></button>
            ${e.auto
              ? html`<button class="icon-btn" aria-label=${e.hidden ? "Show again" : "Hide"} title=${e.hidden ? "Show again" : "Hide"} onClick=${() => setHidden(e, !e.hidden)}><${Icon} name=${e.hidden ? "eye" : "x"} size=${16} /></button>`
              : html`<button class="icon-btn" aria-label="Delete" onClick=${() => remove(e)}><${Icon} name="trash" size=${16} /></button>`}
          </div>
        </div>`)}</div>`
      : html`<div class="muted">Nothing in the next 6 months.</div>`}
    ${hiddenN > 0 && html`<div style="margin-top:10px"><button class="btn small" onClick=${() => setShowHidden(!showHidden)}>${showHidden ? "Hide hidden days" : `Show hidden days (${hiddenN})`}</button></div>`}
    ${edit && html`<${EventModal} ev=${edit.ev} onClose=${() => setEdit(null)} />`}
  <//>`;
}

function EventModal({ ev, onClose }) {
  const isNew = !ev;
  const auto = ev && ev.auto;
  const def = auto ? autoEvents(Number(ev.date.slice(0, 4))).find((a) => a.key === ev.key) : null;
  const [f, setF] = useState({ date: ev ? ev.date : todayStr(), title: ev ? ev.title : "No-trade — ", note: ev ? ev.note : "" });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(f.date) && f.title.trim().length > 0;
  const save = () => {
    mutate((x) => {
      if (isNew) x.plan.ev_custom.push({ id: uid(), date: f.date, title: f.title.trim(), note: f.note.trim() });
      else if (!auto) Object.assign(x.plan.ev_custom.find((c) => c.id === ev.id), { date: f.date, title: f.title.trim(), note: f.note.trim() });
      else {
        const o = { ...(x.plan.ev_over[ev.key] || {}) };
        const title = f.title.trim(), note = f.note.trim();
        if (title !== def.title) o.title = title; else delete o.title;
        if (note !== def.note) o.note = note; else delete o.note;
        if (!o.hidden && !o.title && !o.note) delete x.plan.ev_over[ev.key];
        else x.plan.ev_over[ev.key] = o;
      }
    });
    toast(isNew ? "Day added" : "Day updated");
    onClose();
  };
  const reset = () => {
    mutate((x) => {
      const o = { ...(x.plan.ev_over[ev.key] || {}) };
      delete o.title; delete o.note;
      if (!o.hidden) delete x.plan.ev_over[ev.key];
      else x.plan.ev_over[ev.key] = o;
    });
    toast("Reset to default");
    onClose();
  };
  return html`<${Modal} title=${isNew ? "Add no-trade day" : "Edit day"} onClose=${onClose} small=${true}>
    <div class="stack">
      <${Field} label="Date" hint=${auto ? "Official date — add a new day instead to change the date." : ""}><input class="input" type="date" value=${f.date} disabled=${auto} onInput=${(e) => set({ date: e.target.value })} /><//>
      <${Field} label="Title"><input class="input" placeholder="e.g. No-trade — CPI" value=${f.title} onInput=${(e) => set({ title: e.target.value })} /><//>
      <${Field} label="Note"><input class="input" placeholder="Optional" value=${f.note} onInput=${(e) => set({ note: e.target.value })} /><//>
    </div>
    <div class="row between gap" style="margin-top:18px">
      <div>${auto && ev.edited && html`<button class="btn" onClick=${reset}>Reset to default</button>`}</div>
      <div class="row gap"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!valid} onClick=${save}>${isNew ? "Add" : "Save"}</button></div>
    </div>
  <//>`;
}

function TierModal({ id, onClose }) {
  const s = useStore();
  const plan = s.data.plan;
  const existing = id ? plan.tiers.find((t) => t.id === id) : null;
  const cur = baseCurrency();
  const start = plan.start_balance;
  const [f, setF] = useState(() => ({
    target: existing ? String(existing.target) : "", tmode: "amount", tpct: "",
    runit: existing && existing.risk != null ? "$" : "%",
    rval: existing ? (existing.risk != null ? String(existing.risk) : existing.risk_pct != null ? String(existing.risk_pct) : "") : "",
    label: existing?.label || "", note: existing?.note || "",
  }));
  const set = (p) => setF((x) => ({ ...x, ...p }));
  // objectif : montant direct, ou % de croissance par rapport au point de départ
  const target = f.tmode === "pct" ? (String(f.tpct).trim() === "" ? 0 : round2(start * (1 + num(f.tpct) / 100))) : num(f.target);
  const setTmode = (m) => {
    if (m === f.tmode) return;
    if (m === "pct") set({ tmode: m, tpct: target > 0 && start > 0 ? pctStr(((target - start) / start) * 100) : "" });
    else set({ tmode: m, target: target > 0 ? String(target) : "" });
  };
  // risque par trade : montant, ou % du compte du palier (vide = % par défaut du plan)
  const rnum = String(f.rval).trim() === "" ? null : num(f.rval);
  const riskAmt = rnum == null ? round2((target * plan.risk_pct) / 100) : f.runit === "%" ? round2((target * rnum) / 100) : rnum;
  const riskPct = target > 0 ? (riskAmt / target) * 100 : 0;
  const valid = target > 0 && (rnum == null || rnum >= 0);
  const save = () => {
    const row = { target, risk: rnum != null && f.runit === "$" ? rnum : null, risk_pct: rnum != null && f.runit === "%" ? rnum : null, label: f.label.trim(), note: f.note.trim() };
    mutate((x) => {
      if (existing) Object.assign(x.plan.tiers.find((t) => t.id === id), row);
      else x.plan.tiers.push({ id: uid(), done: false, date: "", ...row });
    });
    toast(existing ? "Milestone updated" : "Milestone added");
    onClose();
  };
  return html`<${Modal} title=${existing ? "Edit milestone" : "Add milestone"} onClose=${onClose} small=${true}>
    <div class="stack">
      <div class="field"><span class="field-label">Target account</span>
        <div class="row gap-s">
          <${Segmented} value=${f.tmode} options=${[{ value: "amount", label: cur }, { value: "pct", label: "% growth" }]} onChange=${setTmode} />
          ${f.tmode === "amount"
            ? html`<input class="input" style="flex:1" inputmode="decimal" placeholder="e.g. 20000" value=${f.target} onInput=${(e) => set({ target: e.target.value })} />`
            : html`<input class="input" style="flex:1" inputmode="decimal" placeholder="e.g. 33" value=${f.tpct} onInput=${(e) => set({ tpct: e.target.value })} />`}
        </div>
        <span class="hint">${f.tmode === "pct" ? `Growth over your starting point of ${money(start, 0)}${target > 0 ? " = " + money(target, 0) : ""}` : target > 0 && start > 0 ? `${target >= start ? "+" : ""}${pctStr(((target - start) / start) * 100)}% vs your starting point of ${money(start, 0)}` : ""}</span>
      </div>
      <div class="field"><span class="field-label">Max risk per trade</span>
        <div class="row gap-s">
          <${Segmented} value=${f.runit} options=${[{ value: "%", label: "% of account" }, { value: "$", label: cur }]} onChange=${(v) => set({ runit: v })} />
          <input class="input" style="flex:1" inputmode="decimal" placeholder=${f.runit === "%" ? `${plan.risk_pct} (plan default)` : target > 0 ? String(round2((target * plan.risk_pct) / 100)) : "auto"} value=${f.rval} onInput=${(e) => set({ rval: e.target.value })} />
        </div>
        <span class="hint">${target > 0 ? `= ${money(riskAmt, 0)} per trade (${pctStr(riskPct)}% of ${money(target, 0)})` : "Enter a target first"}${rnum == null ? ` · empty = plan default ${plan.risk_pct}%` : ""}</span>
      </div>
      <${Field} label="Title"><input class="input" placeholder="e.g. First milestone" value=${f.label} onInput=${(e) => set({ label: e.target.value })} /><//>
      <${Field} label="Note"><input class="input" placeholder="Optional" value=${f.note} onInput=${(e) => set({ note: e.target.value })} /><//>
    </div>
    <div class="row end gap" style="margin-top:18px"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!valid} onClick=${save}>${existing ? "Save" : "Add"}</button></div>
  <//>`;
}
function PlanSettings({ onClose }) {
  const s = useStore();
  const d = s.data;
  const plan = d.plan;
  const [f, setF] = useState({ risk_pct: String(plan.risk_pct), start_balance: String(plan.start_balance), source: plan.source, manual_balance: String(plan.manual_balance) });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const cur = baseCurrency();
  const sources = [{ value: "none", label: "No balance — I tick milestones myself" }, ...logNames(d).map((n) => ({ value: n, label: n === "Main" ? "Main (all linked logs)" : n })), { value: "manual", label: "Manual (I type my balance)" }];
  const track = f.source !== "none";
  return html`<${Modal} title="Plan settings" onClose=${onClose} small=${true}>
    <div class="stack">
      <${Field} label="Risk per trade (% of the milestone account)" hint="Default max risk of each milestone. You can still set a custom amount per milestone."><input class="input" inputmode="decimal" value=${f.risk_pct} onInput=${(e) => set({ risk_pct: e.target.value })} /><//>
      <${Field} label="Balance source" hint=${track ? "Balance = starting balance + total P&L of the log you pick." : "The plan only follows the milestones you tick. No account balance is shown."}><${Select} value=${f.source} options=${sources} onChange=${(v) => set({ source: v })} /><//>
      <${Field} label=${`Starting point (${cur})`} hint="Where your plan begins. Its max risk uses the risk % above."><input class="input" inputmode="decimal" value=${f.start_balance} onInput=${(e) => set({ start_balance: e.target.value })} /><//>
      ${f.source === "manual" && html`<${Field} label=${`Current balance (${cur})`}><input class="input" inputmode="decimal" value=${f.manual_balance} onInput=${(e) => set({ manual_balance: e.target.value })} /><//>`}
    </div>
    <div class="row end gap" style="margin-top:18px"><button class="btn" onClick=${onClose}>Cancel</button>
      <button class="btn primary" onClick=${() => {
        mutate((x) => {
          x.plan.risk_pct = num(f.risk_pct, 5) || 5;
          x.plan.start_balance = num(f.start_balance, 0);
          x.plan.source = f.source;
          x.plan.source_set = true;
          x.plan.manual_balance = num(f.manual_balance, x.plan.start_balance);
        });
        toast("Plan updated");
        onClose();
      }}>Save</button></div>
  <//>`;
}
