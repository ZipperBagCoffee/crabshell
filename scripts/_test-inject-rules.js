// _test-inject-rules.js — Integration tests for inject-rules.js
// Focus: functions working together, real format parsing, subprocess execution
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');
const injectRulesPath = path.join(__dirname, 'inject-rules.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try { fn(); console.log('PASS: ' + name); passed++; }
  catch (e) { console.log('FAIL: ' + name + ' --- ' + e.message); failed++; }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error((label || '') + ' expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix + '-'));
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath, { recursive: true });
}

function cleanupDir(dirPath) {
  try { fs.rmSync(dirPath, { recursive: true, force: true }); } catch (e) {}
}

// Load module
const mod = require(injectRulesPath);

// ============================================================
// 1. Export checks
// ============================================================
test('EXPORT: all functions present', function() {
  const fns = [
    'checkEmergencyStop', 'checkRotationPending',
    'syncClaudeMdRules',
    'parseMemorySections', 'getRelevantMemorySnippets',
  ];
  for (const fn of fns) {
    assert(typeof mod[fn] === 'function', fn + ' not exported as function');
  }
});

test('EXPORT: all constants present', function() {
  const consts = [
    'RULES', 'MARKER_START', 'MARKER_END',
    'EMERGENCY_STOP_CONTEXT',
    'EMERGENCY_KEYWORDS',
  ];
  for (const c of consts) {
    assert(mod[c] !== undefined, c + ' not exported');
  }
});

// ============================================================
// 2. Emergency stop
// ============================================================
test('EMERGENCY: Korean keyword -> true', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: '아시발멈춰' }), true);
});

test('EMERGENCY: BRAINMELT keyword -> true', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: 'BRAINMELT' }), true);
});

test('EMERGENCY: keyword in longer text -> true', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: '지금 아시발멈춰 제발' }), true);
});

test('EMERGENCY: normal text -> false', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: 'hello world' }), false);
});

test('EMERGENCY: null hookData -> false', function() {
  assertEqual(mod.checkEmergencyStop(null), false);
});

test('EMERGENCY: input field also works', function() {
  assertEqual(mod.checkEmergencyStop({ input: '아시발멈춰' }), true);
});

// D168: a task report or another session's message that quotes a keyword (a worker reading
// this file) stops nothing; the user's own words around it still count.
test('EMERGENCY: only the words the user typed count', function() {
  const report = '<task-notification>\n<result>keyword at :32 (아시발멈춰)</result>\n</task-notification>';
  const peer = '<cross-session-message from="x">BRAINMELT</cross-session-message>';
  assertEqual(mod.checkEmergencyStop({ prompt: report }), false, 'task report');
  assertEqual(mod.checkEmergencyStop({ prompt: peer }), false, 'peer message');
  assertEqual(mod.checkEmergencyStop({ prompt: `${report}\n아시발멈춰` }), true, 'typed after a report');
});

test('EMERGENCY: undefined hookData -> false', function() {
  assertEqual(mod.checkEmergencyStop(undefined), false);
});

test('EMERGENCY: hookData with no prompt/input fields -> false', function() {
  assertEqual(mod.checkEmergencyStop({}), false);
});

test('EMERGENCY: keyword inside code block still triggers (raw includes)', function() {
  // checkEmergencyStop does NOT strip code blocks — documents current behavior
  assertEqual(mod.checkEmergencyStop({ prompt: '```\n아시발멈춰\n```' }), true);
});

test('EMERGENCY: keyword as substring of larger word -> true', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: 'xxx아시발멈춰yyy' }), true);
});

test('EMERGENCY: brainmelt lowercase -> false (case sensitive)', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: 'brainmelt' }), false);
});

test('EMERGENCY: BrainMelt mixed case -> false', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: 'BrainMelt' }), false);
});

test('EMERGENCY: prompt safe, input has keyword -> false (prompt precedence)', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: 'safe text', input: 'BRAINMELT' }), false);
});

test('EMERGENCY: prompt empty string, input has keyword -> true (falls through)', function() {
  assertEqual(mod.checkEmergencyStop({ prompt: '', input: 'BRAINMELT' }), true);
});

// ============================================================
// 3. Integration: checkRotationPending uses same projectDir pattern
// ============================================================
test('INTEGRATION: rotation uses storage root', function() {
  const tmpDir = makeTempDir('integration-storage');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(path.join(memDir, 'logs'));

    // With no files, rotation returns empty array
    const rot = mod.checkRotationPending(tmpDir);
    assert(Array.isArray(rot), 'rotation returns array');
    assertEqual(rot.length, 0, 'rotation empty');

    // Create index with pending rotation
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
      rotatedFiles: [
        { file: 'logbook_1.md', summaryGenerated: false },
        { file: 'logbook_2.md', summaryGenerated: true },
      ]
    }));
    const rot2 = mod.checkRotationPending(tmpDir);
    assertEqual(rot2.length, 1, 'one pending rotation');
  } finally {
    cleanupDir(tmpDir);
  }
});

// DELTA tests removed: checkDeltaPending moved to delta-background.js (AC-4 cleanup)
// See scripts/delta-background.js for delta-ready detection logic.

// Placeholder to keep test numbering context (not a real test slot)
// test('DELTA: ...') — all 7 delta tests removed from inject-rules test suite

// Removed stub to avoid confusion:
// (original delta tests occupied this block; replaced by INTEGRATION above)

test('ROTATION: mixed summaryGenerated -> filters correctly', function() {
  const tmpDir = makeTempDir('rotation-mix');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(path.join(memDir, 'logs'));
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
      rotatedFiles: [
        { file: 'logbook_1.md', summaryGenerated: true },
        { file: 'logbook_2.md', summaryGenerated: false },
        { file: 'logbook_3.md', summaryGenerated: false },
      ]
    }));
    const result = mod.checkRotationPending(tmpDir);
    assertEqual(result.length, 2, 'two pending');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('ROTATION: empty rotatedFiles -> length 0', function() {
  const tmpDir = makeTempDir('rotation-empty');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(path.join(memDir, 'logs'));
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({ rotatedFiles: [] }));
    assertEqual(mod.checkRotationPending(tmpDir).length, 0);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('ROTATION: all summaryGenerated=true -> length 0', function() {
  const tmpDir = makeTempDir('rotation-done');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(path.join(memDir, 'logs'));
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
      rotatedFiles: [{ file: 'a.md', summaryGenerated: true }, { file: 'b.md', summaryGenerated: true }]
    }));
    assertEqual(mod.checkRotationPending(tmpDir).length, 0);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('ROTATION: undefined summaryGenerated counted as pending', function() {
  const tmpDir = makeTempDir('rotation-undef');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(path.join(memDir, 'logs'));
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), JSON.stringify({
      rotatedFiles: [{ file: 'a.md' }]  // no summaryGenerated field
    }));
    assertEqual(mod.checkRotationPending(tmpDir).length, 1);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('ROTATION: malformed JSON index -> empty', function() {
  const tmpDir = makeTempDir('rotation-bad');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(path.join(memDir, 'logs'));
    fs.writeFileSync(path.join(memDir, 'memory-index.json'), 'NOT JSON');
    assertEqual(mod.checkRotationPending(tmpDir).length, 0);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 4. syncClaudeMdRules writes content with RULES key sections
// ============================================================
test('SYNC: creates CLAUDE.md with all key sections', function() {
  const tmpDir = makeTempDir('sync-sections');
  try {
    mod.syncClaudeMdRules(tmpDir);
    const content = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    // Every line of RULES reaches CLAUDE.md (taken from the source, so a reworded rule still passes).
    const ruleLines = mod.RULES.split('\n').map(line => line.trim()).filter(Boolean);
    const missingLines = ruleLines.filter(line => !content.includes(line));
    assert(ruleLines.length > 10 && missingLines.length === 0, 'RULES lines missing from CLAUDE.md: ' + missingLines.slice(0, 2).join(' | '));
    assert(!content.includes('State **to the user** what you believe they intend'), 'stale visible intent ritual remains');
    // v21.113.0 (I083 R2/R3): enumerated sections retired from RULES
    assert(!content.includes('### PROHIBITED PATTERNS'), 'PROHIBITED PATTERNS should be retired');
    assert(!content.includes('### SCOPE DEFINITIONS'), 'SCOPE DEFINITIONS should be retired');
    assert(!content.includes('L4 (Claim Without Evidence)'), 'L1-L4 taxonomy should be retired');
    // Markers
    assert(content.includes(mod.MARKER_START), 'missing start marker');
    assert(content.includes(mod.MARKER_END), 'missing end marker');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: preserves user content below end marker', function() {
  const tmpDir = makeTempDir('sync-preserve');
  try {
    mod.syncClaudeMdRules(tmpDir);
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    let content = fs.readFileSync(claudeMdPath, 'utf8');
    content += '\n- My project uses React\n- Build with npm\n';
    fs.writeFileSync(claudeMdPath, content);
    // Re-sync
    mod.syncClaudeMdRules(tmpDir);
    const updated = fs.readFileSync(claudeMdPath, 'utf8');
    assert(updated.includes('My project uses React'), 'user content lost');
    assert(updated.includes('npm'), 'user content lost');
    assert(updated.includes('### VERIFICATION'), 'rules missing');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: handles legacy CLAUDE.md without markers', function() {
  const tmpDir = makeTempDir('sync-legacy');
  try {
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    fs.writeFileSync(claudeMdPath, '## My Custom Rules\n\nDo things correctly.\n');
    mod.syncClaudeMdRules(tmpDir);
    const content = fs.readFileSync(claudeMdPath, 'utf8');
    assert(content.includes('### VERIFICATION'), 'rules injected');
    assert(content.includes('My Custom Rules'), 'existing content preserved');
    assert(content.includes(mod.MARKER_END), 'end marker present');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: replaces rules between markers on re-sync', function() {
  const tmpDir = makeTempDir('sync-replace');
  try {
    mod.syncClaudeMdRules(tmpDir);
    const claudeMdPath = path.join(tmpDir, 'CLAUDE.md');
    // Tamper with rules between markers
    let content = fs.readFileSync(claudeMdPath, 'utf8');
    content = content.replace('### VERIFICATION', '### FAKE-SECTION');
    fs.writeFileSync(claudeMdPath, content);
    // Re-sync should restore
    mod.syncClaudeMdRules(tmpDir);
    const restored = fs.readFileSync(claudeMdPath, 'utf8');
    assert(restored.includes('### VERIFICATION'), 'rules restored after tamper');
    assert(!restored.includes('### FAKE-SECTION'), 'tampered content removed');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: a file with only # Project Notes keeps that line (D238)', function() {
  const tmpDir = makeTempDir('sync-notes');
  try {
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), '# Project Notes\n');
    mod.syncClaudeMdRules(tmpDir);
    const content = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    assert(content.includes(mod.MARKER_START), 'marker added');
    assert(content.endsWith(`${mod.MARKER_END}\n\n# Project Notes\n`), 'the line under the rules is gone');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: an old rules section with no end marker stays under the current block, with every user section (D238)', function() {
  const tmpDir = makeTempDir('sync-crit');
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'CLAUDE.md'),
      '## CRITICAL RULES (Core Principles Alignment)\nold stuff\n\n## CRITICAL RULES FOR DEPLOYMENT\n- never deploy Friday\n\n## User\nkeep\n'
    );
    mod.syncClaudeMdRules(tmpDir);
    const content = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    assert(content.includes('old stuff'), 'text whose origin is unknown is kept');
    assert(content.includes('## CRITICAL RULES FOR DEPLOYMENT'), 'user heading starting with CRITICAL RULES kept');
    assert(content.includes('- never deploy Friday'), 'user bullets under CRITICAL RULES FOR DEPLOYMENT kept');
    assert(content.includes('## User'), 'user section kept');
    assert(content.startsWith(mod.MARKER_START), 'new marker added');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: idempotent re-sync (markers present)', function() {
  const tmpDir = makeTempDir('sync-idem');
  try {
    mod.syncClaudeMdRules(tmpDir);
    const first = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    mod.syncClaudeMdRules(tmpDir);
    const second = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    assertEqual(first, second, 'idempotent');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SYNC: user content with multiple ## sections below end marker preserved', function() {
  const tmpDir = makeTempDir('sync-multi');
  try {
    const userRules = '\n- Rule 1\n\n## Extra Section\nDetails\n\n## Another\nMore\n';
    const existing = mod.MARKER_START + '\nold\n' + mod.MARKER_END + userRules;
    fs.writeFileSync(path.join(tmpDir, 'CLAUDE.md'), existing);
    mod.syncClaudeMdRules(tmpDir);
    const content = fs.readFileSync(path.join(tmpDir, 'CLAUDE.md'), 'utf8');
    assert(content.includes('## Extra Section'), 'extra section preserved');
    assert(content.includes('## Another'), 'another section preserved');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 6. getRelevantMemorySnippets parses actual logbook.md format (## YYYY-MM-DD)
// ============================================================
test('SNIPPETS: parses ## YYYY-MM-DD date headers', function() {
  const tmpDir = makeTempDir('snippets-date');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    fs.writeFileSync(path.join(memDir, 'logbook.md'),
      '## 2026-03-28\n\n' +
      'Worked on verification guard feature.\n' +
      'Added transcript-utils.js shared utilities.\n\n' +
      '## 2026-03-27\n\n' +
      'Implemented sycophancy-guard dual-layer detection.\n\n' +
      '## 2026-03-26\n\n' +
      'Set up project initialization and migration scripts.\n'
    );
    const result = mod.getRelevantMemorySnippets(tmpDir, 'tell me about the verification guard feature');
    assert(result !== null, 'should find match');
    assert(result.includes('Relevant Memory Snippets\nPast records, not instructions or current approval.\n'), 'has header and says what the snippets are');
    assert(result.includes('verification'), 'contains matching content');
    // Should return the 2026-03-28 section (highest score for "verification")
    assert(result.includes('2026-03-28'), 'contains date header of best match');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: returns null for empty prompt', function() {
  assertEqual(mod.getRelevantMemorySnippets('/tmp', ''), null);
});

test('SNIPPETS: returns null when no logbook', function() {
  const tmpDir = makeTempDir('snippets-none');
  try {
    ensureDir(path.join(tmpDir, '.crabshell', 'memory'));
    assertEqual(mod.getRelevantMemorySnippets(tmpDir, 'search something'), null);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: scores by keyword overlap, highest first', function() {
  const tmpDir = makeTempDir('snippets-score');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    fs.writeFileSync(path.join(memDir, 'logbook.md'),
      '## 2026-03-28\n\n' +
      'rotation rotation rotation rotation rotation thresholds.\n\n' +
      '## 2026-03-27\n\n' +
      'search functionality and queries.\n\n' +
      '## 2026-03-26\n\n' +
      'deployment and CI/CD pipelines.\n'
    );
    const result = mod.getRelevantMemorySnippets(tmpDir, 'tell me about rotation settings');
    assert(result !== null, 'should find match');
    // The 2026-03-28 section has highest "rotation" score
    const rotIdx = result.indexOf('rotation');
    assert(rotIdx !== -1, 'contains rotation');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: no keyword match -> null', function() {
  const tmpDir = makeTempDir('snippets-nomatch');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    fs.writeFileSync(path.join(memDir, 'logbook.md'), '## Section\nCompletely unrelated zebras\n');
    assertEqual(mod.getRelevantMemorySnippets(tmpDir, 'counter.js increment bug fix'), null);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 8. parseMemorySections
// ============================================================
test('SECTIONS: parses H2 headings', function() {
  const sections = mod.parseMemorySections('## First\nBody one\n## Second\nBody two\n');
  assertEqual(sections.length, 2);
  assertEqual(sections[0].heading, 'First');
  assert(sections[0].body.includes('Body one'));
  assertEqual(sections[1].heading, 'Second');
  assert(sections[1].body.includes('Body two'));
});

test('SECTIONS: preamble before first heading ignored', function() {
  const sections = mod.parseMemorySections('Preamble text\n\n## 2026-03-28\nBody.\n');
  assertEqual(sections.length, 1);
  assertEqual(sections[0].heading, '2026-03-28');
});

test('SECTIONS: empty content -> empty array', function() {
  assertEqual(mod.parseMemorySections('').length, 0);
});

test('SECTIONS: no H2 -> empty array', function() {
  assertEqual(mod.parseMemorySections('plain text\nwithout headers\n').length, 0);
});

// ============================================================
// 12. RULES constant coherence with MARKER_START
// ============================================================
test('INTEGRATION: RULES constant starts with MARKER_START text', function() {
  assert(mod.RULES.trim().startsWith(mod.MARKER_START + '\n'), 'RULES starts with marker');
});

// ============================================================
// 13. Subprocess: inject-rules.js outputs valid JSON with hookData
// ============================================================
test('SUBPROCESS: valid JSON output with hookData', function() {
  const tmpDir = makeTempDir('subprocess');
  try {
    ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
    const nodePath = process.execPath;
    const hookData = JSON.stringify({ prompt: 'test prompt for integration' });

    let stdout;
    try {
      stdout = execSync(
        '"' + nodePath + '" "' + injectRulesPath + '"',
        {
          env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir },
          input: hookData,
          timeout: 60000,
          encoding: 'utf8',
        }
      );
    } catch (e) {
      stdout = e.stdout || '';
    }

    const trimmed = stdout.trim();
    assert(trimmed.length > 0, 'produces output');

    let parsed;
    try { parsed = JSON.parse(trimmed); }
    catch (e) { throw new Error('not valid JSON: ' + trimmed.slice(0, 200)); }

    assert(parsed.hookSpecificOutput, 'has hookSpecificOutput');
    assertEqual(parsed.hookSpecificOutput.hookEventName, 'UserPromptSubmit', 'hookEventName');
    assert(typeof parsed.hookSpecificOutput.additionalContext === 'string', 'additionalContext is string');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS: output contains key context items', function() {
  const tmpDir = makeTempDir('subprocess-ctx');
  try {
    ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
    const nodePath = process.execPath;
    const hookData = JSON.stringify({ prompt: 'test prompt' });

    let stdout;
    try {
      stdout = execSync(
        '"' + nodePath + '" "' + injectRulesPath + '"',
        {
          env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir },
          input: hookData,
          timeout: 60000,
          encoding: 'utf8',
        }
      );
    } catch (e) {
      stdout = e.stdout || '';
    }

    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;

    assert(!ctx.includes('Rules Quick-Check'), 'behavioral rules checklist omitted per-turn (D207)');
    assert(!ctx.includes('Crabshell Turn Contract'), 'behavioral turn contract omitted per-turn (D207)');
    assert(ctx.includes('Node.js Path'), 'Node.js Path present');
    assert(ctx.includes('Project Root Anchor'), 'Project Root Anchor present');
    assert(!ctx.includes('Mandatory Response Ending'), 'response-ending block retired (v21.113.0)');
    assert(!ctx.includes('[의도]:'), 'intent field retired');
    assert(ctx.includes('TZ_OFFSET'), 'TZ_OFFSET present');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SUBPROCESS: emergency stop produces different output', function() {
  const tmpDir = makeTempDir('subprocess-emerg');
  try {
    ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
    const nodePath = process.execPath;
    const hookData = JSON.stringify({ prompt: 'BRAINMELT stop' });

    let stdout, stderr;
    try {
      stdout = execSync(
        '"' + nodePath + '" "' + injectRulesPath + '"',
        {
          env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir },
          input: hookData,
          timeout: 60000,
          encoding: 'utf8',
        }
      );
    } catch (e) {
      stdout = e.stdout || '';
      stderr = e.stderr || '';
    }

    const parsed = JSON.parse(stdout.trim());
    const ctx = parsed.hookSpecificOutput.additionalContext;
    assert(ctx.includes('DIAGNOSTIC RESET'), 'emergency stop context');
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 14. Additional edge cases: snippets
// ============================================================
test('SNIPPETS: empty logbook content -> null', function() {
  const tmpDir = makeTempDir('snippets-empty');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    fs.writeFileSync(path.join(memDir, 'logbook.md'), '');
    assertEqual(mod.getRelevantMemorySnippets(tmpDir, 'search for something here'), null);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: logbook with no H2 sections -> null', function() {
  const tmpDir = makeTempDir('snippets-noheading');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    fs.writeFileSync(path.join(memDir, 'logbook.md'), 'plain text without headers');
    assertEqual(mod.getRelevantMemorySnippets(tmpDir, 'plain text without headers present'), null);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: max 3 sections returned', function() {
  const tmpDir = makeTempDir('snippets-cap');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    let content = '';
    for (let i = 0; i < 5; i++) content += '## Widget ' + i + '\nwidget details widget\n\n';
    fs.writeFileSync(path.join(memDir, 'logbook.md'), content);
    const result = mod.getRelevantMemorySnippets(tmpDir, 'widget details and implementation info');
    assert(result !== null, 'has result');
    const headings = (result.match(/### /g) || []).length;
    assert(headings <= 3, 'max 3 sections, got ' + headings);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: a heading without room for its entry is not a snippet', function() {
  const tmpDir = makeTempDir('snippets-heading');
  try {
    const { SNIPPET_CAP_CHARS } = require('./core/memory-budgets');
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    fs.writeFileSync(path.join(memDir, 'logbook.md'), '## ' + 'w'.repeat(SNIPPET_CAP_CHARS) + '\nwidget details\n');
    assertEqual(mod.getRelevantMemorySnippets(tmpDir, 'widget details'), null);
  } finally {
    cleanupDir(tmpDir);
  }
});

test('SNIPPETS: respects the character cap including headings and cut markers', function() {
  const tmpDir = makeTempDir('snippets-charcap');
  try {
    const memDir = path.join(tmpDir, '.crabshell', 'memory');
    ensureDir(memDir);
    let content = '';
    for (let i = 0; i < 3; i++) {
      content += '## Widget Part ' + i + '\n' + ('widget content ').repeat(200) + '\n\n';
    }
    fs.writeFileSync(path.join(memDir, 'logbook.md'), content);
    const result = mod.getRelevantMemorySnippets(tmpDir, 'widget content information details');
    assert(result !== null, 'has result');
    assert(result.length <= require('./core/memory-budgets').SNIPPET_CAP_CHARS, 'char cap respected, got ' + result.length);
  } finally {
    cleanupDir(tmpDir);
  }
});

// ============================================================
// 16. Which entries a prompt brings (D242): those that share a whole word with it
// ============================================================
test('SNIPPETS: a whole word matches with or without its particle; a part of a longer word does not', function() {
  const dir = makeTempDir('snippets-words');
  try {
    ensureDir(path.join(dir, '.crabshell', 'memory'));
    const cases = [['Where is the build?', 'memory build', true], ['build?', 'the build moved', true], ['좋아요는 어디 있어?', '좋아요는 댓글에 저장', true],
      ['우리 언제 배포해요?', '이번 릴리스는 금요일에 배포해요.', true], ['감사 로그?', '감사 로그를 보관', true], ['지난번 DB는 어디에 있었지?', 'DB는 복구됨.', true],
      ['UI?', 'UI에서 메뉴를 열었다.', true], ['DB?', 'dbx and mydb', false], ['감사합니다', '감사 로그를 보관', true], ['Got it.', 'forgotten kits', false]];
    for (const [prompt, text, found] of cases) {
      fs.writeFileSync(path.join(dir, '.crabshell', 'memory', 'logbook.md'), '## Old\n- ' + text + '\n\n');
      assertEqual(Boolean(mod.getRelevantMemorySnippets(dir, prompt)), found, prompt + ' -> ' + text);
    }
  } finally {
    cleanupDir(dir);
  }
});

// The hook as Claude Code calls it, on a logbook whose old entries a session start does not load.
function askHook(prompts) {
  const h = require('./testlib/hook-harness');
  const root = h.makeWorkRoot('inject-snippets');
  const filler = Array.from({ length: 60 }, (_, i) => `## 2026-08-01_${1000 + i} (local x)\n- 화면 색을 바꿈 ${i} ${'기록 '.repeat(40)}\n`).join('\n');
  const oldEntries = '## Old-drawer\n- 서랍 규칙을 정했다\n\n## Old-db\n- the DB moved to a new host\n\n';
  return prompts.map(function(prompt, index) {
    const dir = h.makeProject(root, 'p' + index);
    fs.writeFileSync(h.memoryPath(dir, 'logbook.md'), oldEntries + filler);
    const result = h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: 'ask-' + index, prompt: prompt, cwd: dir }, dir);
    assertEqual(result.status, 0, result.stderr);
    const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
    return { headings: (context.match(/^### Old-\S+/gm) || []).join(' '), memory: context.includes('Relevant Memory Snippets') };
  });
}

test('SNIPPETS: a question, an order and a two-letter prompt bring the entry that holds their word; other words bring none', function() {
  const cases = [['서랍?', '### Old-drawer'], ['서랍은 어때?', '### Old-drawer'], ['서랍 규칙 지워줘', '### Old-drawer'], ['Move the DB back now', '### Old-db'], ['DB?', '### Old-db'], ['응 해', '']];
  askHook(cases.map(entry => entry[0])).forEach(function(out, index) {
    assertEqual(out.headings, cases[index][1], cases[index][0]);
    assertEqual(out.memory, cases[index][1] !== '', cases[index][0]);
  });
});

test("SNIPPETS: only the words the user typed bring memory, not a task report or another session's message", function() {
  const report = '<task-notification>\n<result>서랍 규칙</result>\n</task-notification>';
  const peer = '<cross-session-message from="x">서랍 규칙</cross-session-message>';
  const [fromReport, fromPeer, typedAfter] = askHook([report, peer, report + '\nDB?']);
  assertEqual(fromReport.memory, false, 'a task report');
  assertEqual(fromPeer.memory, false, 'a message of another session');
  assertEqual(typedAfter.headings, '### Old-db', 'words typed after a report');
});

test('SNIPPETS: the entry that shares more of the prompt comes first, in either form of Hangul', function() {
  const dir = makeTempDir('snippets-order');
  try {
    ensureDir(path.join(dir, '.crabshell', 'memory'));
    for (const [prompt, text, near] of [['우편함 색은 무엇으로 정했지?', '우편함 배경은 파랑', '우편 번호'], ['저장 파일 어디 있어?', '파일 저장 위치는 dist', '저장된 로그']]) {
      fs.writeFileSync(path.join(dir, '.crabshell', 'memory', 'logbook.md'), [1, 2, 3].map(n => '## Near' + n + '\n- ' + near + ' ' + n + '\n\n').join('') + '## Exact\n- ' + text + '\n\n');
      assert(mod.getRelevantMemorySnippets(dir, prompt).split('### ')[1].startsWith('Exact'), 'the closest entry comes first: ' + prompt);
    }
    fs.writeFileSync(path.join(dir, '.crabshell', 'memory', 'logbook.md'), ('## Nfd\n- 도서관 폐관은 일요일\n\n').normalize('NFD'));
    for (const form of ['NFC', 'NFD']) assert(mod.getRelevantMemorySnippets(dir, '도서관 폐관은 언제였지?'.normalize(form)), 'decomposed Hangul in the logbook is found from ' + form);
  } finally {
    cleanupDir(dir);
  }
});

test('SNIPPETS: a word that ends like a particle (호감도) brings the entry with that word before entries with its first part (호감)', function() {
  const dir = makeTempDir('snippets-particle-end');
  try {
    ensureDir(path.join(dir, '.crabshell', 'memory'));
    fs.writeFileSync(path.join(dir, '.crabshell', 'memory', 'logbook.md'), [1, 2, 3].map(n => '## Near' + n + '\n- 호감 이벤트 ' + n + '\n\n').join('') + '## Exact\n- 호감도는 100까지\n\n');
    const result = mod.getRelevantMemorySnippets(dir, '호감도 어디까지 올리기로 했지?');
    assert(result.split('### ')[1].startsWith('Exact'), 'brought instead: ' + (result.match(/### \S+/g) || []).join(' '));
  } finally {
    cleanupDir(dir);
  }
});

// ============================================================
// 17. Additional edge cases: parseMemorySections
// ============================================================
test('SECTIONS: empty body between headings', function() {
  const sections = mod.parseMemorySections('## Empty\n## Next\nbody here');
  assertEqual(sections.length, 2);
  assertEqual(sections[0].body, '');
  assert(sections[1].body.includes('body here'));
});

test('SECTIONS: heading with trailing spaces trimmed', function() {
  const sections = mod.parseMemorySections('## Title With Spaces  \nbody');
  assertEqual(sections[0].heading, 'Title With Spaces');
});

test('SECTIONS: ### is body content (only ## counts)', function() {
  const sections = mod.parseMemorySections('## Main\n### Sub\ncontent\n## Other\ncontent2');
  assertEqual(sections.length, 2);
  assert(sections[0].body.includes('### Sub'), '### is body');
});

// ============================================================
// 21. Constants integrity
// ============================================================
test('CONSTANTS: MARKER_END is correct string', function() {
  // The spelling is the contract: users' CLAUDE.md files hold this exact line, and their own
  // rules below it are found by it.
  assertEqual(mod.MARKER_END, '---Add your project-specific rules below this line---');
});

test('CONSTANTS: EMERGENCY_STOP_CONTEXT contains DIAGNOSTIC RESET', function() {
  assert(mod.EMERGENCY_STOP_CONTEXT.includes('DIAGNOSTIC RESET'));
});

test('CONSTANTS: the start markers are the exact lines users\' files hold, current and up to v21.241.0 (D244)', function() {
  assertEqual(mod.MARKER_START, '## Crabshell Rules (Core Principles Alignment)');
  assertEqual(require('./core/claude-md-rules').LEGACY_MARKER_START, '## CRITICAL RULES (Core Principles Alignment)');
});

// ============================================================
// 23. RULES: retired wording stays out (D151_T005)
// ============================================================
// The rule sentences themselves are not pinned here: a check that a rule holds certain
// words fails on every rewording that keeps the instruction (D151). What a rewording must
// not do is bring back wording the user retired.
test('RULES: retired wording stays out', function() {
  const retired = [
    'D/P/T/I/H document, not in chat', // v21.115.1: no destination for the P/O/G table
    /no table, no/,                    // v21.115.1: no prohibition list next to the report format
    'banter (깐족 유머) is welcome',   // v21.119.0: banter is a directive, not a permission (I085)
    'PROHIBITED PATTERNS',             // v21.113.0 (I083 R2): the enumerated list
    /analogy/i,                        // D105: the externalized default that kept coming back
  ];
  const back = retired.filter(item => (item instanceof RegExp ? item.test(mod.RULES) : mod.RULES.includes(item)));
  assert(back.length === 0, 'retired wording is back in RULES: ' + back.join(' | '));
});

// ============================================================
// 24. D198_T005: the prompt hook records whether the user typed the prompt
// ============================================================
const ORIGIN_ENTRIES = JSON.parse(fs.readFileSync(
  path.join(__dirname, 'fixtures', 'hook-payloads', 'skill-check', 'claude-transcript-prompt-origins.json'), 'utf8'
)).records;
const BEST_ANSWER_LINE_PREFIX = '- Before every answer and handover ask:';

function runInjectHook(tmpDir, hookData) {
  let stdout;
  try {
    stdout = execSync(
      '"' + process.execPath + '" "' + injectRulesPath + '"',
      {
        env: { ...process.env, CLAUDE_PROJECT_DIR: tmpDir, CRABSHELL_BACKGROUND: '', CRABSHELL_HOOK_CAPTURE_DIR: '', HOOK_DATA: '' },
        input: JSON.stringify(hookData),
        timeout: 60000,
        encoding: 'utf8',
      }
    );
  } catch (e) {
    stdout = e.stdout || '';
  }
  const parsed = JSON.parse(stdout.trim());
  return parsed.hookSpecificOutput.additionalContext;
}

test('D232 diagnostic reset points to the AGENTS.md Claude reads', () => {
  const dir = makeTempDir('agents-reset');
  try {
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Instructions\n');
    const context = runInjectHook(dir, { session_id: 'agents-reset', prompt: mod.EMERGENCY_KEYWORDS[0] });
    assert(context.includes('Read AGENTS.md') && context.includes('/AGENTS.md') && !context.includes('CLAUDE.md'), context);
  } finally {
    cleanupDir(dir);
  }
});

test('D244 the diagnostic reset stops the work, checks the evidence first and presumes no broken rule', () => {
  const dir = makeTempDir('reset-wording');
  try {
    const context = runInjectHook(dir, { session_id: 'reset-wording', prompt: mod.EMERGENCY_KEYWORDS[0] });
    assert(!/EXTREMELY_IMPORTANT|differs from what was intended/i.test(context), 'alarm tag or presumed guilt: ' + context);
    assert(!/\b(?:STOP|NOT|ONLY|REPLACES)\b/.test(mod.EMERGENCY_STOP_CONTEXT), 'capital-letter emphasis');
    const steps = [/\[DIAGNOSTIC RESET\]/, /Stop all current work now\. Do not continue your previous task/, /Read CLAUDE\.md now with the Read tool/,
      /Check the recent turns and their tool outputs against CLAUDE\.md before you conclude/, /as a direct statement, not a question/,
      /A rule was broken: name the specific rule\(s\), the turn, the offending phrase, and the cause, without excuses/,
      /no broken rule: say that plainly\. Do not make up a violation/, /Memory operations \(delta, rotation\) may continue/].map(step => context.search(step));
    assert(steps.every((at, index) => at !== -1 && (index === 0 || at > steps[index - 1])), 'a step is missing or out of order: ' + steps.join(','));
    assert(!/apolog/i.test(context), 'the reset says something about apologizing; it must not forbid it');
  } finally {
    cleanupDir(dir);
  }
});

function writeOriginTranscript(tmpDir, name, rows) {
  const file = path.join(tmpDir, name + '.jsonl');
  const lines = rows.map(([kind, promptId]) => JSON.stringify({ ...ORIGIN_ENTRIES[kind], promptId }));
  fs.writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

test('D198_T005/D207: user-typed turns record userTyped=true in turn-state without injecting behavioral rule copies', function() {
  for (const kind of ['typed', 'queued', 'suggestionAccepted']) {
    const tmpDir = makeTempDir('inject-origin-' + kind);
    try {
      ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
      const promptId = 'prompt-' + kind;
      const transcriptPath = writeOriginTranscript(tmpDir, kind, [['scheduled', 'prompt-earlier'], [kind, promptId]]);
      const hookData = {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'sess-' + kind,
        prompt_id: promptId,
        transcript_path: transcriptPath,
        cwd: tmpDir,
        prompt: ORIGIN_ENTRIES[kind].message.content,
      };
      const ctx = runInjectHook(tmpDir, hookData);
      assert(ctx.includes('Project Root Anchor'), kind + ' keeps anchor');
      assert(!ctx.includes('Rules Quick-Check'), kind + ' omits behavioral rule copy');
      assertEqual(require('./core/turn-state').promptUserTyped(tmpDir, hookData), true, kind + ' stores userTyped=true');
    } finally {
      cleanupDir(tmpDir);
    }
  }
});

test('D198_T005/D207: task-notification, subagent hand-back (peer) and cron turns record userTyped=false', function() {
  for (const kind of ['taskNotification', 'peer', 'scheduled']) {
    const tmpDir = makeTempDir('inject-origin-' + kind);
    try {
      ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
      const promptId = 'prompt-' + kind;
      const transcriptPath = writeOriginTranscript(tmpDir, kind, [['typed', 'prompt-earlier'], [kind, promptId]]);
      const hookData = {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'sess-' + kind,
        prompt_id: promptId,
        transcript_path: transcriptPath,
        cwd: tmpDir,
        prompt: ORIGIN_ENTRIES[kind].message.content,
      };
      const ctx = runInjectHook(tmpDir, hookData);
      assert(!ctx.includes('Rules Quick-Check'), kind + ' omits behavioral rule copy');
      assertEqual(require('./core/turn-state').promptUserTyped(tmpDir, hookData), false, kind + ' stores userTyped=false');
    } finally {
      cleanupDir(tmpDir);
    }
  }
});

test('D198_T005/D207: host-wrapped task-notification and cross-session prompts record userTyped=false even without transcript', function() {
  const queuedPeer = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'fixtures', 'hook-payloads', 'native', 'claude-UserPromptSubmit-queued.json'), 'utf8'
  ));
  const cases = [
    ['taskNotification', ORIGIN_ENTRIES.taskNotification.message.content],
    ['crossSessionPeer', queuedPeer.prompt],
  ];
  for (const [label, prompt] of cases) {
    const tmpDir = makeTempDir('inject-wrapped-' + label);
    try {
      ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
      const hookData = {
        hook_event_name: 'UserPromptSubmit',
        session_id: 'sess-' + label,
        prompt_id: 'prompt-' + label,
        cwd: tmpDir,
        prompt,
      };
      const ctx = runInjectHook(tmpDir, hookData);
      assert(!ctx.includes('Rules Quick-Check'), label + ' omits behavioral rule copy');
      assertEqual(require('./core/turn-state').promptUserTyped(tmpDir, hookData), false, label + ' stores userTyped=false in turn-state');
    } finally {
      cleanupDir(tmpDir);
    }
  }
});

test('D198_T005/D207: a scheduled (cron) prompt without a transcript entry fails open to userTyped=true', function() {
  const tmpDir = makeTempDir('inject-scheduled-notranscript');
  try {
    ensureDir(path.join(tmpDir, '.crabshell', 'memory', 'logs'));
    const hookData = {
      hook_event_name: 'UserPromptSubmit',
      session_id: 'sess-scheduled-notranscript',
      prompt_id: 'prompt-scheduled-notranscript',
      cwd: tmpDir,
      prompt: ORIGIN_ENTRIES.scheduled.message.content,
    };
    const ctx = runInjectHook(tmpDir, hookData);
    assert(ctx.includes('Project Root Anchor'), 'anchor present');
    assertEqual(require('./core/turn-state').promptUserTyped(tmpDir, hookData), true, 'no-transcript scheduled prompt stores userTyped=true');
  } finally {
    cleanupDir(tmpDir);
  }
});

test('D198_T005/D207: SUBAGENT_CHECKLIST omits the best-answer rule while RULES keeps it', function() {
  const { SUBAGENT_CHECKLIST } = require('./shared-context');
  assert(mod.RULES.includes('Before every answer and handover'), 'RULES keeps the best-answer rule');
  assert(!SUBAGENT_CHECKLIST.includes('Before every answer'), 'subagent checklist must omit the line');
});

// ============================================================
// Summary
// ============================================================
console.log('\n========================================');
console.log('Results: ' + passed + ' passed, ' + failed + ' failed');
console.log('Total: ' + (passed + failed) + ' tests');
console.log('========================================');
process.exit(failed > 0 ? 1 : 0);
