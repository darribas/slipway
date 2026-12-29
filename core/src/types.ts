// Shared types for the rendering pipeline and project model.

export type FileMap = Map<string, string | Uint8Array>;

export interface ProjectFile {
  path: string; // POSIX path relative to project root
  data: string | Uint8Array;
}

export interface RenderInputs {
  qmd: string;
  stylesheet: string; // raw text (SCSS or CSS); empty if no theme present
  stylesheetIsPrecompiled: boolean; // true for .css, false for .scss
  bib: string | null; // raw BibTeX (may be null)
  csl?: string | null; // raw CSL style; absent or null means pandoc's default
  /**
   * Images, videos and fonts the renderer inlines as data URIs. Keys are lookup
   * names: buildRenderInputs() registers each file under its basename, its
   * project path and its path relative to the deck; a hand-built map may use
   * basenames only. Fonts are always matched by basename.
   */
  assets: Map<string, Uint8Array>;
  // Files available for {{< include path >}} resolution. Keyed by project
  // path, path relative to the deck and basename, so the shortcode's argument
  // can be any of them. Holds the files the deck's shortcodes name.
  includes: Map<string, string>;
  /** Messages from gathering the files (a declared theme that isn't there). */
  diagnostics?: RenderDiagnostic[];
}

export interface RenderDiagnostic {
  /** pandoc's INFO-level notes (e.g. "Loaded references.bib") vs real warnings. */
  severity: "info" | "warning";
  message: string;
}

export interface RenderResult {
  html: string;
  /** Files that couldn't be used, then every pandoc message whatever its severity, as plain text. */
  warnings: string[];
  /**
   * Sass messages (deprecations as "info", @warn as "warning"), files that
   * couldn't be used, then pandoc's messages with their verbosity preserved.
   */
  diagnostics: RenderDiagnostic[];
  stderr: string;
  /**
   * False when pandoc produced no document (it reports why on stderr, e.g.
   * an unreadable bibliography). `html` is not a usable deck in that case.
   */
  ok: boolean;
  durationMs: number;
}

// The pandoc invocation prepareRender() decides on, plus what finalizeRender()
// needs to finish the job. `options` / `stdin` / `files` are exactly the
// arguments of PandocInstance.convert(); `options` is also a valid pandoc
// defaults file once serialised (the keys are pandoc's own option names).
export interface PandocJob {
  options: Record<string, unknown>;
  stdin: string;
  /** Files pandoc must be able to read by name: theme.css, references.bib, style.csl. */
  files: Record<string, string | Uint8Array>;
  ctx: {
    /** Compiled theme CSS with fonts inlined ("" when the deck has no theme). */
    css: string;
    /** The deck's format.revealjs.* options, applied post-init. */
    revealOverrides: Record<string, unknown>;
    /** The images and videos to embed once pandoc has run (RenderInputs.assets). */
    assets: Map<string, Uint8Array>;
    /** Whether the deck names its bibliography, rather than one having been found for it. */
    bibDeclared: boolean;
    /** Files the deck names that weren't found or can't be used. */
    fileDiagnostics: RenderDiagnostic[];
    /** Messages raised before pandoc ran (Sass deprecations and @warn). */
    diagnostics: RenderDiagnostic[];
    /** Start timestamp (ms) for RenderResult.durationMs. */
    t0: number;
  };
}

/** What a pandoc run hands back to finalizeRender(). */
export interface PandocOutput {
  stdout: string;
  stderr: string;
  warnings: unknown[];
}

// Minimal interface for whatever drives pandoc: each surface loads
// pandoc.wasm its own way and hands the renderer one of these (normally the
// result of createPandocInstance()). Input files are text or raw bytes.
export interface PandocInstance {
  convert: (
    options: Record<string, unknown>,
    stdin: string | null,
    files: Record<string, string | Uint8Array>,
  ) => Promise<PandocOutput>;
}

/** The blocking counterpart, from createPandocInstanceSync(). */
export interface PandocInstanceSync {
  convert: (
    options: Record<string, unknown>,
    stdin: string | null,
    files: Record<string, string | Uint8Array>,
  ) => PandocOutput;
  /** How long each start-up stage took, in ms. */
  timings: { compileMs: number; instantiateMs: number; haskellInitMs: number };
}

/** A message from Quarto 2, as it reports them in JSON. */
export interface QuartoMessage {
  kind: string;
  title: string;
  problem?: string;
  hints?: string[];
  start_line?: number;
}

/**
 * A running Quarto 2, from createQuartoInstance() (quarto/entry.js). It works
 * on an in-memory file system with absolute paths, where it also leaves the
 * stylesheets and scripts its HTML links to. One render at a time.
 */
export interface QuartoInstance {
  /** Empty the file system. */
  clear(): void;
  write(path: string, data: string | Uint8Array): void;
  /** A text file's content, or null when there is none. */
  read(path: string): string | null;
  /** YAML that takes precedence over the project's and the deck's own metadata. */
  setMetadata(yaml: string): void;
  render(path: string): Promise<QuartoReply>;
}

/** The blocking counterpart, from quarto/entry-sync.js. */
export type QuartoInstanceSync = Omit<QuartoInstance, "render"> & { render(path: string): QuartoReply };

export interface QuartoReply {
  success: boolean;
  html?: string;
  /** The format the document asked for, e.g. "revealjs" or "typst". */
  format?: string;
  error?: string;
  warnings?: QuartoMessage[];
}
