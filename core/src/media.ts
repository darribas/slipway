// Put a deck's images and videos into the HTML pandoc wrote, as data URIs.
//
// This happens after pandoc on purpose. Pandoc only ever sees the short paths
// the deck was written with: handing it a 3 MB photo as base64 text made it
// parse that text as markdown, which took tens of seconds and hundreds of MB
// of memory. And in its output a reference is always a plain attribute,
// whichever of markdown's many image notations it came from, while a code
// sample that shows one is not.

import { base64Encode } from "./host";
import type { RenderDiagnostic } from "./types";

const MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

/** File extensions of the images and videos a deck can embed. */
export const MEDIA_EXTENSIONS = new Set(Object.keys(MEDIA_TYPES));

const extOf = (path: string): string => path.split(".").pop()!.toLowerCase();

// Comments and scripts are matched first so nothing inside them is touched.
const TAG_RE = /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<(img|video|source|embed|section)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const REF_RE = /(\s)(src|data-src|poster|data-background-image|data-background-video)=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

const ENTITIES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&lt;": "<", "&gt;": ">" };
const unescapeHtml = (text: string): string => text.replace(/&(?:amp|quot|#39|lt|gt);/g, (e) => ENTITIES[e]);

/**
 * Find a reference among the project's files: as written (deck-relative, e.g.
 * `../assets/images/plate.jpg`), then forgivingly, with leading `../` and
 * `assets/` stripped (`images/plate.jpg`), under `assets/`, and finally by
 * file name, the lookup older decks rely on. A percent-encoded reference
 * (`my%20plate.png`) is also tried decoded, and one ending in a fragment
 * (`clip.mp4#t=5`) without it.
 */
function findAsset(assets: Map<string, Uint8Array>, ref: string): { bytes: Uint8Array; fragment: string } | null {
  let decoded = ref;
  try {
    decoded = decodeURIComponent(ref);
  } catch {
    // A stray `%`: only the literal name is left to try.
  }
  const hash = decoded.indexOf("#");
  const candidates: Array<[string, string]> = [[ref, ""], [decoded, ""]];
  if (hash > 0) candidates.push([decoded.slice(0, hash), decoded.slice(hash)]);
  for (const [path, fragment] of candidates) {
    const file = path.replace(/^(?:\.?\.\/)*(?:assets\/)?/, "");
    const bytes = assets.get(path) ?? assets.get(file) ?? assets.get(`assets/${file}`) ?? assets.get(file.split("/").pop()!);
    if (bytes) return { bytes, fragment };
  }
  return null;
}

// Videos are swapped for blob: URLs just before reveal.js loads. Safari on iOS
// has long been unreliable at playing data: URIs, and reveal.js splits
// data-background-video at every comma, which a data: URI contains. The ending
// added there tells reveal.js the type.
const VIDEO_SCRIPT = `<script data-from="slipway:videos">
['src', 'data-src', 'data-background-video'].forEach(function (name) {
  document.querySelectorAll('.slides [' + name + '^="data:video/"]').forEach(function (element) {
    var uri = element.getAttribute(name), start = uri.indexOf(',') + 1, end = uri.indexOf('#', start);
    if (end < 0) end = uri.length;
    var type = uri.slice(5, uri.indexOf(';')), text = atob(uri.slice(start, end));
    var bytes = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([bytes], { type: type }));
    element.setAttribute(name, url + (name === 'data-background-video' ? '#.' + type.split('/')[1] : uri.slice(end)));
  });
});
</script>
`;

/**
 * Embed every local image and video that pandoc's HTML refers to, and report
 * the ones that can't be. Addresses with a scheme (`https:`, `data:`) or
 * starting with `//` are left alone, whatever the project's files are called.
 */
export function embedMedia(
  html: string,
  assets: Map<string, Uint8Array>,
): { html: string; diagnostics: RenderDiagnostic[] } {
  const encoded = new Map<Uint8Array, string>();
  const messages = new Set<string>();
  let hasVideo = false;

  const embed = (written: string): string | null => {
    const ref = unescapeHtml(written).trim();
    if (ref === "" || ref.startsWith("#") || ref.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(ref)) return null;
    const ext = extOf(ref.replace(/#.*$/, ""));
    const found = MEDIA_EXTENSIONS.has(ext) ? findAsset(assets, ref) : null;
    if (!found) {
      messages.add(
        MEDIA_EXTENSIONS.has(ext)
          ? `"${ref}" not found; the slide will have a gap`
          : `"${ref}" is not a kind of file that can be embedded; the deck only links to it`,
      );
      return null;
    }
    if (ext === "heic" || ext === "heif") {
      messages.add(`"${ref}" is a HEIC photo, which only Safari shows; use a JPEG if the deck is opened elsewhere`);
    }
    let uri = encoded.get(found.bytes);
    if (!uri) encoded.set(found.bytes, (uri = `data:${MEDIA_TYPES[ext]};base64,${base64Encode(found.bytes)}`));
    if (uri.startsWith("data:video/")) hasVideo = true;
    return uri + found.fragment;
  };

  let out = html.replace(TAG_RE, (tag: string, name: string | undefined) =>
    name
      ? tag.replace(REF_RE, (match, space: string, attribute: string, dq?: string, sq?: string, bare?: string) => {
          const uri = embed(dq ?? sq ?? bare ?? "");
          return uri ? `${space}${attribute}="${uri}"` : match;
        })
      : tag,
  );
  if (hasVideo) {
    const at = out.indexOf("<script", out.lastIndexOf("</section>"));
    if (at >= 0) out = out.slice(0, at) + VIDEO_SCRIPT + out.slice(at);
  }
  return { html: out, diagnostics: [...messages].map((message) => ({ severity: "warning", message })) };
}
