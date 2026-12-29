// Path helpers and project rules shared by every surface that works on a
// folder (the CLI, the a-Shell adapter, the VS Code extension). Pure string
// functions on POSIX paths; the one that needs to look at the disk takes the
// look-up as an argument.

/** Collapse `.`, `..` and empty segments. A relative path keeps its leading `..`s. */
export function normalize(path: string): string {
  const absolute = path.startsWith("/");
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else if (segment === ".." && absolute) continue;
    else out.push(segment);
  }
  return (absolute ? "/" : "") + out.join("/") || (absolute ? "/" : ".");
}

/** Resolve `path` against the absolute folder `cwd`, expanding a leading `~` with `home`. */
export function resolvePath(cwd: string, path: string, home?: string): string {
  if (home && (path === "~" || path.startsWith("~/"))) path = home + path.slice(1);
  return normalize(path.startsWith("/") ? path : cwd + "/" + path);
}

export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "." : i === 0 ? "/" : path.slice(0, i);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The extension with its dot, or "" (also for dotfiles). */
export function extname(path: string): string {
  const name = basename(path);
  const i = name.lastIndexOf(".");
  return i <= 0 ? "" : name.slice(i);
}

/** Path of `child` relative to the folder `parent`, or null when it is not inside it. */
export function pathInside(parent: string, child: string): string | null {
  const root = parent.endsWith("/") ? parent : parent + "/";
  return child.startsWith(root) && child.length > root.length ? child.slice(root.length) : null;
}

/**
 * Files that are never part of a project: anything under node_modules or a
 * hidden folder (.git, .quarto, .venv, …), and hidden files themselves
 * (`._theme.scss` from macOS, Emacs's `.#deck.qmd` lock links). Works on a
 * whole relative path or on one name while walking a tree.
 */
export function isIgnoredProjectPath(relativePath: string): boolean {
  return relativePath.split("/").some((segment) => segment === "node_modules" || segment.startsWith("."));
}

/**
 * The project folder of a deck opened by path: the nearest folder above it
 * holding a `_quarto.yml`, else the deck's own folder. Where the command was
 * run from makes no difference. `deck` is absolute.
 */
export function findProjectRoot(deck: string, isFile: (path: string) => boolean): string {
  const own = dirname(deck);
  for (let dir = own; ; dir = dirname(dir)) {
    const prefix = dir === "/" ? "" : dir;
    if (isFile(`${prefix}/_quarto.yml`) || isFile(`${prefix}/_quarto.yaml`)) return dir;
    if (dir === "/" || dir === "." || dirname(dir) === dir) return own;
  }
}
