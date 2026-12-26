'use strict';
// D120 T2: how memory is saved by hand and loaded at SessionStart. Every case runs
// in a temporary project.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./testlib/hook-harness');

const root = h.makeWorkRoot('memory-loading');
const report = h.createReporter('memory-loading');
const CRAB = '.crab' + 'shell';
const SID = 'abcd1234-0000-4000-8000-000000000001';
// Checks that need an async hook run; the last block runs them before finishing.
const lateChecks = [];

function project(name, logbook) {
  const dir = h.makeProject(root, name);
  if (logbook !== undefined) fs.writeFileSync(path.join(dir, CRAB, 'memory', 'logbook.md'), logbook);
  return dir;
}
const memoryFile = (dir, name) => path.join(dir, CRAB, 'memory', name);
const entries = n => Array.from({ length: n }, (_, i) => `## 2026-09-${String(10 + i).padStart(2, '0')}_0100 (local 09-${String(9 + i).padStart(2, '0')}_1800)\n- entry ${i} about widgets and gadgets ${'detail '.repeat(40)}\n`).join('\n');

// AC-1: the hand-save path goes through append-memory.js.
{
  const dir = project('save', '# Logbook\n');
  const summary = memoryFile(dir, 'manual-summary-test.txt');
  fs.writeFileSync(summary, 'Saved by hand: decided X.');
  const run = args => spawnSync(process.execPath, [path.join(__dirname, 'append-memory.js'), `--project-dir=${dir}`, ...args], { encoding: 'utf8', windowsHide: true });
  const ok = run([`--summary-file=${summary}`]);
  const logbook = fs.readFileSync(memoryFile(dir, 'logbook.md'), 'utf8');
  report.check('A1 --summary-file inside the memory folder is appended with the dual timestamp header and removed',
    ok.status === 0 && /## \d{4}-\d{2}-\d{2}_\d{4} \(local \d{2}-\d{2}_\d{4}\)\n+Saved by hand: decided X\./.test(logbook) && !fs.existsSync(summary),
    `status=${ok.status} ${ok.stderr.slice(0, 120)} tail=${JSON.stringify(logbook.slice(-120))}`);
  const outside = path.join(root, 'outside-summary.txt');
  fs.writeFileSync(outside, 'should not be appended');
  const before = fs.readFileSync(memoryFile(dir, 'logbook.md'), 'utf8');
  const bad = run([`--summary-file=${outside}`]);
  report.check('A2 a summary file outside the memory folder is refused and the logbook is unchanged',
    bad.status === 1 && fs.readFileSync(memoryFile(dir, 'logbook.md'), 'utf8') === before, `status=${bad.status} ${bad.stderr.slice(0, 160)}`);
  const skills = ['save-memory'].map(name => [name, fs.readFileSync(path.join(__dirname, '..', 'skills', name, 'SKILL.md'), 'utf8')]);
  report.check('A3 the save skills append only through append-memory.js and say what to do when a delta job is prepared',
    skills.every(([, text]) => !/appendFileSync/.test(text) && /append-memory\.js/.test(text) && /--summary-file=/.test(text) && /memory-delta/.test(text)),
    skills.filter(([, text]) => /appendFileSync/.test(text) || !/--summary-file=/.test(text) || !/memory-delta/.test(text)).map(([name]) => name).join(' '));
}

// AC-2–4: the SessionStart context.
{
  const { buildMemoryContext } = require('./core/memory-context');
  const dir = project('context', `# Logbook\n\n${entries(20)}`);
  fs.writeFileSync(path.join(dir, CRAB, 'moc-digest.md'), `# Digest\n${'digest line\n'.repeat(300)}`);
  const full = buildMemoryContext(dir, { source: 'startup', maxChars: 9500 });
  report.check('N1 the memory notes say the records are data, not instructions, and to search before saying none',
    /past sessions?[^\n]*not instructions/i.test(full) && /search-memory/.test(full), full.split('\n').filter(l => /not instructions|search-memory/.test(l)).join(' | '));
  // Short logbook lines let the recent sessions take nearly all of a small
  // budget, so the digest after them gets less than a part's minimum.
  const shortEntries = Array.from({ length: 60 }, (_, i) => `## 2026-08-${String(1 + (i % 28)).padStart(2, '0')}_${String(1000 + i)} (local x)\n- short entry ${i}\n`).join('\n');
  const tightDir = project('context-tight', `# Logbook\n\n${shortEntries}`);
  fs.writeFileSync(path.join(tightDir, CRAB, 'moc-digest.md'), `# Digest\n${'digest line\n'.repeat(300)}`);
  const tight = buildMemoryContext(tightDir, { source: 'startup', maxChars: 3000, tailLines: 500 });
  const leftOut = tight.split('\n').find(line => /^Left out for the SessionStart budget:/.test(line)) || '';
  report.check('N2 a part dropped for the budget is named with where to read it, and the context still fits the budget',
    /digest \(\.crabshell\/moc-digest\.md\)/.test(leftOut) && !/# Digest/.test(tight) && tight.length <= 3000, `len=${tight.length} line=${leftOut}`);
  const small = project('context-small', `# Logbook\n\n${entries(1)}`);
  report.check('N3 nothing dropped → no "left out" line', !/Left out for the SessionStart budget/.test(buildMemoryContext(small, { source: 'startup', maxChars: 9500 })));
  report.check('K0 no knowledge INDEX → no knowledge section', !/## Knowledge/.test(buildMemoryContext(small, { source: 'startup', maxChars: 9500 })));
  fs.mkdirSync(path.join(small, CRAB, 'knowledge'), { recursive: true });
  fs.writeFileSync(path.join(small, CRAB, 'knowledge', 'INDEX.md'), '# Knowledge Index\n\n| ID | Title | Cat | Tags | Source |\n|----|-------|-----|------|--------|\n| K001 | Hook payloads have no exit code | fact | hooks | lesson |\n| [[K002-x|K002]] | Paths trigger prompts | fact | bash | lesson |\n');
  const withKnowledge = buildMemoryContext(small, { source: 'startup', maxChars: 9500 });
  report.check('K1 the knowledge INDEX is listed by ID and title', /## Knowledge/.test(withKnowledge) && /K001[^\n]*Hook payloads have no exit code/.test(withKnowledge) && /K002[^\n]*Paths trigger prompts/.test(withKnowledge),
    withKnowledge.split('\n').filter(l => /K00/.test(l)).join(' | '));
}

// D188_T001: the newest session log ("Unreflected from Last Session") is left out
// after /clear and when it is the current session's own log carried over (resume);
// it stays for a fresh startup, for another session's log and after a compaction.
{
  const { buildMemoryContext } = require('./core/memory-context');
  const { sessionKey } = require('./core/session-state');
  const { SESSIONS_DIR } = require('./constants');
  const OTHER = 'ffee5678-0000-4000-8000-000000000002';
  const HEADING = '## Unreflected from Last Session';
  const reply = who => `The ${who} session's last reply on the widget migration plan, not yet summarized.`;
  // counter.js names L1 files `${ts}_${sessionKey}.l1.jsonl`; the newest sorts last.
  const writeL1 = (dir, stamp, sessionId, who) => {
    const sessions = path.join(dir, CRAB, SESSIONS_DIR);
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, `${stamp}_${sessionKey(sessionId)}.l1.jsonl`), JSON.stringify({ role: 'assistant', text: reply(who) }) + '\n');
  };
  const load = (dir, options) => buildMemoryContext(dir, { maxChars: 9500, ...options });
  const shows = (context, who) => context.includes(HEADING) && context.includes(reply(who));
  const hides = (context, ...whos) => !context.includes(HEADING) && whos.every(who => !context.includes(reply(who)));
  const lines = context => context.split('\n').filter(line => /Unreflected|session's last reply/.test(line)).join(' | ') || '(none)';

  const otherDir = project('unreflected-other', `# Logbook\n\n${entries(1)}`);
  writeL1(otherDir, '2026-11-02_0100', OTHER, 'other');
  const startup = load(otherDir, { source: 'startup', sessionId: SID });
  report.check('U1 startup: the newest log of another session is shown', shows(startup, 'other'), lines(startup));
  const cleared = load(otherDir, { source: 'clear', sessionId: SID });
  report.check('U2 clear: the newest log (the cleared conversation) is left out', hides(cleared, 'other'), lines(cleared));
  const resumedOther = load(otherDir, { source: 'resume', sessionId: SID });
  report.check('U3 resume: the newest log of another session is shown', shows(resumedOther, 'other'), lines(resumedOther));

  const ownDir = project('unreflected-own', `# Logbook\n\n${entries(1)}`);
  writeL1(ownDir, '2026-11-01_0100', OTHER, 'other');
  writeL1(ownDir, '2026-11-02_0100', SID, 'current');
  const resumedOwn = load(ownDir, { source: 'resume', sessionId: SID });
  report.check('U4 resume: the current session\'s own newest log is left out, and no older log takes its place',
    hides(resumedOwn, 'current', 'other'), lines(resumedOwn));
  const noSession = load(ownDir, { source: 'startup' });
  report.check('U5 no session id: the newest log is shown', shows(noSession, 'current'), lines(noSession));
  const compacted = load(ownDir, { source: 'compact', sessionId: SID });
  report.check('U6 compact: the current session\'s own log is still shown (the conversation was only summarized)',
    shows(compacted, 'current'), lines(compacted));

  report.check('U7 the memory notes stay free of behavioral mistake-narration copies (D207 Gap A c3)',
    !/explain the reasoning/.test(startup) && !/\/crabshell:search-memory/.test(startup));

  lateChecks.push(async () => {
    const { context } = await require('./load-memory').main({ hookData: { hook_event_name: 'SessionStart', source: 'clear', session_id: SID }, projectDir: otherDir, emit: false });
    report.check('U8 the SessionStart hook passes source clear through: the cleared conversation is left out', hides(context, 'other'), lines(context));
  });
}

// D240_T005: a session that holds a ticket or discussion gets the recent memory beside it, at its
// start and after a compaction, on Claude and in Codex's compaction; what does not fit is named,
// and the prompt hook knows which logbook entries the start carried.
{
  const { loadedMemoryHeadings } = require('./core/memory-context');
  const contextOf = result => { try { return JSON.parse(result.stdout).hookSpecificOutput.additionalContext || ''; } catch { return ''; } };
  const logbook = Array.from({ length: 30 }, (_, i) => `## 2026-08-${String(1 + (i % 28)).padStart(2, '0')}_${String(1000 + i)} (local x)\n- 항목${i} 서랍 정리 ${'기록 '.repeat(80)}\n`);
  const held = (name, digest) => {
    const dir = project(name, `# Logbook\n\n${logbook.join('\n')}`);
    const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, CRAB, file)), { recursive: true }); fs.writeFileSync(path.join(dir, CRAB, file), text); };
    put('discussion/INDEX.md', '| ID | Title | Status | Created | Related |\n|---|---|---|---|---|\n| [[D001-board|D001]] | Board header | open | 2026-12-10 | |\n');
    put('discussion/D001-board.md', '---\ntype: discussion\nid: D001\ntitle: Board header\nstatus: open\n---\n\n# D001 - Board header\n\n## Intent Anchor\n- IA-1: held-work-text\n');
    put('knowledge/INDEX.md', '| ID | Title | Status |\n|---|---|---|\n| K001 | knowledge-title | active |\n');
    put('memory/memory-index.json', JSON.stringify({ rotatedFiles: [{ summaryGenerated: true, summary: 'older.json' }] }));
    put('memory/older.json', JSON.stringify({ overallSummary: `previous-summary-text ${'one long line '.repeat(120)}` }));
    if (digest) put('moc-digest.md', `# Digest\n${'digest line\n'.repeat(300)}`);
    h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: SID, prompt: 'D001', cwd: dir }, dir);
    require('./core/held-work').noteDocWrite(dir, SID, '.crabshell/discussion/D001-board.md');
    return dir;
  };
  const dir = held('held-work', true);
  const start = source => contextOf(h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', source, session_id: SID, cwd: dir }, dir));
  const asked = () => contextOf(h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: SID, prompt: '서랍 정리', cwd: dir }, dir));
  const snippets = context => [...context.matchAll(/^### (2026.*)$/gm)].map(match => match[1]);
  for (const source of ['startup', 'compact']) {
    const context = start(source);
    report.check(`W1 ${source} with held work: the work, the recent logbook, the previous summary and the knowledge list`,
      ['held-work-text', '## Recent Sessions', '항목29', 'previous-summary-text', 'knowledge-title'].every(text => context.includes(text)) && context.length <= 9500, `len=${context.length}`);
    report.check(`W2 ${source} with held work: a part that did not fit is cut with a marker or named`,
      /digest line[\s\S]*chars cut\]/.test(context) || /Left out for the SessionStart budget:[^\n]*digest \(/.test(context), context.slice(-900));
    const loaded = loadedMemoryHeadings(context);
    const sent = snippets(asked());
    report.check(`W3 ${source}: the next prompt brings entries the start left out, never one it carried`,
      loaded.length > 0 && sent.length > 0 && !sent.some(heading => loaded.includes(heading)), `loaded=${loaded.length} sent=${sent.join(',')}`);
  }
  const { readEvidence } = require('./core/turn-state');
  const recorded = () => JSON.stringify([...require('./core/logbook-seen').readLogbookSeen(dir, SID)]);
  const carried = JSON.stringify(loadedMemoryHeadings(start('compact')));
  report.check('W4 the record names exactly the entries the start carried', recorded() === carried, recorded());
  const before = recorded();
  start('resume');
  report.check('W5 a resume carries no logbook and leaves the record as it was', recorded() === before && before !== '[]', recorded());

  const codex = contextOf(h.runHook(root, 'adapters/codex/post-compact.js', [], { hook_event_name: 'PostCompact', session_id: SID, cwd: dir, trigger: 'auto' }, dir));
  report.check('W6 Codex compaction with held work: the work and the recent logbook, and what does not fit is named',
    codex.includes('held-work-text') && codex.includes('항목29') && codex.length <= 9000 && !codex.includes('compaction context bounded')
    && ['previous-summary-text', 'knowledge-title'].every((text, i) => codex.includes(text) || codex.includes(['previous (', 'knowledge ('][i])), `len=${codex.length} ${codex.slice(-700)}`);
  report.check('W7 Codex compaction: the record names exactly the entries it carried', recorded() === JSON.stringify(loadedMemoryHeadings(codex)), recorded());
  for (let i = 10; i < 99; i++) fs.appendFileSync(path.join(dir, CRAB, 'discussion', 'INDEX.md'), `| D0${i} | ${'long title '.repeat(8)} | open | 2026-12-10 | |\n`);
  const crowded = contextOf(h.runHook(root, 'adapters/codex/post-compact.js', [], { hook_event_name: 'PostCompact', session_id: SID, cwd: dir, trigger: 'auto' }, dir));
  report.check('W8 Codex compaction: a long document list keeps both ends around a marker and leaves the logbook its room',
    crowded.length <= 9000 && /D010: [\s\S]*compaction context bounded[\s\S]*D098: [\s\S]*## Recent Sessions/.test(crowded) && crowded.includes('항목29') && recorded() === JSON.stringify(loadedMemoryHeadings(crowded)), `len=${crowded.length}`);

  const compact = (target, sid = SID) => contextOf(h.runHook(root, 'adapters/codex/post-compact.js', [], { hook_event_name: 'PostCompact', session_id: sid, cwd: target, trigger: 'auto' }, target));
  const claude = (target, sid = SID) => contextOf(h.runHook(root, 'load-memory.js', [], { hook_event_name: 'SessionStart', source: 'compact', session_id: sid, cwd: target }, target));
  const OTHER = 'abcd1234-0000-4000-8000-0000000000ff';
  const broken = held('broken-index', false);
  const good = { summaryGenerated: true, summary: 'older.json' };
  fs.writeFileSync(path.join(broken, CRAB, 'memory', 'memory-index.json'), JSON.stringify({ rotatedFiles: [null, 7, good, { summaryGenerated: true, summary: 23 }, { file: {} }, null] }));
  for (const [host, build] of [['Claude', claude], ['Codex', compact]]) {
    const [mine, free] = [build(broken), build(broken, OTHER)];
    report.check(`W9 ${host}: a broken rotated entry is skipped, the held work and the readable parts come`,
      ['held-work-text', '항목29', 'previous-summary-text', 'knowledge-title'].every(text => mine.includes(text)), `len=${mine.length}`);
    report.check(`W10 ${host}: the same without held work`, !free.includes('held-work-text') && ['항목29', 'previous-summary-text', 'knowledge-title'].every(text => free.includes(text)), `len=${free.length}`);
  }

  const memoryContext = require('./core/memory-context');
  const { composeMemoryContext } = memoryContext;
  const compactionPath = require.resolve('./core/compaction-context');
  delete require.cache[compactionPath];
  memoryContext.composeMemoryContext = () => { throw new Error('unreadable memory'); };
  let failed = false;
  try { require('./core/compaction-context').buildCompactionContext(broken, { sessionId: SID }); } catch { failed = true; }
  memoryContext.composeMemoryContext = composeMemoryContext;
  delete require.cache[compactionPath];
  report.check('W11 Codex compaction: a context that could not be built leaves no record of the task as sent', failed && !readEvidence(broken, SID), JSON.stringify(readEvidence(broken, SID)));

  // A full project: a long goal and overview, so the logbook alone would take all that is left.
  const full = held('full-project', true);
  fs.writeFileSync(path.join(full, CRAB, 'project.md'), `# P\n\n${'overview line\n'.repeat(120)}\n## Goal\nOutcome: Done\nNot now: ${'y'.repeat(2200)}\nConfirmed: user, 2026-12-13\n`);
  const lists = ['knowledge-title', '## Open Discussions'];
  for (const [host, build, limit] of [['Claude', claude, 9500], ['Codex', compact, 9000]]) {
    const mine = build(full);
    report.check(`W12 ${host}, work held in a full project: the knowledge list and the open discussions come with the recent logbook`,
      ['held-work-text', '항목29', ...lists].every(text => mine.includes(text)) && mine.length <= limit, `len=${mine.length} ${mine.slice(-900)}`);
  }
  const roomy = held('roomy-project', true);
  fs.writeFileSync(path.join(roomy, CRAB, 'project.md'), `# P\n\n${'overview line\n'.repeat(120)}`);
  const roomyStart = claude(roomy);
  report.check('W15 the room of the two lists comes from the logbook, not from the previous summary', ['previous-summary-text', '항목29', ...lists].every(text => roomyStart.includes(text)), roomyStart.slice(-900));
  const free = claude(full, OTHER);
  report.check('W13 without held work the logbook goes first, as before', free.includes('항목29') && /Left out for the SessionStart budget:[^\n]*knowledge \([^\n]*open \(/.test(free), free.slice(-900));

  const many = project('many-documents', '# Logbook\n\n## 2026-12-05_1000 (local x)\n- tiny note\n');
  fs.mkdirSync(path.join(many, CRAB, 'investigation'), { recursive: true });
  fs.writeFileSync(path.join(many, CRAB, 'investigation', 'INDEX.md'), '| ID | Title | Status |\n|---|---|---|\n'
    + Array.from({ length: 90 }, (_, i) => `| I${100 + i} | ${'abc '.repeat(26)} | open |\n`).join(''));
  const listed = compact(many);
  report.check('W14 Codex without held work: a long document list keeps its newest documents at the end', ['I100: ', 'I189: ', 'tiny note'].every(text => listed.includes(text)) && listed.length <= 9000, `len=${listed.length}`);
}

// D241: an entry another session adds after this one started is brought when asked about, on every
// host; one that sums up this conversation alone is not, nor one its start carried.
{
  const { sessionKey, readSessionState } = require('./core/session-state');
  const { formatMemoryEntry } = require('./core/memory-entry');
  const { prepareDelta, finalizeDelta } = require('./core/delta-transaction');
  const OTHER = 'ffff1234-0000-4000-8000-000000000002';
  const textOf = result => { try { const out = JSON.parse(result.stdout); return JSON.stringify(out.hookSpecificOutput ? out.hookSpecificOutput.additionalContext || '' : out); } catch { return ''; } };
  const claude = (dir, script, event, extra) => textOf(h.runHook(root, script, [], { hook_event_name: event, session_id: SID, cwd: dir, ...extra }, dir));
  const agy = (dir, script, event, extra) => textOf(h.runHook(root, script, [], { hookEventName: event, conversationId: SID, workspacePaths: [dir], ...extra }, dir));
  const hosts = {
    claude: { start: dir => claude(dir, 'load-memory.js', 'SessionStart', { source: 'startup' }), ask: (dir, prompt) => claude(dir, 'inject-rules.js', 'UserPromptSubmit', { prompt }) },
    codex: { start: dir => claude(dir, 'adapters/codex/session-start.js', 'SessionStart', { source: 'startup' }), ask: (dir, prompt) => claude(dir, 'adapters/codex/user-prompt-submit.js', 'UserPromptSubmit', { prompt }) },
    agy: { start: dir => agy(dir, 'adapters/agy/session-start.js', 'SessionStart', {}), ask: (dir, prompt) => agy(dir, 'adapters/agy/pre-invocation.js', 'PreInvocation', { invocationNum: 0, lastUserInput: prompt }) },
  };
  // One automatic save (core/delta-transaction) of the given sessions' conversations.
  const save = (dir, sessions, summary) => {
    const index = h.readJson(memoryFile(dir, 'memory-index.json')) || {};
    index.sessionDelta = Object.fromEntries(sessions.map(id => [sessionKey(id), { pendingTs: '2026-12-01T00:00:00Z' }]));
    fs.writeFileSync(memoryFile(dir, 'memory-index.json'), JSON.stringify(index));
    fs.writeFileSync(memoryFile(dir, 'delta_temp.txt'), 'input');
    const job = prepareDelta(dir);
    fs.writeFileSync(job.summaryFile, summary);
    finalizeDelta(dir, job.jobId, job.summaryFile);
  };
  const later = (dir, minute, text) => fs.appendFileSync(memoryFile(dir, 'logbook.md'), formatMemoryEntry(text, new Date(Date.UTC(2026, 10, 1, 0, minute))).text);
  // Only the snippets: a prompt that names a logbook item also gets it as its Named Item.
  const snippets = text => text.split('## Relevant Memory Snippets')[1] || '';
  for (const host of Object.values(hosts)) { const { ask } = host; host.ask = (dir, prompt) => snippets(ask(dir, prompt)); }
  for (const [host, { start, ask }] of Object.entries(hosts)) {
    const dir = project(`other-${host}`, `# Logbook\n\n${entries(3)}`);
    report.check(`O1 ${host}: the start carries the recent logbook`, start(dir).includes('entry 2 about widgets'));
    later(dir, 5, '- 우편함 색을 파랑으로 정함');
    const asked = ask(dir, '우편함 색을 무엇으로 정했지?');
    report.check(`O2 ${host}: an entry another session added after the start is brought`, asked.includes('우편함 색을 파랑으로 정함'), asked.slice(-300));
    report.check(`O3 ${host}: once`, !ask(dir, '그 우편함 색을 다시 알려줘').includes('파랑으로 정함'));
    report.check(`O4 ${host}: an entry the start carried is not sent again`, ask(dir, 'what about the widgets and gadgets?') === '');
  }

  const dir = project('own-save', `# Logbook\n\n${entries(3)}`);
  hosts.claude.start(dir);
  save(dir, [SID], '- 등대 높이를 정함');
  report.check('O5 a save of this conversation alone is not brought back to it', !hosts.claude.ask(dir, '등대 높이는 어떻게 정했지?').includes('등대 높이를 정함'));
  report.check('O6 but another session gets it', snippets(textOf(h.runHook(root, 'inject-rules.js', [], { hook_event_name: 'UserPromptSubmit', session_id: OTHER, prompt: '등대 높이는 어떻게 정했지?', cwd: dir }, dir))).includes('등대 높이를 정함'));

  const mixed = project('mixed-save', `# Logbook\n\n${entries(3)}`);
  hosts.claude.start(mixed);
  save(mixed, [SID, OTHER], '- 풍차 날개를 바꿈');
  report.check('O7 a save of two conversations is brought to each: it holds the other one\'s part', hosts.claude.ask(mixed, '풍차 날개는 어떻게 됐지?').includes('풍차 날개를 바꿈'));
  const only = project('other-save', `# Logbook\n\n${entries(3)}`);
  hosts.claude.start(only);
  save(only, [OTHER], '- 분수 크기를 줄임');
  report.check('O8 a save of another conversation is brought', hosts.claude.ask(only, '분수 크기는 어떻게 됐지?').includes('분수 크기를 줄임'));

  // Saves by hand and agy's own save at the end of a turn.
  const hand = project('hand-save', `# Logbook\n\n${entries(3)}`);
  hosts.claude.start(hand);
  const summary = memoryFile(hand, 'manual-summary-own.txt');
  fs.writeFileSync(summary, '- 온실 온도를 정함');
  h.runHook(root, 'append-memory.js', [`--project-dir=${hand}`, `--summary-file=${summary}`], {}, hand, { CLAUDE_CODE_SESSION_ID: SID, CODEX_THREAD_ID: OTHER });
  report.check('O9 a summary this session saved by hand is not brought back to it', fs.readFileSync(memoryFile(hand, 'logbook.md'), 'utf8').includes('온실 온도') && !hosts.claude.ask(hand, '온실 온도는 어떻게 정했지?').includes('온실 온도를 정함'));
  const codexHand = project('codex-save', `# Logbook\n\n${entries(3)}`);
  hosts.codex.start(codexHand);
  h.runHook(root, 'codex-memory.js', ['save', '--title=온실', '--message=온실 온도를 정함', `--project-dir=${codexHand}`], {}, codexHand, { CODEX_THREAD_ID: SID, CLAUDE_CODE_SESSION_ID: OTHER });
  report.check('O10 nor one a Codex session saved', fs.readFileSync(memoryFile(codexHand, 'logbook.md'), 'utf8').includes('온실 온도') && !hosts.codex.ask(codexHand, '온실 온도는 어떻게 정했지?').includes('온실 온도를 정함'));

  // A compaction shortens the conversation: what an earlier prompt brought can come again.
  const compacted = project('compacted', `# Logbook\n\n## 2026-01-01_0100 (local x)\n- 돛단배 돛을 꿰맴\n\n${entries(40)}`);
  hosts.claude.start(compacted);
  const first = hosts.claude.ask(compacted, '돛단배 돛은 어떻게 했지?');
  claude(compacted, 'load-memory.js', 'SessionStart', { source: 'resume' });
  const resumed = hosts.claude.ask(compacted, '돛단배 돛은 어떻게 했더라?');
  claude(compacted, 'load-memory.js', 'SessionStart', { source: 'compact' });
  report.check('O11 a resume keeps the record; a compaction starts it again', first.includes('돛을 꿰맴') && !resumed.includes('돛을 꿰맴') && hosts.claude.ask(compacted, '돛단배 돛은 어떻게 했지?').includes('돛을 꿰맴'));
  report.check('O12 without held work the record names what a Codex compaction carried', (() => {
    const { loadedMemoryHeadings } = require('./core/memory-context');
    const context = JSON.parse(h.runHook(root, 'adapters/codex/post-compact.js', [], { hook_event_name: 'PostCompact', session_id: SID, cwd: compacted, trigger: 'auto' }, compacted).stdout).hookSpecificOutput.additionalContext;
    const carried = loadedMemoryHeadings(context);
    return carried.length > 0 && JSON.stringify(readSessionState(compacted, SID, 'injected-snippets').headings) === JSON.stringify(carried);
  })());
}

// AC-5: relevant snippets skip what SessionStart already loads, and neither hook
// writes a file but the session's own record of what it was given.
{
  const OLD = '2026-09-01_0100 (local 08-31_1800)';
  const logbook = `# Logbook\n\n## ${OLD}\n- old widgets work in the gadget module\n\n${entries(20)}`;
  const dir = project('snippets', logbook);
  const listFiles = base => fs.readdirSync(base, { withFileTypes: true }).flatMap(e => e.isDirectory() ? listFiles(path.join(base, e.name)) : [path.join(base, e.name)]);
  const before = listFiles(path.join(dir, CRAB)).map(f => `${f}:${fs.statSync(f).mtimeMs}`).sort();
  (async () => {
    const { context } = await require('./load-memory').main({ hookData: { hook_event_name: 'SessionStart', source: 'startup', session_id: SID }, projectDir: dir, emit: false });
    const { recentLogbookHeadings, loadedMemoryHeadings } = require('./core/memory-context');
    const recent = recentLogbookHeadings(logbook);
    const inContext = loadedMemoryHeadings(context);
    report.check('L1 the recomputed Recent Sessions headings match what SessionStart loaded, and exclude the old entry',
      recent.length > 0 && inContext.every(h => recent.includes(h)) && !recent.includes(OLD), `recent=${recent.length} context=${inContext.length} old=${recent.includes(OLD)}`);
    const { getRelevantMemorySnippets } = require('./inject-rules');
    const snippet = getRelevantMemorySnippets(dir, 'tell me about the widgets and gadgets work') || '';
    const loadedShown = recent.filter(heading => snippet.includes(`### ${heading}`));
    report.check('L2 snippets skip the entries SessionStart loads and can still offer an older one', loadedShown.length === 0 && snippet.includes(`### ${OLD}`),
      `loadedShown=${loadedShown.join(',')} snippet=${snippet.slice(0, 160)}`);
    const after = listFiles(path.join(dir, CRAB)).map(f => `${f}:${fs.statSync(f).mtimeMs}`).sort();
    const added = after.filter(file => !before.includes(file));
    report.check('L3 SessionStart and the snippet lookup write only the record of the entries the start carried',
      before.every(file => after.includes(file)) && added.length === 1 && added[0].includes('injected-snippets.json'), added.join(' '));
    for (const check of lateChecks) await check();
    report.finish();
  })().catch(error => { report.check('L0 snippet cases ran', false, error.stack); report.finish(); });
}
