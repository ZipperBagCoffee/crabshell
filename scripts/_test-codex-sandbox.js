'use strict';
// Tests for core/codex-sandbox.js and install-codex.js --home on a scratch home.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { ensureSandboxMode } = require('./core/codex-sandbox');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '--', e.message); }
}

const sample = 'model = "x"\napprovals_reviewer = "user"\n\n[windows]\nsandbox = "unelevated"\n';
test('C1 missing key goes before the first table', () => {
  const r = ensureSandboxMode(sample);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(r.text, 'model = "x"\napprovals_reviewer = "user"\nsandbox_mode = "workspace-write"\n\n[windows]\nsandbox = "unelevated"\n');
});
test('C2 a value the user set is kept without override', () => {
  const r = ensureSandboxMode('sandbox_mode = "read-only"\n[a]\n');
  assert.strictEqual(r.changed, false);
  assert.strictEqual(r.previous, 'read-only');
});
test('C3 override replaces the value', () => {
  const r = ensureSandboxMode('sandbox_mode = "read-only"\n', 'danger-full-access', { override: true });
  assert.strictEqual(r.text, 'sandbox_mode = "danger-full-access"\n');
});
test('C4 a sandbox_mode inside a table is not the top-level key', () => {
  const r = ensureSandboxMode('[profiles.x]\nsandbox_mode = "read-only"\n');
  assert.strictEqual(r.text.split('\n')[0], 'sandbox_mode = "workspace-write"');
});
test('C5 CRLF files stay CRLF; empty file gets the key', () => {
  assert.ok(ensureSandboxMode('a = 1\r\n[b]\r\n').text.includes('sandbox_mode = "workspace-write"\r\n[b]'));
  assert.strictEqual(ensureSandboxMode('').text.trim(), 'sandbox_mode = "workspace-write"');
});
test('C6 unknown mode throws', () => {
  assert.throws(() => ensureSandboxMode('', 'open'));
});
test('C7 install-codex.js writes the key and a backup in a scratch home', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crabshell-codex-home-'));
  try {
    fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(home, '.codex', 'config.toml'), sample);
    execFileSync(process.execPath, [path.join(__dirname, 'install-codex.js'), '--home=' + home, '--plugin-root=' + path.join(__dirname, '..')], { stdio: 'pipe' });
    const text = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    assert.ok(/^sandbox_mode = "workspace-write"$/m.test(text));
    assert.ok(/^tool_output_token_limit = 40000 #/.test(text), 'the output limit is set too (H044)');
    assert.ok(fs.readdirSync(path.join(home, '.codex')).some(f => /^config\.toml\..*\.bak$/.test(f)));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

console.log(`codex-sandbox: ${passed} passed, ${failed} failed out of ${passed + failed}`);
process.exit(failed ? 1 : 0);
