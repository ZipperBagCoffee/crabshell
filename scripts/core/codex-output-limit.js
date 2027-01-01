'use strict';
// Codex shows the model about 12,000 tokens of one tool result and cuts the middle out (I139).
// Adds the top-level key that raises this to Codex's config.toml. A file that already names the key,
// in a profile or commented out too, is the user's choice and stays as it is.

const fs = require('fs');
const path = require('path');
const { normalizePath } = require('../transcript-utils');

const KEY = 'tool_output_token_limit';
const LIMIT = 40000; // five skill documents, 70,297 bytes, reached the model whole (D253)
const KEY_LINE = new RegExp(`^[\\s#]*${KEY}\\s*=\\s*([^#\\r\\n]*)`, 'm');

// Returns { text, added, value }. The first line is top level in every TOML file.
function withOutputLimit(text) {
  const named = text.match(KEY_LINE);
  if (named) return { text, added: false, value: named[1].trim() };
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const bom = text.startsWith('\u{FEFF}') ? '\u{FEFF}' : '';
  const line = `${KEY} = ${LIMIT} # added by Crabshell: tokens of one tool result the model sees; change it, or put # in front for Codex's own limit`;
  return { text: `${bom}${line}${eol}${text.slice(bom.length)}`, added: true, value: String(LIMIT) };
}

// status: added, would-add, kept, no-config or error. Never throws: the sync goes on without it.
function ensureOutputLimit(codexHome, { dryRun = false } = {}) {
  const file = path.join(codexHome, 'config.toml');
  try {
    if (!fs.existsSync(file)) return { status: 'no-config', file };
    const bytes = fs.readFileSync(file);
    const text = bytes.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(bytes)) return { status: 'error', file, reason: 'config.toml is not UTF-8' };
    const result = withOutputLimit(text);
    if (!result.added) return { status: 'kept', file, value: result.value };
    if (dryRun) return { status: 'would-add', file, value: result.value };
    const backup = `${file}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
    fs.copyFileSync(file, backup);
    fs.writeFileSync(file, result.text, 'utf8');
    return { status: 'added', file, value: result.value, backup };
  } catch (err) {
    return { status: 'error', file, reason: err.message };
  }
}

// One line for the sync and install output, '' when there is nothing to say.
function describeOutputLimit(result) {
  if (!result || result.status === 'no-config') return '';
  if (result.status === 'error') return `${KEY}: not set in ${normalizePath(result.file)} — ${result.reason}`;
  if (result.status === 'kept') return `${KEY}: kept as it is in ${normalizePath(result.file)} (${result.value})`;
  if (result.status === 'would-add') return `${KEY}: would add ${result.value} to ${normalizePath(result.file)}`;
  return `${KEY}: added ${result.value} to ${normalizePath(result.file)} (backup: ${normalizePath(result.backup)}); new Codex sessions see longer results whole`;
}

module.exports = { KEY, LIMIT, describeOutputLimit, ensureOutputLimit, withOutputLimit };
