// Drives pandoc.wasm: starts it inside a small virtual file system and runs
// conversions. The caller supplies the wasm's bytes; every surface loads them
// its own way.
//
// Based on pandoc-wasm@1.0.1 (src/core.js), MIT licensed, reduced to what the
// renderer uses.
// Copyright (c) Tweag I/O Limited, Johannes Wilm, and pandoc-wasm contributors.
// https://github.com/pandoc/pandoc-wasm (licence: blob/main/LICENSE)
//
// The package itself isn't used because its only entry point starts loading
// the wasm on import, with no way to report progress or pass in the bytes.
//
// Plain JavaScript with pandoc.d.ts beside it: core is type-checked without
// the DOM library, which is where TypeScript keeps the WebAssembly types.

import { ConsoleStdout, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";

const ARGS = ["pandoc.wasm", "+RTS", "-H64m", "-RTS"];

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

/** The world pandoc runs in: its files, and somewhere for stray console output to go. */
function createHost(log) {
  const fileSystem = new Map();
  const wasi = new WASI(
    ARGS,
    [],
    [
      new OpenFile(new File(new Uint8Array(), { readonly: true })),
      ConsoleStdout.lineBuffered((msg) => log(`[WASI stdout] ${msg}`)),
      ConsoleStdout.lineBuffered((msg) => log(`[WASI stderr] ${msg}`)),
      new PreopenDirectory("/", fileSystem),
    ],
    { debug: false },
  );
  return { fileSystem, wasi, imports: { wasi_snapshot_preview1: wasi.wasiImport } };
}

/** Start the Haskell runtime in a fresh instance and return its convert(). */
function start(instance, { fileSystem, wasi }, log) {
  const pandoc = instance.exports;
  // Memory can grow, and its buffer be replaced, at any call into pandoc.
  const view = () => new DataView(pandoc.memory.buffer);
  const copyIn = (bytes) => {
    const ptr = pandoc.malloc(bytes.length);
    new Uint8Array(pandoc.memory.buffer, ptr, bytes.length).set(bytes);
    return ptr;
  };

  wasi.initialize(instance);
  pandoc.__wasm_call_ctors();
  // hs_init wants pointers to C's argc and argv.
  const argc = pandoc.malloc(4);
  view().setUint32(argc, ARGS.length, true);
  const argv = pandoc.malloc(4 * (ARGS.length + 1));
  ARGS.forEach((arg, i) => {
    const ptr = copyIn(encoder.encode(arg + "\0"));
    view().setUint32(argv + 4 * i, ptr, true);
  });
  view().setUint32(argv + 4 * ARGS.length, 0, true);
  const argvPtr = pandoc.malloc(4);
  view().setUint32(argvPtr, argv, true);
  pandoc.hs_init_with_rtsopts(argc, argvPtr);

  // Runs start to finish without yielding, so overlapping renders can't get
  // at each other's files.
  return function convert(options, stdin, files) {
    const input = (data) => new File(typeof data === "string" ? encoder.encode(data) : data, { readonly: true });
    const output = () => new File(new Uint8Array(), { readonly: false });
    const stdout = output();
    const stderr = output();
    const warningsFile = output();
    fileSystem.clear();
    fileSystem.set("stdin", input(stdin ?? ""));
    fileSystem.set("stdout", stdout);
    fileSystem.set("stderr", stderr);
    fileSystem.set("warnings", warningsFile);
    for (const name in files) fileSystem.set(name, input(files[name]));

    const json = encoder.encode(JSON.stringify(options));
    pandoc.convert(copyIn(json), json.length);

    let warnings = [];
    const text = decoder.decode(warningsFile.data);
    if (text) {
      try {
        warnings = JSON.parse(text);
      } catch (e) {
        log(`could not read pandoc's warnings: ${e.message}`);
      }
    }
    return { stdout: decoder.decode(stdout.data), stderr: decoder.decode(stderr.data), warnings };
  };
}

/** Compile and start pandoc without blocking; for every host that can wait. */
export async function createPandocInstance(wasmBytes, log = (line) => console.warn(line)) {
  const host = createHost(log);
  const { instance } = await WebAssembly.instantiate(wasmBytes, host.imports);
  const convert = start(instance, host, log);
  return { convert: async (options, stdin, files) => convert(options, stdin, files) };
}

/**
 * The same, finishing before it returns, for hosts where a render has to fit
 * in one script evaluation (a-Shell's `jsc`, which runs scripts in a
 * WKWebView). Browsers other than WebKit refuse to compile a module this
 * large synchronously on the main thread.
 */
export function createPandocInstanceSync(wasmBytes, log = () => {}) {
  const host = createHost(log);
  const timings = {};
  const timed = (stage, run) => {
    const t = Date.now();
    const result = run();
    timings[stage] = Date.now() - t;
    return result;
  };
  const module = timed("compileMs", () => new WebAssembly.Module(wasmBytes));
  const instance = timed("instantiateMs", () => new WebAssembly.Instance(module, host.imports));
  const convert = timed("haskellInitMs", () => start(instance, host, log));
  return { convert, timings };
}
