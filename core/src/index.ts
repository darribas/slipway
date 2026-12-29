// @slipway/core — the renderer shared by every Slipway surface (PWA, VS Code
// extension, CLI). No DOM, no Node built-ins, no fetch, no bundler-specific
// imports: only standard JS, TextEncoder/TextDecoder and (for pandoc)
// WebAssembly.

export { pandocEngine, quartoEngine, renderQuartoSync } from "./engine";
export type { Engine } from "./engine";
export { finalizeRender, prepareRender, renderDeck, renderDeckSync } from "./render";
export { buildPrintVariant } from "./print";
export { buildRenderInputs, buildRenderInputsSync, relativeTo } from "./project";
export type { ProjectFS, ProjectFSSync } from "./project";
export * as paths from "./paths";
export { createPandocInstance, createPandocInstanceSync } from "./pandoc.js";
export { extractDeclarations } from "./frontmatter";
export type { Declarations } from "./frontmatter";
export { resolveDeclaredPath, rebaseChildPath } from "./path-resolve";
export { preprocessDeck } from "./preprocess";
export { slideAtIndex, slideAtLine, slideMap } from "./slide-map";
export type { SlideSpan } from "./slide-map";
export { compileScss, sass } from "./sass";
export {
  injectRevealConfigOverride,
  injectSandboxCompat,
  inlineFontUrls,
  inlineKatexAssets,
  inlineRevealAssets,
  inlineThemeCss,
} from "./inline-assets";
export { base64Encode } from "./host";
export type {
  FileMap,
  PandocInstance,
  PandocInstanceSync,
  PandocJob,
  PandocOutput,
  ProjectFile,
  QuartoInstance,
  QuartoInstanceSync,
  QuartoMessage,
  QuartoReply,
  RenderDiagnostic,
  RenderInputs,
  RenderResult,
} from "./types";
