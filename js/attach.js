// Pièces jointes des notes (images, PDF, documents…).
// - Le fichier est gardé sur cet appareil (IndexedDB) et envoyé dans le dossier d'application OneDrive (attachments/).
// - Seules ses infos (nom, type, taille) sont dans le JSON principal : la synchronisation reste légère.
// - Un appareil qui n'a pas encore le fichier le télécharge à la première utilisation.
import * as cloud from "./cloud.js";
import { idbGet, idbSet } from "./idb.js";
import { store, mutate, hooks } from "./store.js";

export const MAX_BYTES = 60 * 1024 * 1024;
const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
const MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif", txt: "text/plain", csv: "text/csv", md: "text/markdown", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", zip: "application/zip", mp3: "audio/mpeg", mp4: "video/mp4" };

export const isImageName = (name, type = "") => type.startsWith("image/") || IMG_EXT.test(name);
export const newId = () => Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 8);
export const mimeOf = (file) => file.type || MIME[(file.name.split(".").pop() || "").toLowerCase()] || "application/octet-stream";
const keyOf = (id) => "att:" + id;
const safe = (name) => String(name).replace(/[^\w.\-]+/g, "_").slice(-80);
const remotePath = (id, meta) => `attachments/${id}_${safe(meta?.name || "file")}`;

// Réduit les grosses images (captures d'écran) sans toucher aux petites.
async function shrink(file) {
  const type = mimeOf(file);
  if (!type.startsWith("image/") || /gif|svg/.test(type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const MAXW = 2400;
    if (bmp.width <= MAXW && file.size <= 1.2 * 1024 * 1024) return file;
    const scale = Math.min(1, MAXW / bmp.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const png = type === "image/png" && file.size < 600 * 1024;
    const blob = await new Promise((r) => canvas.toBlob(r, png ? "image/png" : "image/jpeg", 0.88));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, png ? ".png" : ".jpg"), { type: png ? "image/png" : "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

// Enregistre le fichier sur l'appareil. Renvoie { id, meta } ; les infos sont à ajouter aux données avec commit().
export async function stash(file, name = file.name) {
  if (file.size > MAX_BYTES) throw new Error(`"${name}" is larger than ${MAX_BYTES / 1024 / 1024} MB`);
  const f = await shrink(file);
  const id = newId();
  const type = mimeOf(f);
  await idbSet(keyOf(id), new Blob([f], { type }));
  const pend = (await idbGet("att_pending")) || [];
  pend.push(id);
  await idbSet("att_pending", pend);
  return { id, meta: { name, type, size: f.size, added: Date.now() } };
}

export function commit(entries) {
  mutate((d) => {
    for (const { id, meta } of entries) d.attachments[id] = meta;
  });
  flushUploads();
}

export async function addFile(file, name) {
  const e = await stash(file, name);
  commit([e]);
  return { id: e.id, ...e.meta };
}

// ---------- envoi vers OneDrive ----------
let flushing = false;
export async function flushUploads() {
  if (flushing || !store.sync.account) return;
  flushing = true;
  try {
    let pend = (await idbGet("att_pending")) || [];
    for (const id of [...pend]) {
      const meta = store.data.attachments[id];
      const blob = await idbGet(keyOf(id));
      if (!blob) { pend = pend.filter((x) => x !== id); continue; }
      if (!meta) continue; // infos pas encore enregistrées : on retente plus tard
      try {
        await cloud.api.putBlob(remotePath(id, meta), blob);
        pend = pend.filter((x) => x !== id);
        await idbSet("att_pending", pend);
      } catch (e) {
        if (e instanceof cloud.AuthRequired || e instanceof cloud.Offline) break;
        console.warn("Upload", id, e);
      }
    }
    await idbSet("att_pending", pend);
  } finally {
    flushing = false;
  }
}
hooks.afterSync.push(() => flushUploads());

// ---------- lecture ----------
const urls = new Map();
const loading = new Map();

export function getBlob(id) {
  if (loading.has(id)) return loading.get(id);
  const p = (async () => {
    const meta = store.data.attachments[id];
    let blob = await idbGet(keyOf(id));
    if (!blob && store.sync.account && meta) {
      try {
        const b = await cloud.api.getBlob(remotePath(id, meta));
        if (b) {
          blob = new Blob([b], { type: meta.type || b.type });
          await idbSet(keyOf(id), blob);
        }
      } catch (e) {
        console.warn("Download", id, e);
      }
    }
    return blob || null;
  })();
  loading.set(id, p);
  p.finally(() => loading.delete(id));
  return p;
}

export async function getUrl(id) {
  if (urls.has(id)) return urls.get(id);
  const b = await getBlob(id);
  if (!b) return null;
  const u = URL.createObjectURL(b);
  urls.set(id, u);
  return u;
}

export function download(url, name) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
