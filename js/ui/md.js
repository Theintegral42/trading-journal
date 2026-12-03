// Affichage d'une note : markdown + images/pièces jointes chargées à la demande + visionneuse plein écran.
import { html, useEffect, useRef, useState } from "../lib/preact-htm.js";
import { store } from "../store.js";
import { renderMarkdown } from "../util.js";
import { getUrl, download, isImageName } from "../attach.js";
import { Icon, toast } from "./components.js";

export async function openAttachment(id, setViewer) {
  const meta = store.data.attachments[id];
  if (!meta) return toast("Attachment not found", "err");
  const url = await getUrl(id);
  if (!url) return toast("File not available on this device yet — open the app online with sync to fetch it.", "err");
  if (isImageName(meta.name, meta.type)) setViewer({ url, name: meta.name });
  else if (/pdf|text\/(plain|markdown)/.test(meta.type)) window.open(url, "_blank");
  else download(url, meta.name);
}

export function Lightbox({ url, name, onClose }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return html`<div class="lightbox" onClick=${onClose}>
    <img src=${url} alt=${name} onClick=${(e) => e.stopPropagation()} />
    <div class="lightbox-bar" onClick=${(e) => e.stopPropagation()}>
      <span>${name}</span>
      <button class="btn small" onClick=${() => download(url, name)}><${Icon} name="download" size=${14} />Download</button>
      <button class="btn small" onClick=${onClose}><${Icon} name="x" size=${14} />Close</button>
    </div>
  </div>`;
}

export function Md({ text, onWiki, class: cls = "" }) {
  const ref = useRef(null);
  const [viewer, setViewer] = useState(null);
  const htmlStr = renderMarkdown(text);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll("img[data-att]").forEach(async (img) => {
      if (img.dataset.done === "1" && img.getAttribute("src")) return;
      const url = await getUrl(img.dataset.att);
      if (!img.isConnected) return;
      if (url) { img.src = url; img.dataset.done = "1"; img.classList.remove("missing"); }
      else { img.classList.add("missing"); img.alt = "Image not available on this device yet"; }
    });
  });
  const onClick = (e) => {
    const img = e.target.closest?.("img[data-att]");
    if (img) return openAttachment(img.dataset.att, setViewer);
    const a = e.target.closest?.("a");
    if (!a) return;
    if (a.classList.contains("md-att")) { e.preventDefault(); openAttachment(a.dataset.att, setViewer); }
    else if (a.classList.contains("md-wiki")) { e.preventDefault(); onWiki?.(a.dataset.note); }
  };
  return html`<div>
    <div ref=${ref} class="md ${cls}" onClick=${onClick} dangerouslySetInnerHTML=${{ __html: htmlStr }}></div>
    ${viewer && html`<${Lightbox} url=${viewer.url} name=${viewer.name} onClose=${() => setViewer(null)} />`}
  </div>`;
}
