import DOMPurify from "dompurify";

const RASTER_DATA = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=\s]+$/i;
const BLOCKED_IMAGE = "data-blocked-note-image";

function externalImage(src: string): boolean {
  try {
    const url = new URL(src);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

/** Keep request-causing markup out of notes until the reader allows external images. */
function createNotesPurifier(loadExternalImages: boolean) {
  const purifier = DOMPurify(window);
  purifier.addHook("afterSanitizeAttributes", (node) => {
    node.removeAttribute(BLOCKED_IMAGE);
    if (node.tagName === "A" || node.tagName === "AREA") {
      node.setAttribute("rel", "noreferrer noopener");
    }
    if (node.tagName !== "IMG") return;
    const src = node.getAttribute("src") ?? "";
    const external = externalImage(src);
    node.setAttribute("referrerpolicy", "no-referrer");
    if (RASTER_DATA.test(src) || (loadExternalImages && external)) return;
    node.removeAttribute("src");
    node.setAttribute("hidden", "");
    if (external) node.setAttribute(BLOCKED_IMAGE, "");
  });
  return purifier;
}

const privateNotes = createNotesPurifier(false);
const externalNotes = createNotesPurifier(true);

/** Sanitize XHTML from SBase notes or a constraint message. Inline styles and alternate image
 * sources can fetch resources even when `img.src` is removed, so always remove those attributes. */
export function sanitizeNotes(html: string, loadExternalImages = false): string {
  const purifier = loadExternalImages ? externalNotes : privateNotes;
  return purifier.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      "style",
      "form",
      "input",
      "button",
      "textarea",
      "select",
      "option",
      "optgroup",
      "datalist",
      "fieldset",
      "legend",
      "output",
      "dialog",
      "audio",
      "video",
      "picture",
      "source",
      "track",
    ],
    FORBID_ATTR: [
      "action",
      "formaction",
      "popover",
      "popovertarget",
      "popovertargetaction",
      "command",
      "commandfor",
      "id",
      "name",
      "srcset",
      "background",
      "style",
      "ping",
    ],
  });
}

export function hasBlockedNoteImages(sanitized: string): boolean {
  return sanitized.includes(` ${BLOCKED_IMAGE}=""`);
}

/** A remote image by itself is still content, since the reader may choose to load it. */
export function hasNotes(html: string | null | undefined): boolean {
  if (!html) return false;
  const sanitized = sanitizeNotes(html);
  const holder = document.createElement("template");
  holder.innerHTML = sanitized;
  return (
    (holder.content.textContent ?? "").trim() !== "" ||
    hasBlockedNoteImages(sanitized) ||
    holder.content.querySelector("img[src]") !== null
  );
}
