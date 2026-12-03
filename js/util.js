export const pad = (n) => String(n).padStart(2, "0");
export const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => fmtDate(new Date());

export function parseDate(s) {
  const [y, m, d] = String(s).slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}

// Clé de semaine ISO (ex. 2026-W48) — identique à la logique Python d'origine.
export function weekKey(s) {
  const date = parseDate(s);
  const target = new Date(date.valueOf());
  const dayNr = (date.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNr + 3); // jeudi de la semaine
  const year = target.getFullYear();
  const firstThursday = new Date(year, 0, 4);
  const ftDay = (firstThursday.getDay() + 6) % 7;
  firstThursday.setDate(firstThursday.getDate() - ftDay + 3);
  const week = 1 + Math.round((target - firstThursday) / 604800000);
  return `${year}-W${pad(week)}`;
}

export function num(v, def = 0) {
  if (v === null || v === undefined || v === "") return def;
  const x = typeof v === "number" ? v : parseFloat(String(v).replace(",", "."));
  return Number.isFinite(x) ? x : def;
}

export const round2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;

// ---------- devise d'affichage globale ----------
// Les données de trading sont saisies dans une devise de base (USD par défaut). money() les convertit
// automatiquement vers la devise choisie (USD / CAD). `factor` est calculé par le store (voir applyDisplay).
let DISP = { cur: "USD", base: "USD", factor: 1 };
export function setDisplay(cur, base, factor) {
  DISP = { cur, base, factor: factor > 0 ? factor : 1 };
}
export const displayCurrency = () => DISP.cur;
export const baseCurrency = () => DISP.base;
export const displayFactor = () => DISP.factor;
export const displaySymbol = () => (DISP.cur === "CAD" ? "C$" : "$");

// Formatage brut, sans conversion.
export function moneyRaw(n, dec = 0, sign = false) {
  const v = Number(n) || 0;
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const prefix = v < 0 ? "-" : sign && v > 0 ? "+" : "";
  return `${prefix}$${s}`;
}

// Montant de trading (devise de base) affiché dans la devise choisie.
export function money(n, dec = 0, sign = false) {
  const s = moneyRaw((Number(n) || 0) * DISP.factor, dec, sign);
  return DISP.cur === "CAD" ? s.replace("$", "C$") : s;
}

// Montant abrégé pour les petites cellules : 1830 -> +1.8k
export function compactMoney(n) {
  const v = (Number(n) || 0) * DISP.factor;
  const a = Math.abs(v);
  const s = a >= 1000 ? (a / 1000).toFixed(a >= 10000 ? 0 : 1) + "k" : String(Math.round(a));
  return (v < 0 ? "-" : v > 0 ? "+" : "") + s;
}

export function fmtR(n, sign = false) {
  const v = Number(n) || 0;
  return `${v > 0 && sign ? "+" : ""}${v.toFixed(2)}R`;
}

export function debounce(fn, ms) {
  let t;
  const wrapped = (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  wrapped.flush = (...a) => {
    clearTimeout(t);
    fn(...a);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}

export function downloadFile(name, text, mime = "application/json") {
  const blob = new Blob([text], { type: mime + ";charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

export function readFileBuffer(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(file);
  });
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function imgSrc(b64) {
  if (!b64) return "";
  if (b64.startsWith("data:")) return b64;
  let mime = "image/png";
  if (b64.startsWith("/9j/")) mime = "image/jpeg";
  else if (b64.startsWith("R0lGOD")) mime = "image/gif";
  else if (b64.startsWith("UklGR")) mime = "image/webp";
  return `data:${mime};base64,${b64}`;
}

// Réduit/compresse une image et renvoie du base64 sans préfixe.
export async function imageToB64(file, maxW = 1800) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxW / bmp.width);
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bmp, 0, 0, w, h);
  let url = file.type === "image/png" && file.size < 350000 ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.86);
  return url.split(",")[1];
}

// Rendu markdown (sûr : tout est échappé avant) pour les notes : titres, listes imbriquées, cases à cocher, tableaux,
// citations / encadrés (callouts Obsidian), blocs de code, images et pièces jointes (att:ID), liens [[note]], #tags.
export function renderMarkdown(src) {
  const lines = String(src || "").replace(/\r/g, "").split("\n");
  const inline = (raw) => {
    let t = escapeHtml(raw);
    const codes = [];
    t = t.replace(/`([^`]+)`/g, (_, c) => (codes.push(c), `\u0000${codes.length - 1}\u0000`));
    t = t
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>")
      .replace(/==([^=\s][^=]*)==/g, "<mark>$1</mark>");
    t = t.replace(/!\[([^\]]*)\]\(att:([A-Za-z0-9_-]+)\)/g, (_, alt, id) => {
      const m = alt.match(/^(.*)\|(\d{2,4})$/);
      return `<img class="md-img" data-att="${id}" alt="${m ? m[1] : alt}"${m ? ` style="max-width:${m[2]}px"` : ""} />`;
    });
    t = t.replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img class="md-img" src="$2" alt="$1" referrerpolicy="no-referrer" />');
    t = t.replace(/\[([^\]]+)\]\(att:([A-Za-z0-9_-]+)\)/g, '<a href="#" class="md-att" data-att="$2">$1</a>');
    t = t.replace(/\[([^\]]+)\]\((https?:[^)\s]+|mailto:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    t = t.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, name, alias) => `<a href="#" class="md-wiki" data-note="${name.trim()}">${(alias || name).trim()}</a>`);
    // #tags : seulement dans le texte, jamais dans les attributs des balises
    t = t.split(/(<[^>]*>)/).map((seg, i) => (i % 2 ? seg : seg.replace(/(^|\s)#(?=[\p{L}\d_/-]*\p{L})([\p{L}\d_][\p{L}\d_/-]*)/gu, '$1<span class="md-tag">#$2</span>'))).join("");
    return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  };  const out = [];
  let stack = []; // listes ouvertes : { indent, tag }
  const closeLists = () => { while (stack.length) out.push(`</li></${stack.pop().tag}>`); };
  const indentOf = (s) => s.match(/^[ \t]*/)[0].replace(/\t/g, "    ").length;
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes("-");
  const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    let m;
    if ((m = line.match(/^\s*```(.*)$/))) { // bloc de code
      closeLists();
      const buf = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i]);
      out.push(`<pre class="md-code"><code>${escapeHtml(buf.join("\n"))}</code></pre>`);
    } else if (isRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) { // tableau
      closeLists();
      const head = cells(line);
      const al = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "left"));
      i++;
      const body = [];
      while (i + 1 < lines.length && isRow(lines[i + 1])) body.push(cells(lines[++i]));
      out.push(`<div class="md-table"><table><thead><tr>${head.map((c, k) => `<th style="text-align:${al[k] || "left"}">${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${head.map((_, k) => `<td style="text-align:${al[k] || "left"}">${inline(r[k] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (/^\s*>/.test(line)) { // citation / callout
      closeLists();
      const buf = [line.replace(/^\s*>\s?/, "")];
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1])) buf.push(lines[++i].replace(/^\s*>\s?/, ""));
      const c = buf[0].match(/^\[!(\w+)\][+-]?\s*(.*)$/);
      if (c) out.push(`<div class="md-callout ${c[1].toLowerCase()}"><div class="md-callout-t">${inline(c[2] || c[1][0].toUpperCase() + c[1].slice(1))}</div>${renderMarkdown(buf.slice(1).join("\n"))}</div>`);
      else out.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
    } else if ((m = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/)) && !/^\s*[-*]{3,}\s*$/.test(line)) { // liste (imbriquée)
      const n = indentOf(m[1]);
      const tag = /\d/.test(m[2]) ? "ol" : "ul";
      let body = m[3];
      let task = "";
      const tk = body.match(/^\[([ xX])\]\s+(.*)$/);
      if (tk) { task = `<input type="checkbox" disabled${tk[1] !== " " ? " checked" : ""} /> `; body = tk[2]; }
      const top = stack[stack.length - 1];
      if (!top || n > top.indent) { out.push(`<${tag}>`); stack.push({ indent: n, tag }); }
      else {
        while (stack.length > 1 && stack[stack.length - 1].indent > n) out.push(`</li></${stack.pop().tag}>`);
        const t2 = stack[stack.length - 1];
        if (t2.tag !== tag) { out.push(`</li></${t2.tag}><${tag}>`); t2.tag = tag; } else out.push("</li>");
      }
      out.push(`<li${task ? ' class="task"' : ""}>${task}${inline(body)}`);
    } else if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      closeLists();
      const lv = Math.min(m[1].length + 1, 6);
      out.push(`<h${lv}>${inline(m[2])}</h${lv}>`);
    } else if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      closeLists();
      out.push("<hr/>");
    } else if (line.trim() === "") {
      closeLists();
      out.push("<div class='md-gap'></div>");
    } else {
      closeLists();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeLists();
  return out.join("");
}
// Parser CSV minimal (guillemets, séparateur , ou ;)
export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/)[0] || "";
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (c !== "\r") cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  const clean = rows.filter((r) => r.some((x) => String(x).trim() !== ""));
  if (!clean.length) return [];
  const head = clean[0].map((h) => h.trim());
  return clean.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

export function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Impossible de charger " + src));
    document.head.appendChild(s);
  });
}
