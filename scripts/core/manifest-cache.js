'use strict';
// One hook call reads the verification manifest once and expands its entries once
// (D194_T004). A Bash PreToolUse call used to read the same manifest.json up to nine times
// and expand its discovered entries (a folder listing and a file check per entry) two or
// three times, because each guard read it on its own. Inside withHookCache (opened by the
// PreToolUse adapters around their checks) a manifest is read once per path, and its
// expansion is done once per (manifest path, project root): another worktree's manifest,
// or the same manifest expanded for another worktree's root, is read and expanded on its
// own. Outside a hook call nothing is kept, so every read sees the file as it is now (tests
// and longer-lived callers that rewrite the manifest between calls).
// Values are frozen: they are shared by every check of the call, and a check that changed
// one would change what the later checks see.

const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

// Loaded when first needed: the guards still load and decide without the runner's modules.
const RUNNER_MANIFEST = '../../skills/verifying/scripts/runner/manifest';
// Editors on Windows may save JSON with a byte-order mark.
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const hookCall = new AsyncLocalStorage();

// fn run as one hook call: the manifest reads and expansions inside it are shared.
function withHookCache(fn) {
  return hookCall.run({ keys: new Map(), manifests: new Map(), entries: new Map() }, fn);
}

// One spelling per file or folder: links and short names resolved, case folded where file
// names ignore case. Remembered for the call (a resolution costs a file system call).
function keyOf(store, location) {
  const given = path.resolve(String(location));
  if (!store.keys.has(given)) {
    let real = given;
    try { real = fs.realpathSync.native(given); } catch (_) {}
    store.keys.set(given, process.platform === 'win32' ? real.toLowerCase() : real);
  }
  return store.keys.get(given);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// compute() once per key inside a hook call; every time outside one.
function once(table, keyParts, compute) {
  const store = hookCall.getStore();
  if (!store) return compute();
  const key = keyParts.map(part => keyOf(store, part)).join('\0');
  const map = store[table];
  if (!map.has(key)) map.set(key, compute());
  return map.get(key);
}

// The manifest object in file, frozen, or null when it is missing, unreadable or not a
// JSON object. Each caller keeps its own default for null.
function readManifest(file) {
  if (typeof file !== 'string' || !file) return null;
  return once('manifests', [file], () => {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const value = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);
      return value && typeof value === 'object' && !Array.isArray(value) ? deepFreeze(value) : null;
    } catch (_) { return null; }
  });
}

// The manifest's entries with discovered ones expanded for root by the runner
// (runner/manifest.js expandEntries), frozen; null when the expansion fails or the runner's
// module is unavailable (each caller keeps its own fallback). manifest: the one
// readManifest(file) returned.
function expandedEntries(file, manifest, root) {
  if (typeof file !== 'string' || !file || !root || !manifest || typeof manifest !== 'object') return null;
  return once('entries', [file, root], () => {
    try { return deepFreeze(require(RUNNER_MANIFEST).expandEntries(manifest, root)); } catch (_) { return null; }
  });
}

module.exports = { withHookCache, readManifest, expandedEntries };
