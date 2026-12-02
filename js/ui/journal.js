import { html, useState, useEffect } from "../lib/preact-htm.js";
import { store, useStore, mutate, setUI } from "../store.js";
import { composeNotes, journalFilled, legacyTemplate, ruleSections, JOURNAL_WIDGETS, defaultJournalWidgets, dayOf, normDirection, isOpen } from "../data.js";
import { todayStr, addDays, parseDate, weekKey, imgSrc, imageToB64, money, fmtR, renderMarkdown } from "../util.js";
import { Icon, Card, Modal, Segmented, TextArea, Empty, toast, confirmDialog } from "./components.js";
import { TradeForm, currentLog } from "./tradelog.js";
import { dayStatus } from "../events.js";

const stClass = (st) => (st.kind === "no" ? "nt" : st.off ? "off" : st.kind === "early" ? "half" : "");
const stIcon = { no: "alert", weekend: "moon", closed: "lock" };

function dateLabel(date) {
  return parseDate(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export function JournalView() {
  const s = useStore();
  const d = s.data;
  const today = todayStr();
  const date = s.ui.date || today;
  const isToday = date === today;
  const day = d.journals[date];
  const [editing, setEditing] = useState(false);
  const [viewImg, setViewImg] = useState(false);
  const [showTpl, setShowTpl] = useState(false);
  const [tform, setTform] = useState(null); // { log, index, row }
  const canEdit = isToday || editing;

  useEffect(() => setEditing(false), [date]);

  // Aujourd'hui : reprend l'image de news de la semaine si le jour n'en a pas encore
  useEffect(() => {
    if (!isToday) return;
    const wk = d.weekly_news[weekKey(date)];
    if (wk && !d.journals[date]?.news_image) mutate((dd) => ((dd.journals[date] ??= {}).news_image = wk));
  }, [date, isToday]);

  const saved = day?.fields || {};
  // sections du modèle + réponses déjà saisies pour des sections qui n'existent plus (jamais perdues)
  const known = d.journal_fields.map((f) => f.name);
  const extras = Object.keys(saved).filter((k) => !known.includes(k) && String(saved[k] || "").trim());
  const shown = [...d.journal_fields, ...extras.map((name) => ({ name, type: "text" }))];
  const typeOf = Object.fromEntries(shown.map((f) => [f.name, f.type]));
  const allSections = shown.map((f) => f.name);
  const groups = [];
  for (const f of shown) {
    const last = groups[groups.length - 1];
    if (f.type === "choice" && last?.choice) last.items.push(f);
    else groups.push({ choice: f.type === "choice", items: [f] });
  }
  const filled = journalFilled(day, allSections);

  const setField = (name, val) =>
    mutate((dd) => {
      const dy = (dd.journals[date] ??= {});
      dy.fields = { ...(dy.fields || {}), [name]: val };
      dy.notes = composeNotes(allSections, dy.fields);
    });
  const setEmotions = (val) => mutate((dd) => ((dd.journals[date] ??= {}).emotions = val));

  const addImage = async (file) => {
    try {
      const b64 = await imageToB64(file);
      mutate((dd) => {
        (dd.journals[date] ??= {}).news_image = b64;
        dd.weekly_news[weekKey(date)] = b64;
      });
      toast("Image added");
    } catch (e) {
      toast("Unable to read this image", "err");
    }
  };

  // Coller une capture d'écran (Ctrl+V)
  useEffect(() => {
    if (!canEdit) return;
    const onPaste = (e) => {
      const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
      if (item) {
        e.preventDefault();
        addImage(item.getAsFile());
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [canEdit, date]);

  const dayTrades = Object.entries(d.trade_logs).flatMap(([log, rows]) => rows.map((r, i) => ({ r, i })).filter((x) => dayOf(x.r) === date).map((x) => ({ ...x.r, log, _i: x.i })));
  const logPick = currentLog(s);
  const saveTrade = (row, log, index) => {
    mutate((dd) => {
      const list = (dd.trade_logs[log] ??= []);
      if (index == null) list.push(row);
      else list[index] = row;
    });
    toast(index == null ? "Trade added" : "Trade updated");
  };
  const delTrade = async (t) => {
    if (await confirmDialog({ title: "Delete trade", message: `This trade will be permanently removed from "${t.log}".`, confirmText: "Delete", danger: true }))
      mutate((dd) => dd.trade_logs[t.log].splice(t._i, 1));
  };
  const openToday = dayTrades.filter(isOpen).length;
  const dayPnl = dayTrades.reduce((a, r) => a + (isOpen(r) ? 0 : r.PnL || 0), 0);

  const dated = Object.keys(d.journals).sort().reverse().slice(0, 12);
  const strip = [...new Set([today, ...dated])].sort().reverse().slice(0, 10);

  const st = dayStatus(d.plan, date);
  const cls = stClass(st);
  const tradedOff = st.kind === "no" && dayTrades.length > 0;
  const img = day?.news_image;
  const hasFields = Object.keys(saved).length > 0;

  const Label = ({ children }) => html`<div class="field-label blue">${children}</div>`;

  // ---------- widgets (chaque encadré peut être ajouté, déplacé ou retiré) ----------
  const widgets = d.journal_widgets;
  const WTITLE = { news: "News", plan: "Daily plan", emotions: "Emotions / personal notes", rules: "My trading rules", setups: "Setups", trades: "Trades this day" };
  const WDEFAULT = { news: { w: 12 }, plan: { w: 7 }, emotions: { w: 12 }, rules: { w: 5 }, setups: { w: 7 }, trades: { w: 5 } };
  const WIDTHS = [[3, "1/4"], [4, "1/3"], [5, "5/12"], [6, "1/2"], [7, "7/12"], [8, "2/3"], [9, "3/4"], [10, "5/6"], [11, "11/12"], [12, "Full width"]];
  const HEIGHTS = [[0, "Auto"], [220, "Small"], [360, "Medium"], [520, "Large"], [720, "Extra large"]];
  const [custom, setCustom] = useState(false);
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null);
  const [live, setLive] = useState(null); // taille en cours de redimensionnement
  const [setupSel, setSetupSel] = useState("");
  const hidden = JOURNAL_WIDGETS.filter((id) => !widgets.some((x) => x.id === id));
  const place = (id, beforeId = null) =>
    mutate((dd) => {
      const L = dd.journal_widgets;
      const i0 = L.findIndex((x) => x.id === id);
      const item = i0 >= 0 ? L.splice(i0, 1)[0] : { id, ...WDEFAULT[id], h: null };
      const i = beforeId ? L.findIndex((x) => x.id === beforeId) : -1;
      if (i < 0) L.push(item);
      else L.splice(i, 0, item);
    });
  const nudge = (id, dir) =>
    mutate((dd) => {
      const L = dd.journal_widgets;
      const i = L.findIndex((x) => x.id === id), j = i + dir;
      if (i >= 0 && j >= 0 && j < L.length) [L[i], L[j]] = [L[j], L[i]];
    });
  const sizeOf = (id, patch) => mutate((dd) => { const x = dd.journal_widgets.find((y) => y.id === id); if (x) Object.assign(x, patch); });
  const removeWidget = (id) => mutate((dd) => (dd.journal_widgets = dd.journal_widgets.filter((x) => x.id !== id)));
  const resetLayout = () => mutate((dd) => (dd.journal_widgets = defaultJournalWidgets()));
  // redimensionner à la souris / au doigt : la largeur s'aligne sur les 12 colonnes, la hauteur est libre
  const startResize = (e, wd) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget.closest(".wg");
    const colW = (el.parentElement.clientWidth + 16) / 12;
    const sw = el.getBoundingClientRect().width, sh = el.querySelector(".wg-body").getBoundingClientRect().height;
    const sx = e.clientX, sy = e.clientY;
    let cur = { id: wd.id, w: wd.w, h: wd.h };
    const move = (ev) => {
      const w = Math.max(3, Math.min(12, Math.round((sw + ev.clientX - sx + 16) / colW)));
      const h = Math.abs(ev.clientY - sy) > 6 ? Math.max(120, Math.round(sh + ev.clientY - sy)) : wd.h;
      cur = { id: wd.id, w, h };
      setLive(cur);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLive(null);
      sizeOf(cur.id, { w: cur.w, h: cur.h });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // setups : le setup tradé ce jour-là est affiché en premier
  const setupNames = [...new Set([...d.setup_options, ...Object.keys(d.setup_notes || {})])];
  const tradedSetups = [...new Set(dayTrades.map((t) => t.Setup).filter(Boolean))];
  const curSetup = setupNames.includes(setupSel) ? setupSel : tradedSetups.find((n) => setupNames.includes(n)) || setupNames[0] || "";
  const spb = (d.setup_notes || {})[curSetup] || {};

  const W = {
    news: () => html`<${Card}
      title="News"
      actions=${canEdit &&
      html`<label class="btn small"><${Icon} name="upload" size=${14} />${img ? "Replace" : "Add image"}<input type="file" accept="image/*" hidden onChange=${(e) => e.target.files[0] && addImage(e.target.files[0])} /></label>
        ${img && html`<button class="btn small danger-ghost" onClick=${() => mutate((dd) => delete dd.journals[date].news_image)}><${Icon} name="trash" size=${14} /></button>`}`}
    >
      ${img
        ? html`<img class="news-img" src=${imgSrc(img)} alt="News" onClick=${() => setViewImg(true)} />`
        : html`<div class="dropzone"><${Icon} name="image" size=${28} /><div>${canEdit ? "Add a screenshot (or paste with Ctrl+V)" : "No image saved for this day"}</div></div>`}
    <//>`,

    plan: () => html`<${Card} title="Daily plan" actions=${html`<button class="btn small ghost" onClick=${() => setShowTpl(true)}><${Icon} name="edit" size=${14} />Template</button>`}>
      ${canEdit
        ? html`<div class="stack">
            ${groups.map((g) =>
              g.choice
                ? html`<div class="choices">${g.items.map((f) => html`<div><${Label}>${f.name}<//><${Segmented} value=${saved[f.name] || ""} options=${["", ...f.options].map((o) => ({ value: o, label: o || "—" }))} onChange=${(v) => setField(f.name, v)} /></div>`)}</div>`
                : html`<div><${Label}>${g.items[0].name}<//><${TextArea} value=${saved[g.items[0].name] || ""} minRows=${2} onInput=${(v) => setField(g.items[0].name, v)} /></div>`
            )}
          </div>`
        : hasFields
        ? html`<div class="stack">
            ${allSections
              .filter((sec) => String(saved[sec] || "").trim())
              .map(
                (sec) => html`<div><${Label}>${sec}<//>${typeOf[sec] === "choice"
                  ? html`<span class="pill ${String(saved[sec]).toLowerCase()}">${saved[sec]}</span>`
                  : html`<div class="readonly">${saved[sec]}</div>`}</div>`
              )}
            ${!allSections.some((sec) => String(saved[sec] || "").trim()) && html`<div class="muted">${st.off ? "No journal needed for this day." : "Nothing written for this day."}</div>`}
          </div>`
        : day?.notes
        ? html`<div class="readonly">${day.notes.split("\n").map((l) => (l.trim().endsWith(":") && l.trim().length < 40 ? html`<div class="blue strong">${l}</div>` : html`<div>${l || html`<br />`}</div>`))}</div>`
        : html`<div class="muted">${st.off ? "No trading this day — no journal needed. Press Edit if you still want to write something." : "No notes for this day. Press Edit to write one."}</div>`}
    <//>`,

    emotions: () => html`<${Card} title="Emotions / personal notes">
      ${canEdit
        ? html`<${TextArea} value=${day?.emotions || ""} minRows=${8} placeholder="Empty your head here..." onInput=${setEmotions} />`
        : html`<div class="readonly">${day?.emotions || html`<span class="muted">No personal notes.</span>`}</div>`}
    <//>`,

    rules: () => html`<${Card} title="My trading rules" actions=${html`<button class="btn small ghost" onClick=${() => (location.hash = "#/setups")}><${Icon} name="edit" size=${14} />${d.trading_rules.length ? "Edit" : "Add"}</button>`}>
      ${d.trading_rules.length
        ? html`<div class="stack">${ruleSections(d.trading_rules).map((sec) => html`<div>
            ${sec.title !== null && html`<div class="rules-title">${sec.title}</div>`}
            <ol class="rules-read">${sec.items.map((r) => html`<li>${r}</li>`)}</ol>
          </div>`)}</div>`
        : html`<div class="muted">No rules yet. Add them in the Setups page to see them here every day.</div>`}
    <//>`,

    setups: () => html`<${Card} title="Setups" actions=${html`<button class="btn small ghost" onClick=${() => (location.hash = "#/setups")}><${Icon} name="edit" size=${14} />Edit</button>`}>
      ${setupNames.length
        ? html`<div class="stack">
            <div class="chips tight">${setupNames.map((n) => html`<button class="chip ${n === curSetup ? "active" : ""}" onClick=${() => setSetupSel(n)}>${tradedSetups.includes(n) && html`<span class="dot green"></span>`}${n}</button>`)}</div>
            ${(spb.conditions || "").trim()
              ? html`<div class="cond-box"><div class="cond-head"><${Icon} name="check" size=${15} />${curSetup} · Conditions</div><div class="md" dangerouslySetInnerHTML=${{ __html: renderMarkdown(spb.conditions) }}></div></div>`
              : html`<div class="cond-box blank"><div class="cond-head"><${Icon} name="check" size=${15} />${curSetup} · Conditions</div><div class="muted">No conditions written yet. <button class="link" onClick=${() => (location.hash = "#/setups")}>Add them</button></div></div>`}
            ${(spb.notes || "").trim() && html`<div class="notes-box"><${Label}>Notes<//><div class="md" dangerouslySetInnerHTML=${{ __html: renderMarkdown(spb.notes) }}></div></div>`}
          </div>`
        : html`<div class="muted">No setups yet. Add them in the Setups page.</div>`}
    <//>`,

    trades: () => html`<${Card}
      title="Trades this day"
      actions=${html`${dayTrades.length > openToday && html`<span class="${dayPnl >= 0 ? "pos" : "neg"} strong">${money(dayPnl, 0, true)}</span>`}<button class="btn small primary" onClick=${() => setTform({ log: logPick, index: null })}><${Icon} name="plus" size=${14} />Add trade</button>`}
    >
      ${dayTrades.length
        ? html`<div class="mini-trades">${dayTrades.map(
            (t) => html`<div class="mini-trade"><div><div class="strong">${t.Symbole} · ${t.Setup || "—"} <span class="muted">${normDirection(t.Direction)}</span></div><div class="muted small-t">${t.log}${t.Note ? " · " + t.Note : ""}</div></div>
              <div class="row gap-s"><div class="right">${isOpen(t) ? html`<span class="pill open">Open</span>` : html`<div class="strong ${t.PnL >= 0 ? "pos" : "neg"}">${money(t.PnL, 0, true)}</div><div class="muted small-t">${fmtR(t.R, true)}</div>`}</div>
              <div class="mini-actions"><button class="icon-btn" aria-label="Edit trade" onClick=${() => setTform({ log: t.log, index: t._i, row: d.trade_logs[t.log][t._i] })}><${Icon} name="edit" size=${15} /></button><button class="icon-btn" aria-label="Delete trade" onClick=${() => delTrade(t)}><${Icon} name="trash" size=${15} /></button></div></div></div>`
          )}</div>`
        : html`<div class="muted">No trades logged for this day.</div>`}
    <//>`,
  };

  const items = widgets.map((wd) => {
    const id = wd.id;
    const eff = live && live.id === id ? live : wd;
    const hOpts = HEIGHTS.some(([v]) => v === (eff.h || 0)) ? HEIGHTS : [...HEIGHTS, [eff.h, eff.h + " px"]];
    return html`<div class="wg ${custom ? "cust" : ""} ${over === id ? "before" : ""} ${drag === id ? "dragging" : ""}" key=${id} style=${"grid-column: span " + eff.w}
      onDragOver=${(e) => { if (drag && drag !== id) { e.preventDefault(); e.stopPropagation(); setOver(id); } }}
      onDrop=${(e) => { e.preventDefault(); e.stopPropagation(); if (drag && drag !== id) place(drag, id); setDrag(null); setOver(null); }}>
      ${custom && html`<div class="wg-bar">
        <span class="wg-grip" draggable="true" title="Drag to move" onDragStart=${(e) => { e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "move"; const w = e.target.closest(".wg"); if (w) e.dataTransfer.setDragImage(w, 20, 20); setDrag(id); }} onDragEnd=${() => { setDrag(null); setOver(null); }}><${Icon} name="grip" size=${16} /></span>
        <strong>${WTITLE[id]}</strong>
        <select class="input mini" aria-label="Width" title="Width" value=${eff.w} onChange=${(e) => sizeOf(id, { w: Number(e.target.value) })}>${WIDTHS.map(([v, l]) => html`<option value=${v} selected=${v === eff.w}>${l}</option>`)}</select>
        <select class="input mini" aria-label="Height" title="Height" value=${eff.h || 0} onChange=${(e) => sizeOf(id, { h: Number(e.target.value) || null })}>${hOpts.map(([v, l]) => html`<option value=${v} selected=${v === (eff.h || 0)}>${l}</option>`)}</select>
        <button class="icon-btn" aria-label="Move earlier" title="Move earlier" onClick=${() => nudge(id, -1)}><${Icon} name="left" size=${16} /></button>
        <button class="icon-btn" aria-label="Move later" title="Move later" onClick=${() => nudge(id, 1)}><${Icon} name="right" size=${16} /></button>
        <button class="icon-btn" aria-label="Remove widget" title="Remove" onClick=${() => removeWidget(id)}><${Icon} name="x" size=${16} /></button>
      </div>`}
      <div class="wg-body" style=${eff.h ? "height:" + eff.h + "px" : ""}>${W[id]()}</div>
      ${custom && html`<span class="wg-resize" title="Drag to resize" onPointerDown=${(e) => startResize(e, wd)}></span>`}
    </div>`;
  });
  return html`<div class="page">
    <div class="page-head">
      <div>
        <h1>Journal</h1>
        <div class="muted row gap-s wrap">${dateLabel(date)}<span class="day-tag ${cls || "on"}">${st.kind ? st.label : "Trading day"}</span></div>
      </div>
      <div class="row gap wrap">
        <div class="row gap-s">
          <button class="icon-btn bordered" aria-label="Previous day" onClick=${() => setUI({ date: addDays(date, -1) })}><${Icon} name="left" /></button>
          <input type="date" class="input date ${cls || "on"}" value=${date} max=${today} onChange=${(e) => e.target.value && setUI({ date: e.target.value })} />
          <button class="icon-btn bordered" aria-label="Next day" disabled=${isToday} onClick=${() => setUI({ date: addDays(date, 1) })}><${Icon} name="right" /></button>
        </div>
        ${!isToday && html`<button class="btn" onClick=${() => setUI({ date: today })}>Today</button>`}
        ${!isToday && html`<button class="btn ${editing ? "primary" : ""}" onClick=${() => setEditing(!editing)}><${Icon} name=${editing ? "eye" : "edit"} size=${16} />${editing ? "View" : "Edit"}</button>`}
      </div>
    </div>

    <div class="day-strip">
      ${strip.map((dt) => {
        const dj = d.journals[dt];
        const ok = journalFilled(dj, [...d.journal_fields.map((f) => f.name), ...Object.keys(dj?.fields || {})]);
        const [y, m, dd] = dt.split("-");
        const ds = dayStatus(d.plan, dt);
        const dot = ok ? "green" : ds.kind === "no" ? "red" : ds.off ? "gray" : dt === today ? "amber" : "";
        return html`<button class="chip ${dt === date ? "active" : ""} ${stClass(ds) || "on"}" title=${ds.kind ? ds.label + (ds.title ? " — " + ds.title : "") : ""} onClick=${() => setUI({ date: dt })}>
          <span class="dot ${dot}"></span>${dt === today ? "Today" : `${dd}/${m}`}${ds.kind && ds.kind !== "early" && html`<span class="chip-tag">${ds.kind === "no" ? "No-trade" : ds.kind === "weekend" ? "Off" : "Closed"}</span>`}
        </button>`;
      })}
    </div>

    <div class="day-hero ${cls || "on"}">
      <div class="day-hero-ic"><${Icon} name=${st.kind === "no" || st.kind === "early" ? "alert" : st.kind === "weekend" ? "moon" : st.kind === "closed" ? "lock" : "logo"} size=${34} /></div>
      <div class="day-hero-tx">
        <div class="day-hero-k">${st.kind ? st.label : "Trading day"}</div>
        <div class="day-hero-t">${st.kind ? st.title : "Markets open"}</div>
        <div class="day-hero-s">${!st.kind ? (isToday ? "Markets are open — follow your plan." : "Markets were open this day.") : st.kind === "early" ? "Shortened session — trade with care." : st.kind === "weekend" ? (isToday ? "Rest day — nothing to trade today." : "Rest day — nothing to trade.") : st.kind === "closed" ? (isToday ? "Markets are closed today." : "Markets were closed this day.") : isToday ? "No trading today — stay flat." : "No trading planned this day."}</div>
      </div>
      <div class="day-hero-pills">
        ${tradedOff && html`<span class="day-hero-pill warn"><${Icon} name="alert" size=${14} />You logged trades on this day</span>`}
        ${dayTrades.length > 0 && html`<span class="day-hero-pill ${dayPnl >= 0 ? "pos" : "neg"}">${dayTrades.length} trade${dayTrades.length > 1 ? "s" : ""}${openToday ? ` (${openToday} open)` : ""}${openToday < dayTrades.length ? " · " + money(dayPnl, 0, true) : ""}</span>`}
        ${(isToday || st.off) && html`<span class="day-hero-pill ${filled ? "ok" : st.off ? "" : "warn"}"><${Icon} name=${filled ? "check" : st.off ? "moon" : "alert"} size=${14} />${filled ? "Journal filled" : st.off ? "No journal needed" : "Journal not filled yet"}</span>`}
      </div>
    </div>

    <div class="cust-bar">
      ${custom
        ? html`<span class="muted small-t">Drag the handle to move, the corner to resize, or use the menus and arrows.${hidden.length ? " Add a widget back:" : " All widgets are shown."}</span>
            ${hidden.map((id) => html`<button class="chip" onClick=${() => place(id)}><${Icon} name="plus" size=${13} />${WTITLE[id]}</button>`)}
            <button class="btn small ghost" onClick=${resetLayout}>Reset layout</button>
            <button class="btn small primary" onClick=${() => setCustom(false)}><${Icon} name="check" size=${14} />Done</button>`
        : html`<button class="btn small ghost" onClick=${() => setCustom(true)}><${Icon} name="settings" size=${14} />Customize layout</button>`}
    </div>

    <div class="journal-grid ${st.off && !dayTrades.length && !custom ? "is-off" : ""} ${custom ? "cust" : ""}"
      onDragOver=${(e) => { if (drag) e.preventDefault(); }}
      onDrop=${(e) => { e.preventDefault(); if (drag) place(drag, null); setDrag(null); setOver(null); }}>
      ${items}
      ${!widgets.length && html`<div class="jz-empty">${custom ? "No widgets. Add one from the bar above." : "All widgets are hidden. Use Customize layout to add some."}</div>`}
    </div>
    ${viewImg && html`<${Modal} title="News" wide=${true} onClose=${() => setViewImg(false)}><img class="full-img" src=${imgSrc(img)} alt="News" /><//>`}
    ${showTpl && html`<${TemplateEditor} onClose=${() => setShowTpl(false)} />`}
    ${tform && html`<${TradeForm} initial=${tform.row} date=${date} pickLog=${true} defaultLog=${tform.log} onClose=${() => setTform(null)} onSave=${(row, lg) => (saveTrade(row, tform.index == null ? lg : tform.log, tform.index), setTform(null))} />`}
  </div>`;
}

function TemplateEditor({ onClose }) {
  const s = useStore();
  const [rows, setRows] = useState(() => s.data.journal_fields.map((f, i) => ({ id: i, orig: f.name, name: f.name, type: f.type, options: (f.options || ["Yes", "No"]).join(", ") })));
  const [nid, setNid] = useState(1000);
  const upd = (id, patch) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const move = (i, dir) => setRows((rs) => { const a = [...rs], j = i + dir; if (j < 0 || j >= a.length) return rs; [a[i], a[j]] = [a[j], a[i]]; return a; });
  const del = (id) => setRows((rs) => rs.filter((r) => r.id !== id));
  const add = (type) => { setRows((rs) => [...rs, { id: nid, orig: null, name: "", type, options: "Yes, No" }]); setNid(nid + 1); };
  const parseOpts = (t) => [...new Set(String(t).split(",").map((x) => x.trim()).filter(Boolean))];
  const names = rows.map((r) => r.name.trim());
  const errors = rows.map((r, i) => (!names[i] ? "Give this section a name" : names.indexOf(names[i]) !== i ? "Two sections have the same name" : r.type === "choice" && parseOpts(r.options).length < 2 ? "Add at least 2 options, separated by commas" : ""));
  const bad = errors.some(Boolean) || !rows.length;
  const save = () => {
    const fields = rows.map((r) => (r.type === "choice" ? { name: r.name.trim(), type: "choice", options: parseOpts(r.options) } : { name: r.name.trim(), type: "text" }));
    const map = Object.fromEntries(rows.filter((r) => r.orig && r.orig !== r.name.trim()).map((r) => [r.orig, r.name.trim()]));
    mutate((dd) => {
      dd.journal_fields = fields;
      dd.journal_template = legacyTemplate(fields);
      if (!Object.keys(map).length) return;
      // une section renommée garde ses réponses passées
      for (const dy of Object.values(dd.journals)) {
        if (!dy.fields || !Object.keys(map).some((k) => k in dy.fields)) continue;
        const nf = {};
        for (const [k, v] of Object.entries(dy.fields)) if (!(k in map)) nf[k] = v;
        for (const [k, v] of Object.entries(dy.fields)) if (k in map) nf[map[k]] = v;
        dy.fields = nf;
        const keys = [...fields.map((f) => f.name), ...Object.keys(nf).filter((k) => !fields.some((f) => f.name === k) && String(nf[k] || "").trim())];
        dy.notes = composeNotes(keys, nf);
      }
    });
    toast("Template saved");
    onClose();
  };
  return html`<${Modal} title="Journal template" onClose=${onClose}>
    <p class="muted" style="margin-top:0">Build your daily plan. A <strong>Text</strong> section is a free text box; a <strong>Choice</strong> section lets you pick one answer (for example Bullish / Bearish / Neutral). Renaming a section keeps your past answers; deleting one hides it but never erases what you already wrote.</p>
    <div class="tpl-list">
      ${rows.map((r, i) => html`<div class="tpl-row" key=${r.id}>
        <div class="tpl-top">
          <input class="input" placeholder="Section name (e.g. Open directional)" value=${r.name} onInput=${(e) => upd(r.id, { name: e.target.value })} />
          <${Segmented} value=${r.type} options=${[{ value: "text", label: "Text" }, { value: "choice", label: "Choice" }]} onChange=${(v) => upd(r.id, { type: v })} />
          <button class="icon-btn" aria-label="Move up" disabled=${i === 0} onClick=${() => move(i, -1)}><${Icon} name="up" size=${16} /></button>
          <button class="icon-btn" aria-label="Move down" disabled=${i === rows.length - 1} onClick=${() => move(i, 1)}><${Icon} name="down" size=${16} /></button>
          <button class="icon-btn" aria-label="Delete section" onClick=${() => del(r.id)}><${Icon} name="trash" size=${16} /></button>
        </div>
        ${r.type === "choice" && html`<input class="input" placeholder="Options, separated by commas (e.g. Bullish, Bearish, Neutral)" value=${r.options} onInput=${(e) => upd(r.id, { options: e.target.value })} />
          <div class="chips tight">${parseOpts(r.options).map((o) => html`<span class="chip static">${o}</span>`)}</div>`}
        ${errors[i] && html`<div class="neg small-t">${errors[i]}</div>`}
      </div>`)}
    </div>
    <div class="row gap" style="margin:12px 0"><button class="btn small" onClick=${() => add("text")}><${Icon} name="plus" size=${14} />Text section</button><button class="btn small" onClick=${() => add("choice")}><${Icon} name="plus" size=${14} />Choice section</button></div>
    <div class="row end gap">
      <button class="btn" onClick=${onClose}>Cancel</button>
      <button class="btn primary" disabled=${bad} onClick=${save}>Save template</button>
    </div>
  <//>`;
}