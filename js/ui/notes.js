import { html, useState, useRef, useMemo, useEffect } from "../lib/preact-htm.js";
import { useStore, mutate } from "../store.js";
import { uid } from "../plan.js";
import { addFile, isImageName, fmtSize, getUrl, download } from "../attach.js";
import * as obsidian from "../obsidian.js";
import { Icon, Modal, Field, Select, Segmented, Empty, toast, confirmDialog } from "./components.js";
import { Md, openAttachment, Lightbox } from "./md.js";

const SEP = " / ";
const ALL = "__all__";
const TAG_RE = /(^|\s)#(?=[\p{L}\d_/-]*\p{L})([\p{L}\d_][\p{L}\d_/-]*)/gu;

// ---------- modèles de notes ----------
const TEMPLATES = {
  "Cycle analysis": [
    "# Cycle analysis — ",
    "",
    "#cycle",
    "",
    "## Context",
    "- Market / asset:",
    "- Timeframe:",
    "- Date of analysis:",
    "",
    "## Cycle structure",
    "| Cycle | Length | Last low | Next window | Status |",
    "|---|---|---|---|---|",
    "| Short | | | | |",
    "| Intermediate | | | | |",
    "| Long | | | | |",
    "",
    "## Current phase",
    "- [ ] Accumulation",
    "- [ ] Markup",
    "- [ ] Distribution",
    "- [ ] Markdown",
    "",
    "## Key levels",
    "- Support:",
    "- Resistance:",
    "- Invalidation:",
    "",
    "## Scenarios",
    "> [!tip] Bullish",
    "> Trigger, target, probability…",
    "",
    "> [!warning] Bearish",
    "> Trigger, target, probability…",
    "",
    "## Charts",
    "Paste your screenshots here (Ctrl+V).",
    "",
    "## Conclusion / plan",
    "",
  ].join("\n"),
  "Trade review": ["# Trade review — ", "", "#review", "", "## Setup", "- Instrument:", "- Direction:", "- Entry / Stop / Target:", "", "## What happened", "", "## What I did well", "- ", "", "## What to improve", "- ", "", "## Screenshot", "", ""].join("\n"),
  "Weekly review": ["# Weekly review — ", "", "#weekly", "", "## Results", "- P&L:", "- Win rate:", "", "## Best decision", "", "## Worst decision", "", "## Plan for next week", "- [ ] ", "", ""].join("\n"),
  "Market study": ["# Study — ", "", "#study", "", "## Idea", "", "## Evidence", "- ", "", "## Documents", "", "## Conclusion", "", ""].join("\n"),
};

// ---------- aides ----------
const normFolder = (s) => String(s).split("/").map((x) => x.trim()).filter(Boolean).join(SEP);
const inFolder = (nf, f) => nf === f || nf.startsWith(f + SEP);
const last = (f) => f.split(SEP).pop();
const depthOf = (f) => f.split(SEP).length - 1;
const attIds = (body) => [...new Set([...body.matchAll(/\(att:([A-Za-z0-9_-]+)\)/g)].map((m) => m[1]))];
const snippet = (b) => b.replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[\[([^\]|]+)[^\]]*\]\]/g, "$1").replace(/[#>*`|_=~-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 110);
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function allFolders(d) {
  const set = new Set();
  const add = (f) => {
    const parts = f.split(SEP);
    for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join(SEP));
  };
  d.note_folders.forEach(add);
  d.notes.forEach((n) => add(n.folder));
  set.add("General");
  return [...set].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

let memo = { sel: null, folder: ALL, edit: false };

export function NotesView() {
  const s = useStore();
  const d = s.data;
  const [sel, _setSel] = useState(memo.sel);
  const [folder, _setFolder] = useState(memo.folder);
  const [edit, _setEdit] = useState(memo.edit);
  const [q, setQ] = useState("");
  const [modal, setModal] = useState(null);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [mobileNote, setMobileNote] = useState(false);
  const setSel = (v) => ((memo.sel = v), _setSel(v));
  const setFolder = (v) => ((memo.folder = v), _setFolder(v));
  const setEdit = (v) => ((memo.edit = v), _setEdit(v));

  const folders = useMemo(() => allFolders(d), [d.notes, d.note_folders]);
  const note = d.notes.find((n) => n.id === sel) || null;

  const tags = useMemo(() => {
    const m = new Map();
    for (const n of d.notes) for (const t of new Set([...n.body.matchAll(TAG_RE)].map((x) => x[2].toLowerCase()))) m.set(t, (m.get(t) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 24);
  }, [d.notes]);

  const needle = q.trim().toLowerCase();
  const list = useMemo(() => {
    let r = d.notes;
    if (folder !== ALL) r = r.filter((n) => inFolder(n.folder, folder));
    if (needle) r = r.filter((n) => (n.title + "\n" + n.body + "\n" + n.folder).toLowerCase().includes(needle));
    return [...r].sort((a, b) => b.updated - a.updated);
  }, [d.notes, folder, needle]);

  const counts = useMemo(() => {
    const c = {};
    for (const f of folders) c[f] = d.notes.filter((n) => inFolder(n.folder, f)).length;
    return c;
  }, [folders, d.notes]);

  const visibleFolders = folders.filter((f) => {
    const parts = f.split(SEP);
    for (let i = 1; i < parts.length; i++) if (collapsed.has(parts.slice(0, i).join(SEP))) return false;
    return true;
  });

  const patch = (id, p) => mutate((x) => { const n = x.notes.find((y) => y.id === id); if (n) Object.assign(n, p, { updated: Date.now() }); });

  const newNote = (title = "", body = "") => {
    const id = uid();
    const f = folder !== ALL ? folder : "General";
    mutate((x) => { x.notes.push({ id, title, folder: f, body, created: Date.now(), updated: Date.now() }); if (!x.note_folders.includes(f)) x.note_folders.push(f); });
    setSel(id); setEdit(true); setMobileNote(true);
    return id;
  };
  const openByTitle = (name) => {
    const k = name.trim().toLowerCase();
    const n = d.notes.find((x) => x.title.toLowerCase() === k) || d.notes.find((x) => x.title.toLowerCase().includes(k));
    if (n) { setSel(n.id); setEdit(false); setMobileNote(true); }
    else newNote(name.trim());
  };
  const removeNote = async (n) => {
    if (!(await confirmDialog({ title: `Delete "${n.title || "Untitled"}"`, message: "This note will be deleted. Its attached files stay in your storage.", confirmText: "Delete", danger: true }))) return;
    mutate((x) => { x.notes = x.notes.filter((y) => y.id !== n.id); });
    setSel(null); setMobileNote(false);
  };
  const delFolder = async (f) => {
    const cnt = counts[f] || 0;
    if (!(await confirmDialog({ title: `Delete folder "${f}"`, message: cnt ? `The ${cnt} note(s) inside will be moved to "General".` : "This empty folder will be removed.", confirmText: "Delete folder", danger: true }))) return;
    mutate((x) => {
      x.notes.forEach((n) => { if (inFolder(n.folder, f)) n.folder = "General"; });
      x.note_folders = x.note_folders.filter((y) => !inFolder(y, f));
      if (!x.note_folders.includes("General")) x.note_folders.push("General");
    });
    setFolder(ALL);
  };

  return html`<div class="page notes-page">
    <div class="page-head">
      <div><h1>Notes</h1><div class="muted">${d.notes.length} note${d.notes.length === 1 ? "" : "s"} · documents, screenshots, cycle analyses</div></div>
      <div class="row gap wrap">
        <button class="btn" onClick=${() => setModal({ t: "import" })}><${Icon} name="upload" size=${16} />Import Obsidian</button>
        <button class="btn" onClick=${() => setModal({ t: "folder", mode: "new", parent: folder !== ALL ? folder : "" })}><${Icon} name="folder" size=${16} />New folder</button>
        <button class="btn primary" onClick=${() => newNote()}><${Icon} name="plus" size=${16} />New note</button>
      </div>
    </div>
    <div class="notes-grid ${mobileNote ? "show-note" : ""}">
      <aside class="notes-side">
        <div class="search-box"><${Icon} name="search" size=${15} /><input class="input" placeholder="Search notes…" value=${q} onInput=${(e) => setQ(e.target.value)} />${q && html`<button class="icon-btn small" onClick=${() => setQ("")}><${Icon} name="x" size=${14} /></button>`}</div>
        ${tags.length > 0 && html`<div class="tag-row">${tags.map(([t, c]) => html`<button class="chip ${needle === "#" + t ? "active" : ""}" onClick=${() => setQ(needle === "#" + t ? "" : "#" + t)}>#${t} <span class="muted">${c}</span></button>`)}</div>`}
        <div class="folder-tree">
          <button class="folder-item ${folder === ALL ? "active" : ""}" onClick=${() => setFolder(ALL)}><${Icon} name="notes" size=${15} /><span>All notes</span><em>${d.notes.length}</em></button>
          ${visibleFolders.map((f) => {
            const hasKids = folders.some((x) => x.startsWith(f + SEP));
            return html`<div class="folder-row ${folder === f ? "active" : ""}" style=${{ paddingLeft: 6 + depthOf(f) * 14 + "px" }}>
              <button class="fold-toggle ${hasKids ? "" : "ghost"}" onClick=${() => hasKids && setCollapsed((c) => { const n = new Set(c); n.has(f) ? n.delete(f) : n.add(f); return n; })}>${hasKids ? html`<${Icon} name=${collapsed.has(f) ? "right" : "down"} size=${13} />` : ""}</button>
              <button class="folder-item" onClick=${() => setFolder(f)}><${Icon} name="folder" size=${15} /><span>${last(f)}</span><em>${counts[f] || 0}</em></button>
            </div>`;
          })}
        </div>
        ${folder !== ALL && html`<div class="row gap-s folder-actions">
          <button class="btn small ghost" onClick=${() => setModal({ t: "folder", mode: "rename", current: folder })}><${Icon} name="edit" size=${13} />Rename</button>
          <button class="btn small ghost" onClick=${() => setModal({ t: "folder", mode: "new", parent: folder })}><${Icon} name="plus" size=${13} />Subfolder</button>
          ${folder !== "General" && html`<button class="btn small danger-ghost" onClick=${() => delFolder(folder)}><${Icon} name="trash" size=${13} /></button>`}
        </div>`}
        <div class="note-list">
          ${list.length === 0 && html`<div class="muted small-t" style="padding:14px 6px">${needle ? "No note matches your search." : "No note here yet."}</div>`}
          ${list.slice(0, 300).map((n) => html`<button class="note-card ${n.id === sel ? "active" : ""}" onClick=${() => { setSel(n.id); setEdit(false); setMobileNote(true); }}>
            <div class="nc-title">${n.title || "Untitled"}</div>
            <div class="nc-snip">${snippet(n.body) || html`<span class="muted">Empty note</span>`}</div>
            <div class="nc-meta"><span>${fmtDate(n.updated)}</span>${folder === ALL || needle ? html`<span class="nc-folder">${n.folder}</span>` : ""}${attIds(n.body).length ? html`<span><${Icon} name="clip" size=${12} />${attIds(n.body).length}</span>` : ""}</div>
          </button>`)}
          ${list.length > 300 && html`<div class="muted small-t" style="padding:10px 6px">Showing the 300 most recent — refine your search.</div>`}
        </div>
      </aside>
      <section class="notes-main">
        ${note
          ? html`<${Editor} key=${note.id} note=${note} folders=${folders} edit=${edit} setEdit=${setEdit} patch=${patch} onDelete=${removeNote} onWiki=${openByTitle} onBack=${() => setMobileNote(false)} />`
          : html`<div class="card"><div class="card-body"><${Empty} icon="notes" title="Select or create a note">Paste screenshots, attach PDFs and documents, write cycle analyses — or import your Obsidian vault.<//><div class="row center gap wrap" style="margin-top:6px"><button class="btn primary" onClick=${() => newNote()}><${Icon} name="plus" size=${16} />New note</button><button class="btn" onClick=${() => newNote("Cycle analysis", TEMPLATES["Cycle analysis"])}>New cycle analysis</button><button class="btn" onClick=${() => setModal({ t: "import" })}><${Icon} name="upload" size=${16} />Import Obsidian</button></div></div></div>`}
      </section>
    </div>
    ${modal?.t === "folder" && html`<${FolderModal} ...${modal} folders=${folders} onClose=${() => setModal(null)} onDone=${(f) => { setFolder(f); setModal(null); }} />`}
    ${modal?.t === "import" && html`<${ImportModal} onClose=${() => setModal(null)} onDone=${() => { setFolder(ALL); }} />`}
  </div>`;
}

// ---------- éditeur ----------
function Editor({ note, folders, edit, setEdit, patch, onDelete, onWiki, onBack }) {
  const d = useStore().data;
  const ta = useRef(null);
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(0);
  const [drag, setDrag] = useState(false);
  const [viewer, setViewer] = useState(null);
  const ids = attIds(note.body);
  const body = note.body;

  const setBody = (v) => patch(note.id, { body: v });
  const insert = (text, { select } = {}) => {
    const el = ta.current;
    const a = el ? el.selectionStart : body.length;
    const b = el ? el.selectionEnd : body.length;
    const pre = body.slice(0, a);
    const needNl = pre && !pre.endsWith("\n") && /^\n/.test(text) === false && text.startsWith("![") ? "\n" : "";
    setBody(pre + needNl + text + body.slice(b));
    setTimeout(() => { if (ta.current) { const p = a + needNl.length + (select ?? text.length); ta.current.focus(); ta.current.setSelectionRange(p, p); } }, 0);
  };
  const wrap = (l, r = l, ph = "text") => {
    const el = ta.current;
    const a = el.selectionStart, b = el.selectionEnd;
    const mid = body.slice(a, b) || ph;
    setBody(body.slice(0, a) + l + mid + r + body.slice(b));
    setTimeout(() => { ta.current.focus(); ta.current.setSelectionRange(a + l.length, a + l.length + mid.length); }, 0);
  };
  const linePrefix = (p) => {
    const el = ta.current;
    const a = el.selectionStart;
    const start = body.lastIndexOf("\n", a - 1) + 1;
    setBody(body.slice(0, start) + p + body.slice(start));
    setTimeout(() => { ta.current.focus(); ta.current.setSelectionRange(a + p.length, a + p.length); }, 0);
  };

  const addFiles = async (files) => {
    const arr = [...files];
    if (!arr.length) return;
    setBusy((n) => n + arr.length);
    let text = "";
    for (const f of arr) {
      try {
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "").replace(/^(\d{8})(\d{6})$/, "$1-$2");
        const name = /^image\.\w+$/i.test(f.name) || !f.name ? `Pasted image ${stamp}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}` : f.name;
        const att = await addFile(f, name);
        text += isImageName(att.name, att.type) ? `![${att.name}](att:${att.id})\n` : `[${att.name}](att:${att.id})\n`;
      } catch (e) {
        toast(e.message || "Could not add file", "err");
      }
    }
    setBusy((n) => n - arr.length);
    if (text) { setEdit(true); insert(text); }
  };
  const onPaste = (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  };
  const onDrop = (e) => {
    setDrag(false);
    if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles(e.dataTransfer.files); }
  };
  const tpl = (name) => {
    const t = TEMPLATES[name];
    if (!body.trim()) { setBody(t); if (!note.title) patch(note.id, { title: name, body: t }); }
    else setBody(body.replace(/\s*$/, "\n\n") + t);
  };

  const tools = [
    ["H", "Heading", () => linePrefix("## ")],
    ["B", "Bold", () => wrap("**")],
    ["I", "Italic", () => wrap("*")],
    ["•", "Bullet list", () => linePrefix("- ")],
    ["☑", "Checklist", () => linePrefix("- [ ] ")],
    ["❝", "Quote", () => linePrefix("> ")],
    ["</>", "Code", () => wrap("`")],
    ["▦", "Table", () => insert("\n| Column | Column |\n|---|---|\n| | |\n")],
    ["[[]]", "Link to a note", () => wrap("[[", "]]", "Note title")],
  ];

  return html`<div class="card note-editor ${drag ? "dragging" : ""}" onDragOver=${(e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setDrag(true); } }} onDragLeave=${(e) => e.currentTarget === e.target && setDrag(false)} onDrop=${onDrop}>
    <div class="ne-head">
      <button class="icon-btn only-mobile" onClick=${onBack} aria-label="Back"><${Icon} name="left" /></button>
      <input class="ne-title" placeholder="Title" value=${note.title} onInput=${(e) => patch(note.id, { title: e.target.value })} />
      <${Segmented} size="sm" value=${edit ? "edit" : "view"} options=${[{ value: "view", label: "Preview" }, { value: "edit", label: "Edit" }]} onChange=${(v) => setEdit(v === "edit")} />
      <button class="icon-btn danger" onClick=${() => onDelete(note)} aria-label="Delete note"><${Icon} name="trash" size=${17} /></button>
    </div>
    <div class="ne-meta row gap wrap">
      <span class="row gap-s"><${Icon} name="folder" size=${14} /><${Select} class="mini" value=${note.folder} options=${folders} onChange=${(v) => patch(note.id, { folder: v })} /></span>
      <span class="muted small-t">Edited ${fmtDate(note.updated)}</span>
      ${busy > 0 && html`<span class="muted small-t">Adding file…</span>`}
    </div>
    ${edit && html`<div class="ne-tools">
      ${tools.map(([l, t, f]) => html`<button class="tool" title=${t} onClick=${f}>${l}</button>`)}
      <button class="tool wide" title="Photo or document" onClick=${() => fileRef.current.click()}><${Icon} name="clip" size=${15} />Attach</button>
      <${Select} class="mini tpl" value="" options=${[{ value: "", label: "Template…" }, ...Object.keys(TEMPLATES)]} onChange=${(v) => v && tpl(v)} />
      <input ref=${fileRef} type="file" multiple hidden onChange=${(e) => { addFiles(e.target.files); e.target.value = ""; }} />
    </div>`}
    ${edit
      ? html`<textarea ref=${ta} class="ne-text" spellcheck="true" placeholder="Write in markdown. Paste (Ctrl+V) or drop images and files directly here." value=${body} onInput=${(e) => setBody(e.target.value)} onPaste=${onPaste}></textarea>`
      : body.trim()
        ? html`<div class="ne-view"><${Md} text=${body} onWiki=${onWiki} /></div>`
        : html`<div class="ne-view muted">Empty note — press Edit to start writing.</div>`}
    ${ids.length > 0 && html`<div class="att-list">
      <div class="att-title"><${Icon} name="clip" size=${14} />Attachments (${ids.length})</div>
      <div class="att-grid">${ids.map((id) => html`<${AttChip} id=${id} meta=${d.attachments[id]} onView=${setViewer} />`)}</div>
    </div>`}
    ${viewer && html`<${Lightbox} url=${viewer.url} name=${viewer.name} onClose=${() => setViewer(null)} />`}
  </div>`;
}

function AttChip({ id, meta, onView }) {
  const [thumb, setThumb] = useState(null);
  const img = meta && isImageName(meta.name, meta.type);
  useEffect(() => { let on = true; if (img) getUrl(id).then((u) => on && setThumb(u)); return () => (on = false); }, [id]);
  if (!meta) return html`<div class="att-chip missing"><${Icon} name="alert" size=${16} /><span>Missing file</span></div>`;
  return html`<div class="att-chip">
    <button class="att-open" onClick=${() => openAttachment(id, onView)} title="Open">
      ${img && thumb ? html`<img src=${thumb} alt="" />` : html`<span class="att-ico"><${Icon} name=${img ? "image" : "file"} size=${18} /></span>`}
      <span class="att-name">${meta.name}<em>${fmtSize(meta.size)}</em></span>
    </button>
    <button class="icon-btn small" title="Download" onClick=${async () => { const u = await getUrl(id); u ? download(u, meta.name) : toast("File not available on this device yet", "err"); }}><${Icon} name="download" size=${14} /></button>
  </div>`;
}

// ---------- dossiers ----------
function FolderModal({ mode, current, parent, folders, onClose, onDone }) {
  const [name, setName] = useState(mode === "rename" ? current : parent ? parent + SEP : "");
  const n = normFolder(name);
  const taken = n !== current && folders.includes(n);
  const save = () => {
    if (!n || taken) return;
    mutate((d) => {
      if (mode === "new") { if (!d.note_folders.includes(n)) d.note_folders.push(n); }
      else if (n !== current) {
        const re = (f) => (inFolder(f, current) ? n + f.slice(current.length) : f);
        d.notes.forEach((x) => (x.folder = re(x.folder)));
        d.note_folders = [...new Set([...d.note_folders.map(re), n])];
      }
    });
    onDone(n);
  };
  return html`<${Modal} title=${mode === "new" ? "New folder" : "Rename folder"} onClose=${onClose} small=${true}>
    <${Field} label="Name" hint="Use / to nest folders, e.g. Cycles / BTC"><input class="input" autofocus value=${name} onInput=${(e) => setName(e.target.value)} onKeyDown=${(e) => e.key === "Enter" && save()} /><//>
    ${taken && html`<div class="neg small-t" style="margin-top:6px">This folder already exists.</div>`}
    <div class="row end gap" style="margin-top:18px"><button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${!n || taken} onClick=${save}>Save</button></div>
  <//>`;
}

// ---------- import Obsidian ----------
function ImportModal({ onClose, onDone }) {
  const [entries, setEntries] = useState(null);
  const [prefix, setPrefix] = useState("Obsidian");
  const [skip, setSkip] = useState(true);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");
  const dirRef = useRef(null);
  const zipRef = useRef(null);
  const sum = entries ? obsidian.summarize(entries) : null;

  const pick = async (files) => {
    if (!files.length) return;
    setErr(""); setStatus("Reading…"); setBusy(true);
    try {
      const e = await obsidian.collect(files);
      setEntries(e);
      if (!e.some((x) => /\.md$/i.test(x.path))) setErr("No markdown (.md) note found in this selection.");
    } catch (x) { setErr(x.message || String(x)); }
    setStatus(""); setBusy(false);
  };
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const p = await obsidian.plan(entries, { prefix, skipExisting: skip }, setStatus);
      const r = await obsidian.run(p, setStatus);
      setResult({ ...r, skipped: p.skipped });
      onDone();
    } catch (x) { setErr(x.message || String(x)); }
    setStatus(""); setBusy(false);
  };

  return html`<${Modal} title="Import from Obsidian" onClose=${busy ? undefined : onClose} wide=${false}>
    ${result
      ? html`<div class="import-done">
          <p><strong>${result.notes}</strong> note${result.notes === 1 ? "" : "s"} and <strong>${result.files}</strong> file${result.files === 1 ? "" : "s"} imported${result.skipped ? `, ${result.skipped} already there (skipped)` : ""}.</p>
          ${result.failed.length > 0 && html`<div class="neg small-t">${result.failed.length} file(s) could not be imported:<br />${result.failed.slice(0, 6).map((f) => html`${f}<br />`)}</div>`}
          <p class="muted small-t">Images and attachments are stored on this device and uploaded to your OneDrive in the background while you are signed in.</p>
          <div class="row end" style="margin-top:14px"><button class="btn primary" onClick=${onClose}>Done</button></div>
        </div>`
      : html`<div class="import-box">
          <p class="muted small-t" style="margin-top:0">Pick your vault <strong>folder</strong> (desktop) or a <strong>.zip</strong> of it (works everywhere). Folders become folders here, <code>![[image.png]]</code> become images, <code>[[links]]</code>, #tags and callouts are kept. Your vault is only read, never modified.</p>
          <div class="row gap wrap">
            <button class="btn" disabled=${busy} onClick=${() => dirRef.current.click()}><${Icon} name="folder" size=${16} />Choose vault folder</button>
            <button class="btn" disabled=${busy} onClick=${() => zipRef.current.click()}><${Icon} name="file" size=${16} />Choose .zip or .md files</button>
            <input ref=${dirRef} type="file" webkitdirectory directory multiple hidden onChange=${(e) => { pick(e.target.files); e.target.value = ""; }} />
            <input ref=${zipRef} type="file" accept=".zip,.md,image/*,.pdf" multiple hidden onChange=${(e) => { pick(e.target.files); e.target.value = ""; }} />
          </div>
          ${sum && html`<div class="import-sum">Found <strong>${sum.md.length}</strong> notes in <strong>${sum.folders}</strong> folder${sum.folders === 1 ? "" : "s"} and <strong>${sum.att.length}</strong> attachment file${sum.att.length === 1 ? "" : "s"} (only the ones used by your notes are imported).</div>`}
          ${sum && sum.md.length > 0 && html`<div class="row gap wrap" style="margin-top:12px">
            <div style="flex:1;min-width:200px"><${Field} label="Put everything inside folder" hint="Leave empty to keep the vault structure as is"><input class="input" value=${prefix} onInput=${(e) => setPrefix(e.target.value)} /><//></div>
          </div>
          <label class="check-row"><input type="checkbox" checked=${skip} onChange=${(e) => setSkip(e.target.checked)} /> Skip notes that already exist (same folder and title)</label>`}
          ${err && html`<div class="neg small-t" style="margin-top:10px">${err}</div>`}
          ${status && html`<div class="muted small-t" style="margin-top:10px">${status}</div>`}
          <div class="row end gap" style="margin-top:18px"><button class="btn" disabled=${busy} onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy || !sum || !sum.md.length} onClick=${go}>${busy ? "Importing…" : "Import"}</button></div>
        </div>`}
  <//>`;
}
