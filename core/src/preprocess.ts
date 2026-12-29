import YAML from "yaml";

import { normalizeSource, splitFrontmatter } from "./frontmatter";
import { INCLUDE_RE, findInclude } from "./references";

export interface PreprocessOutput {
  qmd: string;
  bibPath: string | null;
  themePath: string | null;
  /** Paths of include shortcodes no file was found for. */
  missingIncludes: string[];
}

// Strips directives we re-supply as pandoc options (theme, bibliography, csl)
// and expands {{< include >}} shortcodes against a provided file map.
export function preprocessDeck(
  qmd: string,
  options: {
    /** Path and basename → file contents for {{< include >}} resolution. */
    includes?: Map<string, string>;
  } = {},
): PreprocessOutput {
  let bibPath: string | null = null;
  let themePath: string | null = null;

  // 1. Expand {{< include >}} shortcodes (Phase 0 noted these but didn't resolve;
  //    now that we have OPFS-backed sibling files, do the substitution).
  const missingIncludes: string[] = [];
  qmd = expandIncludes(normalizeSource(qmd), options.includes ?? new Map(), missingIncludes);

  // 2. Parse + rewrite YAML frontmatter using a real parser (Phase 0 used regex,
  //    which mangled the `format: revealjs:` block).
  const fm = splitFrontmatter(qmd);
  if (fm) {
    let yamlText: string;
    try {
      const yaml = YAML.parseDocument(fm.yaml);
      const root = yaml.contents as YAML.YAMLMap | null;
      if (root && YAML.isMap(root)) {
        const themeNode = findThemeInFormatBlock(root);
        if (themeNode) themePath = String(themeNode);
        const bibNode = root.get("bibliography");
        if (bibNode != null) bibPath = String(bibNode);
        // Strip directives we'll re-supply via pandoc options so they don't
        // collide. theme: ../assets/imago.scss would otherwise make pandoc try
        // to load <revealjs-url>/dist/theme/../assets/imago.scss.css.
        removeThemeFromFormatBlock(root);
        root.delete("bibliography");
        root.delete("csl");
      }
      yamlText = yaml.toString().trimEnd();
    } catch {
      // Fall back to regex stripping if YAML is malformed — the user can still
      // render and see the parse error from pandoc.
      yamlText = fm.yaml.replace(/^\s*(?:theme|bibliography|csl):.*\n?/gm, "").trim();
    }
    // Put together by hand: String.replace() would read `$$` or `$&` in a
    // title as one of its own patterns.
    qmd = `---\n${yamlText}\n---\n${fm.body}`;
  }

  return { qmd, bibPath, themePath, missingIncludes };
}

// Drop the `theme:` key whether it's a direct YAML top-level key, or nested
// under `format: revealjs:`. Returns the original value (or null).
function findThemeInFormatBlock(root: YAML.YAMLMap): unknown {
  const direct = root.get("theme");
  if (direct != null) return direct;
  const format = root.get("format");
  if (format && YAML.isMap(format)) {
    const revealjs = format.get("revealjs");
    if (revealjs && YAML.isMap(revealjs)) return revealjs.get("theme");
  }
  return null;
}

function removeThemeFromFormatBlock(root: YAML.YAMLMap): void {
  root.delete("theme");
  const format = root.get("format");
  if (format && YAML.isMap(format)) {
    const revealjs = format.get("revealjs");
    if (revealjs && YAML.isMap(revealjs)) revealjs.delete("theme");
  }
}

function expandIncludes(qmd: string, includes: Map<string, string>, missing: string[]): string {
  // One-pass, non-recursive (Phase 1 keeps it simple; nested includes Phase 2+).
  return qmd.replace(INCLUDE_RE, (_m, path: string) => {
    const text = findInclude(includes, path);
    if (text !== undefined) return normalizeSource(text);
    if (!missing.includes(path)) missing.push(path);
    return `<!-- include ${path} not found -->`;
  });
}
