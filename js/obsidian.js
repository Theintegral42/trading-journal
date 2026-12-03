// Import d'un coffre Obsidian (dossier ou .zip) : notes .md, dossiers, tags, images et pièces jointes.
import { stash } from "./attach.js";
import { mutate, store } from "./store.js";
import { uid } from "./plan.js";

const SKIP_DIR = /^(\.obsidian|\.trash|\.git|\.stfolder|node_modules)(\/|$)/i;
const ATT_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg|pdf|docx?|xlsx?|pptx?|csv|txt|zip|mp3|mp4|mov|wav|m4a)$/i;
const sep = " / ";

// ---------- lecture d'un .zip (sans bibliothèque) ----------
async function inflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open .zip files — pick the vault folder instead.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function readZip(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This file is not a valid .zip");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const cmtLen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + cmtLen;
    if (name.endsWith("/") || /^__MACOSX\//.test(name)) continue;
    const base = name.split("/").pop();
    if (base.startsWith("._")) continue;
    if (dv.getUint32(off, true) !== 0x04034b50) continue;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const lazy = {
      name: base,
      path: name,
      lastModified: file.lastModified,
      get size() { return csize; },
      async read() {
        const raw = buf.subarray(start, start + csize);
        if (method === 0) return raw;
        if (method === 8) return inflateRaw(raw);
        throw new Error("Unsupported zip compression for " + name);
      },
    };
    void flags;
    out.push(lazy);
  }
  return out;
}

// ---------- collecte ----------
const readText = async (e) => (e.read ? new TextDecoder().decode(await e.read()) : e.text());
const readBlob = async (e) => (e.read ? new Blob([await e.read()]) : e);

// files : FileList / tableau de File ; renvoie [{ path, name, ref }]
export async function collect(files) {
  const list = [...files];
  let entries = [];
  const zips = list.filter((f) => /\.zip$/i.test(f.name));
  if (zips.length === 1 && list.length === 1) {
    entries = (await readZip(zips[0])).map((z) => ({ path: z.path, name: z.name, ref: z, mtime: z.lastModified }));
  } else {
    entries = list.map((f) => ({ path: f.webkitRelativePath || f.name, name: f.name, ref: f, mtime: f.lastModified }));
  }
  entries = entries.map((e) => ({ ...e, path: e.path.replace(/\\/g, "/") }));
  // retire le dossier racine commun (nom du coffre)
  if (entries.length && entries.every((e) => e.path.includes("/"))) {
    const first = entries[0].path.split("/")[0];
    if (entries.every((e) => e.path.split("/")[0] === first)) entries = entries.map((e) => ({ ...e, path: e.path.slice(first.length + 1) }));
  }
  return entries.filter((e) => e.path && !SKIP_DIR.test(e.path) && !e.path.split("/").some((s) => s.startsWith(".") && s !== "." && s !== ".."));
}

export function summarize(entries) {
  const md = entries.filter((e) => /\.md$/i.test(e.path));
  const att = entries.filter((e) => ATT_EXT.test(e.path));
  const folders = new Set(md.map((e) => e.path.split("/").slice(0, -1).join(sep)).filter(Boolean));
  return { md, att, folders: folders.size };
}

// ---------- conversion ----------
const norm = (p) => {
  const out = [];
  for (const s of p.split("/")) {
    if (s === "." || s === "") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return out.join("/");
};
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
  if (!m) return { body: text, tags: [] };
  const tags = [];
  const block = m[1];
  const inl = block.match(/^tags?:\s*\[(.*)\]\s*$/im);
  if (inl) inl[1].split(",").forEach((t) => tags.push(t));
  else {
    const one = block.match(/^tags?:\s*([^\n[]+)$/im);
    if (one && one[1].trim()) one[1].split(/[,\s]+/).forEach((t) => tags.push(t));
    const lst = block.match(/^tags?:\s*\n((?:\s*-\s*.+\n?)+)/im);
    if (lst) lst[1].split("\n").forEach((l) => tags.push(l.replace(/^\s*-\s*/, "")));
  }
  return { body: text.slice(m[0].length), tags: tags.map((t) => t.trim().replace(/^#/, "").replace(/["']/g, "").replace(/\s+/g, "-")).filter(Boolean) };
}

// Prépare la liste des notes à importer + les fichiers référencés.
export async function plan(entries, { prefix = "Obsidian", skipExisting = true } = {}, onProgress = () => {}) {
  const byPath = new Map();
  const byName = new Map();
  for (const e of entries) {
    if (!ATT_EXT.test(e.path) && !/\.md$/i.test(e.path)) continue;
    byPath.set(e.path.toLowerCase(), e);
    const n = e.name.toLowerCase();
    if (!byName.has(n)) byName.set(n, e);
  }
  const find = (target, dir) => {
    const t = safeDecode(target).trim().replace(/^\.?\//, "");
    const tries = [norm(dir ? dir + "/" + t : t), norm(t)];
    for (const k of tries) { const e = byPath.get(k.toLowerCase()); if (e) return e; }
    return byName.get(t.split("/").pop().toLowerCase()) || null;
  };
  const used = new Map(); // path -> entry
  const notes = [];
  const existing = new Set(store.data.notes.map((n) => (n.folder + "|" + n.title).toLowerCase()));
  const mds = entries.filter((e) => /\.md$/i.test(e.path));
  let skipped = 0;
  for (let i = 0; i < mds.length; i++) {
    const e = mds[i];
    onProgress(`Reading notes ${i + 1}/${mds.length}`);
    const dirParts = e.path.split("/").slice(0, -1);
    const dir = dirParts.join("/");
    const folder = [prefix.trim(), ...dirParts].filter(Boolean).join(sep) || "General";
    const title = e.name.replace(/\.md$/i, "");
    if (skipExisting && existing.has((folder + "|" + title).toLowerCase())) { skipped++; continue; }
    let text = (await readText(e.ref)).replace(/\r\n/g, "\n");
    const fm = frontmatter(text);
    text = fm.body.replace(/%%[\s\S]*?%%/g, "");
    const refs = [];
    const att = (target, label, width, asEmbed) => {
      const f = find(target, dir);
      if (!f || !ATT_EXT.test(f.path)) return null;
      used.set(f.path, f);
      refs.push(f.path);
      const isImg = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(f.name);
      const key = `att:{{${f.path}}}`;
      if (isImg && asEmbed) return `![${(label || "").replace(/[\]|]/g, "")}${width ? "|" + width : ""}](${key})`;
      return `[${label || f.name}](${key})`;
    };
    // ![[fichier|300]] / ![[Note]]
    text = text.replace(/!\[\[([^\]\n]+)\]\]/g, (all, inner) => {
      const [target0, extra] = inner.split("|");
      const target = target0.split("#")[0];
      if (/\.md$/i.test(target) || !/\.[A-Za-z0-9]{2,5}$/.test(target)) return `[[${target.replace(/\.md$/i, "")}]]`;
      const width = extra && /^\d+$/.test(extra.trim()) ? extra.trim() : "";
      return att(target, width ? "" : extra && !/^\d+(x\d+)?$/.test(extra.trim()) ? extra.trim() : "", width, true) || all;
    });
    // ![alt](chemin/relatif.png) et [texte](fichier.pdf)
    text = text.replace(/(!?)\[([^\]\n]*)\]\(([^)\n]+)\)/g, (all, bang, label, href) => {
      const h = href.trim().replace(/^<|>$/g, "").split(/\s+"/)[0];
      if (/^(https?:|mailto:|att:|#|data:)/i.test(h)) return all;
      const lm = label.match(/^(.*)\|(\d{2,4})$/);
      return att(h, lm ? lm[1] : label, lm ? lm[2] : "", !!bang) || all;
    });
    if (fm.tags.length) text = fm.tags.map((t) => "#" + t).join(" ") + "\n\n" + text.replace(/^\n+/, "");
    notes.push({ title, folder, body: text.trim() + "\n", created: e.mtime || Date.now(), updated: e.mtime || Date.now(), refs });
  }
  return { notes, files: [...used.values()], skipped };
}

// Écrit tout dans les données. Renvoie un résumé.
export async function run(p, onProgress = () => {}) {
  const idOf = new Map(); // path -> id
  const metas = {};
  const failed = [];
  let n = 0;
  for (const f of p.files) {
    onProgress(`Importing files ${++n}/${p.files.length}`);
    try {
      const blob = await readBlob(f.ref);
      const file = new File([blob], f.name, { type: blob.type || "", lastModified: f.mtime || Date.now() });
      const { id, meta } = await stash(file, f.name);
      idOf.set(f.path, id);
      metas[id] = meta;
    } catch (e) {
      failed.push(`${f.name}: ${e.message}`);
    }
  }
  const now = Date.now();
  const notes = p.notes.map((nt) => ({
    id: uid(),
    title: nt.title,
    folder: nt.folder,
    created: nt.created || now,
    updated: nt.updated || now,
    body: nt.body.replace(/att:\{\{([^}]*)\}\}/g, (all, path) => (idOf.has(path) ? "att:" + idOf.get(path) : all)),
  }));
  mutate((d) => {
    Object.assign(d.attachments, metas);
    d.notes.push(...notes);
    const folders = new Set(d.note_folders);
    notes.forEach((x) => folders.add(x.folder));
    d.note_folders = [...folders];
  });
  const { flushUploads } = await import("./attach.js");
  flushUploads();
  return { notes: notes.length, files: Object.keys(metas).length, failed };
}
