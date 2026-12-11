'use strict';
// Keeps the top-level sandbox_mode of Codex's config.toml at the mode Crabshell
// installs with, so `codex exec` launched without --sandbox does not fall back
// to read-only. A value the user already set stays unless override is asked.

const VALID_MODES = ['read-only', 'workspace-write', 'danger-full-access'];
const DEFAULT_MODE = 'workspace-write';
const KEY_LINE = /^sandbox_mode\s*=\s*"([^"]*)"\s*(#.*)?$/;

// Returns { text, changed, previous } for config text with sandbox_mode set.
function ensureSandboxMode(text, mode = DEFAULT_MODE, options = {}) {
  if (!VALID_MODES.includes(mode)) throw new Error(`unknown sandbox mode: ${mode}`);
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = String(text || '').split(/\r?\n/);
  const firstTable = lines.findIndex(line => /^\s*\[/.test(line));
  const topEnd = firstTable === -1 ? lines.length : firstTable;
  for (let i = 0; i < topEnd; i++) {
    const m = lines[i].match(KEY_LINE);
    if (!m) continue;
    if (m[1] === mode || !options.override) return { text, changed: false, previous: m[1] };
    lines[i] = `sandbox_mode = "${mode}"`;
    return { text: lines.join(eol), changed: true, previous: m[1] };
  }
  let at = topEnd;
  while (at > 0 && lines[at - 1].trim() === '') at--;
  lines.splice(at, 0, `sandbox_mode = "${mode}"`);
  return { text: lines.join(eol), changed: true, previous: null };
}

module.exports = { DEFAULT_MODE, VALID_MODES, ensureSandboxMode };
