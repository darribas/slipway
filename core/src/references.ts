// What a deck refers to: just enough scanning to decide which project files
// a render has to read. It may name a file too many (one mentioned in a code
// block, say), never one too few: the renderer's own lookup always comes
// down to the file's name, so a file whose name appears nowhere can't be used.

/** `{{< include path >}}` — group 1 is the path. Global: use with matchAll / replace. */
export const INCLUDE_RE = /\{\{<\s*include\s+([^\s>]+)\s*>\}\}/g;

/** The paths of a deck's include shortcodes, in order. */
export function includePaths(qmd: string): string[] {
  return [...qmd.matchAll(INCLUDE_RE)].map((m) => m[1]);
}

/** The text an include shortcode's `path` stands for: that path if there is one, else a file of that name. */
export function findInclude(includes: Map<string, string>, path: string): string | undefined {
  return includes.get(path) ?? includes.get(path.split("/").pop()!);
}

/** `text` with its %XX sequences decoded, where they are valid UTF-8. */
export function percentDecode(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  });
}

/** Can answer "is this file name mentioned?" for the given markdown texts. */
export function mentions(texts: string[]): (fileName: string) => boolean {
  const all = texts.join("\n");
  // `my%20photo.jpg` and `my\_photo.jpg` are both ways to write a file name.
  const decoded = percentDecode(all).replace(/\\(?=[!-/:-@[-`{-~])/g, "");
  return (name) => all.includes(name) || decoded.includes(name);
}

/** Every `../…` path in a markdown text: quoted, `<bracketed>` or bare. */
export function parentPaths(text: string): string[] {
  const out = new Set<string>();
  // No lookbehind: Safari only has it from iPadOS 16.4.
  const re = /"(\.\.\/[^"\n]+)"|'(\.\.\/[^'\n]+)'|<(\.\.\/[^>\n]+)>|(?:^|[^\w./])(\.\.\/[^\s"'<>(){}]+)/g;
  for (const m of text.matchAll(re)) out.add(percentDecode(m[1] ?? m[2] ?? m[3] ?? m[4]));
  return [...out];
}

/** The literal `url(…)` targets of a stylesheet's font files. */
export function fontUrls(stylesheet: string): string[] {
  return [...stylesheet.matchAll(/url\(\s*(['"]?)([^'")#$]+\.(?:woff2|woff|ttf|otf))\1\s*\)/gi)].map((m) => m[2]);
}

/** True when a stylesheet builds some `url(…)` from variables, so its font names can't be read off the source. */
export function hasComputedUrls(stylesheet: string): boolean {
  return /url\([^)]*[$#]/.test(stylesheet);
}
