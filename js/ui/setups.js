import { html, useState } from "../lib/preact-htm.js";
import { useStore, mutate } from "../store.js";
import { combineLogs, groupStats, isRuleTitle } from "../data.js";
import { money, fmtR, renderMarkdown } from "../util.js";
import { Icon, Card, Modal, Field, TextArea, confirmDialog, toast } from "./components.js";

function RulesCard() {
  const s = useStore();
  const rules = s.data.trading_rules;
  const [text, setText] = useState("");
  const add = (title) => {
    const t = text.trim();
    if (!t) return;
    mutate((dd) => dd.trading_rules.push(title ? "# " + t : t));
    setText("");
  };
  const edit = (i, v) => mutate((dd) => {
    const t = v.trim();
    if (!t) dd.trading_rules.splice(i, 1);
    else dd.trading_rules[i] = isRuleTitle(dd.trading_rules[i]) ? "# " + t : t;
  });
  const move = (i, dir) => mutate((dd) => { const a = dd.trading_rules, j = i + dir; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; });
  let n = 0;
  const nums = rules.map((r) => (isRuleTitle(r) ? (n = 0) : ++n));
  const count = rules.filter((r) => !isRuleTitle(r)).length;
  return html`<${Card} title="Trading rules" actions=${html`<span class="muted small-t">${count} rule${count === 1 ? "" : "s"}</span>`}>
    <div class="rules">
      ${rules.map((r, i) => {
        const title = isRuleTitle(r);
        return html`<div class="rule ${title ? "title" : ""}" key=${i + ":" + r}>
          <span class="rule-n">${title ? "" : nums[i]}</span>
          <input class="input" value=${title ? r.slice(2) : r} aria-label=${title ? "Title " + r.slice(2) : "Rule " + nums[i]} onChange=${(e) => edit(i, e.target.value)} />
          <button class="icon-btn" aria-label="Move up" disabled=${i === 0} onClick=${() => move(i, -1)}><${Icon} name="up" size=${16} /></button>
          <button class="icon-btn" aria-label="Move down" disabled=${i === rules.length - 1} onClick=${() => move(i, 1)}><${Icon} name="down" size=${16} /></button>
          <button class="icon-btn" aria-label="Delete" onClick=${() => edit(i, "")}><${Icon} name="trash" size=${16} /></button>
        </div>`;
      })}
      ${!rules.length && html`<div class="muted">No rules yet. Add a title to group them (e.g. Risk, Entries, Psychology), then write the rules under it.</div>`}
    </div>
    <div class="row gap wrap" style="margin-top:12px">
      <input class="input" style="flex:1 1 240px" placeholder="Type a rule or a title, then choose below" value=${text} onInput=${(e) => setText(e.target.value)} onKeyDown=${(e) => e.key === "Enter" && add(false)} />
      <button class="btn primary" disabled=${!text.trim()} onClick=${() => add(false)}><${Icon} name="plus" size=${16} />Add rule</button>
      <button class="btn" disabled=${!text.trim()} onClick=${() => add(true)}><${Icon} name="plus" size=${16} />Add title</button>
    </div>
  <//>`;
}
const tone = (v) => (v > 0 ? "pos" : v < 0 ? "neg" : "");
const Label = ({ children }) => html`<div class="field-label blue">${children}</div>`;
const setupOf = (r) => String(r.Setup || "").trim();

export function SetupsView() {
  const s = useStore();
  const d = s.data;
  const [editing, setEditing] = useState(null);
  const [modal, setModal] = useState(null); // { mode: "new" } | { mode: "rename", name }

  const rows = combineLogs(d, Object.keys(d.trade_logs));
  const stats = Object.fromEntries(groupStats(rows, setupOf).map((g) => [g.key, g]));
  const used = new Set(rows.map(setupOf).filter(Boolean));
  const names = [...new Set([...d.setup_options, ...Object.keys(d.setup_notes), ...used])];
  const setNote = (name, key, val) => mutate((dd) => ((dd.setup_notes[name] ??= {})[key] = val));

  const remove = async (name) => {
    if (await confirmDialog({ title: `Delete "${name}"`, message: "This setup and its conditions will be removed from your list.", confirmText: "Delete", danger: true })) {
      mutate((dd) => {
        dd.setup_options = dd.setup_options.filter((x) => x !== name);
        delete dd.setup_notes[name];
      });
      if (editing === name) setEditing(null);
    }
  };

  return html`<div class="page">
    <div class="page-head">
      <div><h1>Setups</h1><div class="muted">Your trading rules and the conditions of each setup</div></div>
      <div class="row gap wrap"><button class="btn primary" onClick=${() => setModal({ mode: "new" })}><${Icon} name="plus" size=${16} />New setup</button></div>
    </div>
    <div class="setup-rules"><${RulesCard} /></div>
    <div class="setup-grid">
      ${names.map((name) => {
        const pb = d.setup_notes[name] || {};
        const st = stats[name];
        const isEd = editing === name;
        const inList = d.setup_options.includes(name);
        return html`<${Card} key=${name} title=${name} class="setup-card"
          actions=${html`${isEd && html`<button class="btn small ghost" onClick=${() => setModal({ mode: "rename", name })}><${Icon} name="edit" size=${14} />Rename</button>`}
            ${isEd && !used.has(name) && html`<button class="btn small danger-ghost" aria-label="Delete setup" onClick=${() => remove(name)}><${Icon} name="trash" size=${14} /></button>`}
            <button class="btn small ${isEd ? "primary" : "ghost"}" onClick=${() => setEditing(isEd ? null : name)}>${isEd ? "Done" : "Edit"}</button>`}>
          ${isEd
            ? html`<div class="stack">
                <div class="cond-box"><div class="cond-head"><${Icon} name="check" size=${15} />Conditions</div><${TextArea} value=${pb.conditions || ""} minRows=${6} placeholder=${"One condition per line, e.g.\n- Price sweeps the Asia low\n- Displacement back above the range\n- FVG left behind"} onInput=${(v) => setNote(name, "conditions", v)} /></div>
                <div><${Label}>Notes (management, invalidation, mistakes to avoid)<//><${TextArea} value=${pb.notes || ""} minRows=${3} onInput=${(v) => setNote(name, "notes", v)} /></div>
                <div class="muted small-t">Markdown supported: - lists, **bold**, # titles</div>
              </div>`
            : html`<div class="stack">
                ${(pb.conditions || "").trim()
                  ? html`<div class="cond-box"><div class="cond-head"><${Icon} name="check" size=${15} />Conditions</div><div class="md" dangerouslySetInnerHTML=${{ __html: renderMarkdown(pb.conditions) }}></div></div>`
                  : html`<div class="cond-box blank"><div class="cond-head"><${Icon} name="check" size=${15} />Conditions</div><div class="muted">No conditions written yet. <button class="link" onClick=${() => setEditing(name)}>Add them</button></div></div>`}
                ${(pb.notes || "").trim() && html`<div class="notes-box"><${Label}>Notes<//><div class="md" dangerouslySetInnerHTML=${{ __html: renderMarkdown(pb.notes) }}></div></div>`}
              </div>`}
          <div class="setup-stats">
            ${st
              ? html`<span class="pill">${st.trades} trade${st.trades === 1 ? "" : "s"}</span><span class="pill">${st.wr.toFixed(0)}% win</span><span class="pill ${tone(st.pnl)}">${money(st.pnl, 0, true)}</span><span class="pill ${tone(st.r)}">${fmtR(st.r / st.trades, true)} avg</span>`
              : html`<span class="muted small-t">${used.has(name) ? "Open trades only so far" : "No trades with this setup yet"}</span>`}
            ${!inList && html`<span class="pill">not in your Setup list</span>`}
          </div>
        <//>`;
      })}
    </div>
    ${modal && html`<${SetupModal} modal=${modal} names=${names} onClose=${() => setModal(null)} onDone=${(n) => (setEditing(n), setModal(null))} />`}
  </div>`;
}

function SetupModal({ modal, names, onClose, onDone }) {
  const renaming = modal.mode === "rename";
  const old = modal.name;
  const [name, setName] = useState(renaming ? old : "");
  const n = name.trim();
  const taken = names.some((x) => x.toLowerCase() === n.toLowerCase() && x !== old);
  const save = () => {
    if (!n || taken) return;
    mutate((dd) => {
      if (!renaming) {
        dd.setup_options.push(n);
        dd.setup_notes[n] ??= { conditions: "", notes: "" };
      } else if (n !== old) {
        dd.setup_options = dd.setup_options.map((x) => (x === old ? n : x));
        if (dd.setup_notes[old]) { dd.setup_notes[n] = dd.setup_notes[old]; delete dd.setup_notes[old]; }
        for (const list of Object.values(dd.trade_logs)) for (const r of list) if (setupOf(r) === old) r.Setup = n;
      }
    });
    toast(renaming ? "Setup renamed" : "Setup added");
    onDone(n);
  };
  return html`<${Modal} title=${renaming ? `Rename "${old}"` : "New setup"} onClose=${onClose} small=${true}>
    <${Field} label="Name" hint=${renaming ? "Also updates every trade that uses this setup" : "It will also appear in the Setup choices when you add a trade"}><input class="input" autofocus value=${name} onInput=${(e) => setName(e.target.value)} onKeyDown=${(e) => e.key === "Enter" && save()} /><//>
    ${taken && html`<div class="neg small-t" style="margin-top:6px">This setup already exists.</div>`}
    <div class="row end gap" style="margin-top:18px"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!n || taken} onClick=${save}>${renaming ? "Rename" : "Add"}</button></div>
  <//>`;
}