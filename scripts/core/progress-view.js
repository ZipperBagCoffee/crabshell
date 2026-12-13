'use strict';

// D222_T003: the progress board, item detail, history, evidence and the per-task resume
// preview, all rendered from one getProgress() result (core/progress.js, D222 shared
// interface). Pure functions: no file reads, no writes, never throw on partial input, so
// the hooks (T004) can call renderResume on whatever the lookup returned.
//
// Reading order on the board (D222 Plan, Reader Structure): what needs a decision → current
// work → what works now → what changed. Empty groups are left out. Scope notices (what was
// read, records that disagree, nothing to check) come right under the title because they
// change how every line below is read.

const { COMPLETION_STATUSES, TERMINAL_STATUSES } = require('./doc-types');
const { SNIPPET_CAP_CHARS, SESSION_START_MAX_CHARS } = require('./memory-budgets');
const { keepHead } = require('./cut');
// D226: the project goal header and a task's goal line are rendered by the goal module (pure
// functions; the caller passes what it read).
const { formatDocGoal, renderProjectGoal } = require('./project-memory');

// One line of evidence text on the board; the full text is in the detail view and the
// source. A parameter with this default (options.lineChars), not a product limit.
const DEFAULT_LINE_CHARS = 160;
// History entries the detail view shows before pointing to the history view (options.historyCount).
const DEFAULT_DETAIL_HISTORY = 5;

// The evidence kinds T001 emits are not fixed by the shared interface, so every kind is
// read through this one table, first match wins. A kind no row matches counts as
// "record": never as a decision, a check or a release.
const KIND_GROUPS = [
  ['correction', /correct|정정/i],
  ['release', /release|deploy|배포/i],
  ['verification', /verif|검증/i],
  ['decision', /decision|decide|결정/i],
  ['result', /result|execution|실행|결과/i],
  ['proposal', /propos|제안/i],
];

// The status a file-only observation carries (D222 shared interface).
const CHANGED_STATUS = 'changed';
// Terminal statuses that are not a completion: the work was dropped, so the board leaves it out.
const DROPPED_STATUSES = new Set([...TERMINAL_STATUSES].filter(status => !COMPLETION_STATUSES.has(status)));

const STRINGS = {
  ko: {
    title: '프로젝트 진행 상황',
    checkedAt: '확인 시점',
    basis: '기준',
    since: '이후',
    until: '까지',
    scope: '확인한 범위',
    scopeComplete: '연결된 기록을 모두 읽었습니다.',
    incomplete: '아직 읽지 않은 기록이 있습니다. 아래 내용이 최신이 아닐 수 있습니다.',
    conflictNotice: '기록이 서로 다릅니다',
    noEvidence: '확인할 근거가 없습니다',
    saveFailed: '저장하지 못했습니다',
    legacy: '기존 방식으로 불러왔습니다',
    empty: '아직 기록된 작업이 없습니다.',
    emptyRange: '이 기준에 해당하는 작업이 없습니다.',
    decide: '결정이 필요한 일',
    current: '현재 작업',
    available: '지금 가능한 일',
    changes: '달라진 점',
    needed: '필요한 판단',
    decider: '결정할 사람',
    inProgress: '진행 중',
    awaitingCheck: '확인 대기',
    changedOnly: '변경 확인',
    unconfirmed: '미확인 일지',
    failed: '검증 실패',
    closed: '논의 종료',
    missing: '원문을 찾을 수 없습니다.',
    page: (page, count) => `${page}/${count}쪽 · --page=번호 · 전체 보기 --all`,
    blocked: '막힌 이유',
    next: '다음 행동',
    partial: '일부만 가능',
    verified: '확인 완료',
    released: '배포됨',
    decision: '결정',
    result: '결과',
    previous: '이전 결정',
    currentDecision: '현재 결정',
    changeSource: '변경 근거',
    source: '원문',
    footer: '작업 이름이나 번호로 이어서 보기, 근거 보기, 이력 보기, 연결 바로잡기를 요청할 수 있습니다.',
    status: '상태',
    aliases: '다른 이름',
    files: '관련 파일',
    sources: '근거',
    history: '이력',
    moreHistory: n => `이전 이력 ${n}건은 이력 보기에서 볼 수 있습니다.`,
    updatedAt: '최근 변경',
    notFound: q => (q ? `"${q}"에 해당하는 작업을 찾지 못했습니다.` : '작업을 지정해 주세요.'),
    choose: '여러 작업이 해당될 수 있습니다. 어느 작업인지 골라 주세요.',
    noHistory: '이 범위에 기록된 이력이 없습니다.',
    resumeTitle: t => `${t} 작업 재개`,
    resumeChoose: '요청이 여러 작업에 해당될 수 있다. 어느 작업인지 요청에서 확인한다',
    resumeIncomplete: '아직 읽지 않은 기록이 있어 최신 결정이 아닐 수 있다.',
    resumeConflict: '기록이 서로 다르다. 확인 전까지 어느 쪽도 현재 결정으로 확정하지 않는다',
    resumeAuthority: '작업 선택은 수정·배포 권한이 아니다. 권한은 현재 요청에서 확인한다.',
    goalContribution: '목표 기여',
    kinds: { correction: '정정', release: '배포', verification: '검증', decision: '결정', result: '결과', proposal: '제안', record: '기록' },
    unknownDate: '날짜 없음',
  },
  en: {
    title: 'Project progress',
    checkedAt: 'checked',
    basis: 'basis',
    since: 'onward',
    until: 'and earlier',
    scope: 'What was read',
    scopeComplete: 'All linked records were read.',
    incomplete: 'Some records have not been read yet. What follows may not be the latest.',
    conflictNotice: 'Records disagree',
    noEvidence: 'No evidence to check',
    saveFailed: 'Could not save',
    legacy: 'Loaded the previous way',
    empty: 'No work has been recorded yet.',
    emptyRange: 'No work matches this basis.',
    decide: 'Needs a decision',
    current: 'Current work',
    available: 'Works now',
    changes: 'What changed',
    needed: 'Decision needed',
    decider: 'Decided by',
    inProgress: 'In progress',
    awaitingCheck: 'Waiting for a check',
    changedOnly: 'Change seen',
    unconfirmed: 'Unconfirmed note',
    failed: 'Check failed',
    closed: 'Discussion concluded',
    missing: 'The original source is missing.',
    page: (page, count) => `Page ${page}/${count} · --page=N · Show all with --all`,
    blocked: 'Blocked by',
    next: 'Next step',
    partial: 'Partly works',
    verified: 'Checked',
    released: 'Released',
    decision: 'Decision',
    result: 'Result',
    previous: 'Earlier decision',
    currentDecision: 'Current decision',
    changeSource: 'Changed by',
    source: 'source',
    footer: 'Ask by work name or number to continue it, see its evidence or history, or fix a wrong link.',
    status: 'Status',
    aliases: 'Other names',
    files: 'Files',
    sources: 'Evidence',
    history: 'History',
    moreHistory: n => `${n} earlier history entries are in the history view.`,
    updatedAt: 'Last change',
    notFound: q => (q ? `No work matches "${q}".` : 'Name the work item.'),
    choose: 'More than one work item may match. Pick one.',
    noHistory: 'No history recorded in this range.',
    resumeTitle: t => `Resuming ${t}`,
    resumeChoose: 'The request may mean more than one work item. Confirm which one from the request',
    resumeIncomplete: 'Some records are unread, so this may not be the latest decision.',
    resumeConflict: 'Records disagree. Treat neither as the current decision until it is confirmed',
    resumeAuthority: 'Picking a work item grants no right to edit or release; take that from the current request.',
    goalContribution: 'Goal',
    kinds: { correction: 'correction', release: 'release', verification: 'check', decision: 'decision', result: 'result', proposal: 'proposal', record: 'record' },
    unknownDate: 'no date',
  },
};

function strings(lang) {
  return STRINGS[lang] || STRINGS.en;
}

function text(value) {
  return value == null ? '' : String(value).trim();
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function firstLine(value, limit) {
  const line = text(value).split(/\r?\n/).map(part => part.trim()).find(Boolean) || '';
  return safeHead(line, limit);
}

function safeHead(line, limit) {
  if (line.length <= limit) return line;
  // A cut may shorten prose but must never produce a partial Markdown target.
  const plain = line.replace(/\[([^\]]+)\]\((?:<[^>]*>|[^)]*)\)/g, '$1');
  return keepHead(plain, limit);
}

function kindGroup(kind) {
  const value = text(kind);
  if (!value) return 'record';
  for (const [group, pattern] of KIND_GROUPS) if (pattern.test(value)) return group;
  return 'record';
}

function dateOf(value) {
  return text(value).slice(0, 10);
}

function displayTime(value) {
  return text(value).slice(0, 16).replace('T', ' ');
}

function inRange(date, range) {
  if (!range.since && !range.until) return true;
  const day = dateOf(date);
  if (!day) return false;
  if (range.since && day < dateOf(range.since)) return false;
  if (range.until && day > dateOf(range.until)) return false;
  return true;
}

// "path#Lline" as a Markdown link; angle brackets keep spaces and parentheses in a path.
function link(entry, options, label) {
  const source = text(entry && entry.source).replace(/\\/g, '/');
  if (!source) return '';
  if (source.startsWith('change:')) return `\`${source.slice('change:'.length)}\``;
  const base = text(options && options.linkBase).replace(/\\/g, '/').replace(/\/+$/, '');
  const full = base ? `${base}/${source}` : source;
  const line = Number(entry.line) > 0 ? `#L${Number(entry.line)}` : '';
  const target = /[\s()<>]/.test(full) ? `<${full}${line}>` : `${full}${line}`;
  return `[${label || `${source}${line ? `:${Number(entry.line)}` : ''}`}](${target})`;
}

function itemHistory(item) {
  return list(item && item.history).filter(entry => entry && typeof entry === 'object');
}

function name(item) {
  return text(item.title) || text(item.id);
}

/**
 * Which board group an item belongs to, with its sub-label; null leaves it off the board.
 * "Works now" needs evidence that it works: released needs a release record, checked a
 * verified status or a check record on finished work, partly works a check record on work
 * still open. A finished status with no check is still current work waiting for a check
 * (D222 Plan: work where only a check is left stays under current work).
 */
function stageOf(item) {
  const status = text(item && item.status).toLowerCase();
  if (item.conflict || (text(item.owner) && text(item.blocker))) return { group: 'decide' };
  if (DROPPED_STATUSES.has(status)) return null;
  if (item.unconfirmed) return { group: 'current', label: 'unconfirmed' };
  let checked = false;
  let released = false;
  let failure = null;
  for (const entry of itemHistory(item)) {
    const kind = kindGroup(entry.kind);
    if (entry.stale) continue;
    if (kind === 'release') released = true;
    if (kind === 'verification') {
      if (entry.status === 'fail' || /\bfailed\b|실패/i.test(entry.text)) { failure = entry; checked = false; released = false; }
      else if (entry.status === 'pass' || (!entry.status && /(?:\bchecked\b|확인)\s*$/i.test(entry.text) && !/not checked|미확인/i.test(entry.text))) {
        if (failure && failure.date === entry.date) continue;
        failure = null;
        checked = true;
      }
    }
    if (['decision', 'correction', 'result'].includes(kind) || ['observed', 'blocker', 'next'].includes(entry.kind)) {
      checked = false;
      released = false;
    }
  }
  if (failure) return { group: 'current', label: 'failed' };
  if (released) return { group: 'available', label: 'released' };
  if (status === 'concluded') return { group: 'changes', label: 'closed' };
  if (COMPLETION_STATUSES.has(status) && checked) return { group: 'available', label: 'verified' };
  if (COMPLETION_STATUSES.has(status)) return { group: 'current', label: 'awaitingCheck' };
  if (checked && status !== CHANGED_STATUS) return { group: 'available', label: 'partial' };
  if (status === CHANGED_STATUS) return { group: 'current', label: 'changedOnly' };
  if (text(item.blocker)) return { group: 'current', label: 'blocked' };
  if (text(item.result)) return { group: 'current', label: 'awaitingCheck' };
  return { group: 'current', label: 'inProgress' };
}

// The decision entries (decisions and corrections) of an item, oldest first.
function decisionTrail(item) {
  return [...list(item.noteDecisions), ...itemHistory(item).filter(entry => entry.kind === 'superseded' || ['decision', 'correction'].includes(kindGroup(entry.kind)))];
}

// A settled change only: records that disagree are shown under "needs a decision" with both
// sources, never here as if one of them were the current decision.
function changeOf(item, range) {
  if (item.conflict) return null;
  const trail = decisionTrail(item);
  if (trail.length < 2) return null;
  const last = trail[trail.length - 1];
  if (!inRange(last.date, range)) return null;
  const previous = trail.slice(0, -1).reverse().find(entry => entry.text !== last.text);
  return previous ? { previous, last } : null;
}

function itemInRange(item, range) {
  if (!range.since && !range.until) return true;
  return inRange(item.updatedAt, range) || itemHistory(item).some(entry => inRange(entry.date, range));
}

function sourceLine(item, options, s) {
  const first = list(item.relevant)[0] || list(item.sources)[0];
  const value = first ? link(first, options, s.source) : '';
  return value ? `  ${value}` : '';
}

function idTag(item) {
  return text(item.id) && !item.id.startsWith('note:') && text(item.id) !== text(item.title) ? ` (\`${text(item.id)}\`)` : '';
}

function field(label, value) {
  return value ? `  ${label}: ${value}` : '';
}

function compact(lines) {
  return lines.filter(Boolean);
}

/**
 * The first date in the evidence where a release record names this version, or ''.
 * Used to switch the board's basis to "since release X".
 * @param {object} progress getProgress() result
 * @param {string} version release name as written in the records, with or without a leading v
 */
function findRelease(progress, version) {
  const wanted = text(version).replace(/^v/i, '');
  if (!wanted) return '';
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('(^|[^0-9A-Za-z.])v?' + escaped + '(?![0-9A-Za-z]|\\.[0-9])', 'i');
  const dates = [];
  for (const item of list(progress && progress.items)) {
    for (const entry of itemHistory(item)) {
      if (kindGroup(entry.kind) !== 'release') continue;
      if (pattern.test(`${text(entry.title)} ${text(entry.text)}`) && dateOf(entry.date)) dates.push(dateOf(entry.date));
    }
  }
  return dates.sort()[0] || '';
}

function headerLines(progress, options, s) {
  const parts = [s.title];
  if (text(options.projectName)) parts.push(text(options.projectName));
  if (text(progress.asOf)) parts.push(`${s.checkedAt} ${displayTime(progress.asOf)}`);
  const lines = [`# ${parts.join(' · ')}`];
  const basis = [];
  if (text(options.basisLabel)) basis.push(text(options.basisLabel));
  if (text(options.since)) basis.push(`${dateOf(options.since)} ${s.since}`);
  if (text(options.until)) basis.push(`${dateOf(options.until)} ${s.until}`);
  if (basis.length) lines.push('', `${s.basis}: ${basis.join(', ')}`);
  return lines;
}

const EN_WARNINGS = {
  'record-mismatch': 'The logbook and document disagree.',
  'status-mismatch': 'The list and document show different statuses.',
  conflict: 'Corrections of the same evidence disagree.',
  duplicate: 'The same work ID occurs more than once.',
  'missing-document': 'A listed document is missing.',
  'missing-index': 'A document has no list entry.',
  'unverified-done': 'Finished work lacks a passing check.',
  'unlinked-records': 'Review the unconfirmed logbook entries.',
  'source-missing': 'The original source is missing. The correction was preserved.',
  'source-changed': 'The original source changed after the correction.',
  'save-failed': 'Could not save the index.',
  'reader-missing': 'The source reader is unavailable.',
  'index-newer': 'The index uses a newer format.',
  'changes-unread': 'Some corrections could not be read.',
  'store-failed': 'The index could not be loaded. Showing the original records.',
  'list-failed': 'Could not list the sources.',
  'read-failed': 'Could not read some sources.',
  partial: 'Only some sources were read.',
  stale: 'Cached sources have changed.',
  unread: 'Some records have not been read.',
  unreadable: 'Some records could not be read.',
};

function warningText(warning, lang) {
  if (lang === 'en' && EN_WARNINGS[warning?.code]) return EN_WARNINGS[warning.code];
  if (warning && typeof warning === 'object') return text(warning.message || warning.text || JSON.stringify(warning));
  return text(warning);
}

function noticeLines(progress, items, options, s) {
  const notices = [];
  const notice = options.notices || {};
  for (const [key, label] of [['saveFailed', s.saveFailed], ['legacy', s.legacy]]) {
    if (!notice[key]) continue;
    const reason = notice[key] === true ? '' : text(notice[key]);
    notices.push(`**${label}**${reason ? `: ${reason}` : ''}`);
  }
  notices.push(`**${s.scope}:** ${progress.complete === true ? s.scopeComplete : s.incomplete}`);
  const ids = new Set(items.map(item => item.id));
  const groups = new Map();
  for (const warning of list(progress.warnings)) {
    const id = warning.target || warning.id;
    if (id && !ids.has(id)) continue;
    const value = warningText(warning, options.lang);
    const key = warning.code || value;
    if (!groups.has(key)) groups.set(key, { value, ids: new Set() });
    groups.get(key).ids.add(id);
  }
  for (const { value, ids } of groups.values()) if (value) notices.push(`- ${firstLine(value, options.lineChars)} (${ids.size})`);
  const summarize = values => values.length === 1 ? values[0] : String(values.length);
  const conflicts = items.filter(item => item.conflict).map(name);
  if (conflicts.length) notices.push(`**${s.conflictNotice}:** ${summarize(conflicts)}`);
  const unsourced = items.filter(item => !list(item.sources).length && stageOf(item)).map(name);
  if (unsourced.length) notices.push(`**${s.noEvidence}:** ${summarize(unsourced)}`);
  return notices;
}

function conflictText(item, options, s) {
  const evidence = list(item.rivals).length ? item.rivals : decisionTrail(item).slice(-2);
  return evidence.map(entry => `${firstLine(entry.kind === 'document' ? entry.status || entry.text : entry.text, options.lineChars)} ${link(entry, options, s.source)}`.trim())
    .join(' / ');
}

function decideEntry(item, options, s) {
  const limit = options.lineChars;
  return compact([
    `- **${name(item)}**${idTag(item)}`,
    field(s.needed, firstLine(item.blocker, limit)),
    item.conflict ? field(s.conflictNotice, conflictText(item, options, s)) : '',
    field(s.decider, text(item.owner)),
    field(s.next, firstLine(item.next, limit)),
    sourceLine(item, options, s),
  ]).join('\n');
}

function currentEntry(item, stage, options, s) {
  const limit = options.lineChars;
  if (item.unconfirmed) {
    const last = itemHistory(item).at(-1);
    const label = item.id ? name(item) : s.unconfirmed;
    return `- **${label}** · ${item.id ? s.unconfirmed + ' · ' : ''}${dateOf(last?.date) || s.unknownDate} · ${firstLine(last?.text, limit)} ${link(last, options, s.source)} (${item.history.length})`;
  }
  return compact([
    `- **${name(item)}**${idTag(item)} · ${s[stage.label]}`,
    field(s.decision, firstLine(item.decision, limit) + (item.recordedDecision ? ` (${dateOf(item.noteDecisions.at(-1).date)})` : '')),
    field(s.result, firstLine(item.result, limit)),
    stage.label === 'changedOnly' ? field(s.files, list(item.files).map(text).filter(Boolean).join(', ')) : '',
    field(s.blocked, firstLine(item.blocker, limit)),
    field(s.next, firstLine(item.next, limit)),
    sourceLine(item, options, s),
  ]).join('\n');
}

function availableEntry(item, stage, options, s) {
  const limit = options.lineChars;
  const what = firstLine(item.result, limit) || firstLine(item.decision, limit);
  return compact([
    `- **${name(item)}**${idTag(item)} · ${s[stage.label]}${what ? ` · ${what}` : ''}`,
    field(s.next, firstLine(item.next, limit)),
    sourceLine(item, options, s),
  ]).join('\n');
}

function changeEntry(item, change, options, s) {
  const limit = options.lineChars;
  const previousDate = dateOf(change.previous.date) || s.unknownDate;
  const lastDate = dateOf(change.last.date) || s.unknownDate;
  return compact([
    `- **${name(item)}**${idTag(item)}`,
    field(s.previous, `${firstLine(change.previous.text, limit)} (${previousDate}) ${link(change.previous, options, s.source)}`.trim()),
    field(s.currentDecision, `${firstLine(item.decision, limit) || firstLine(change.last.text, limit)} (${lastDate})`),
    field(s.changeSource, `${s.kinds[kindGroup(change.last.kind)]} ${link(change.last, options, s.source)}`.trim()),
  ]).join('\n');
}

function normalizedOptions(options) {
  const lineChars = Number(options && options.lineChars) > 0 ? Number(options.lineChars) : DEFAULT_LINE_CHARS;
  return { ...(options || {}), lineChars };
}

function asProgress(progress) {
  return progress && typeof progress === 'object' ? progress : {};
}

/**
 * The Markdown progress board.
 * @param {object} progress getProgress() result: {items, complete, warnings, asOf}
 * @param {{lang?: string, projectName?: string, since?: string, until?: string, basisLabel?: string,
 *   linkBase?: string, lineChars?: number, notices?: {saveFailed?: string|boolean, legacy?: string|boolean},
 *   projectGoal?: object}} [options] projectGoal: core/project-memory parseProjectGoal() result;
 *   a confirmed goal is shown under the title and notices, before the groups (D226)
 * @returns {string}
 */
function renderBoard(progress, options = {}) {
  const opts = normalizedOptions(options);
  const s = strings(opts.lang || 'ko');
  const data = asProgress(progress);
  const range = { since: opts.since, until: opts.until };
  const allItems = list(data.items).filter(item => item && typeof item === 'object');
  const items = allItems.filter(item => itemInRange(item, range));
  const out = [...headerLines(data, opts, s), '', ...noticeLines(data, items, opts, s)];
  const goalHeader = opts.projectGoal && opts.projectGoal.confirmed === true
    ? renderProjectGoal(opts.projectGoal, { purpose: 'board', lang: opts.lang || 'ko' }) : '';
  if (goalHeader) out.push('', goalHeader);

  const groups = { decide: [], current: [], available: [], changes: [] };
  for (const item of items) {
    const stage = stageOf(item);
    if (!stage) continue;
    if (stage.group === 'decide') groups.decide.push(decideEntry(item, opts, s));
    else if (stage.group === 'current') groups.current.push(currentEntry(item, stage, opts, s));
    else if (stage.group === 'available') groups.available.push(availableEntry(item, stage, opts, s));
    else if (!changeOf(item, range)) groups.changes.push(currentEntry(item, stage, opts, s));
  }
  const changes = items.map(item => [item, changeOf(item, range)]).filter(([, change]) => change)
    .map(([item, change]) => changeEntry(item, change, opts, s));

  groups.changes.push(...changes);
  const sections = Object.entries(groups)
    .filter(([, entries]) => entries.length);
  if (!sections.length) {
    out.push('', allItems.length ? s.emptyRange : s.empty);
    return out.join('\n');
  }
  // Allocate space to all non-empty groups. Keep entries and their links whole,
  // even when a single entry exceeds the preferred page size.
  const limit = opts.all ? Infinity : opts.maxChars || SESSION_START_MAX_CHARS;
  const headings = sections.map(([key, entries]) => `## ${s[key]} (${entries.length})`);
  const count = sections.reduce((n, [, entries]) => n + entries.length, 0);
  const fixed = [...out, ...headings, s.page(count, count), s.footer].join('\n\n').length;
  const share = Math.max(1, Math.floor((limit - fixed) / sections.length));
  const pages = sections.map(([, entries]) => {
    const parts = [[]];
    let used = 0;
    for (const entry of entries) {
      if (used && used + entry.length > share) { parts.push([]); used = 0; }
      parts.at(-1).push(entry);
      used += entry.length + 1;
    }
    return parts;
  });
  const total = Math.max(...pages.map(section => section.length));
  const page = opts.all ? 1 : Math.min(total, Math.max(1, opts.page || 1));
  if (total > 1) out.push('', s.page(page, total));
  pages.forEach((section, i) => {
    const entries = section[page - 1];
    if (entries) out.push('', headings[i], '', entries.join('\n'));
  });
  out.push('', s.footer);
  return out.join('\n');
}

function candidateLines(progress) {
  return list(progress.candidates).filter(item => item && typeof item === 'object')
    .map(item => `- **${name(item)}**${idTag(item)}${text(item.status) ? ` · ${text(item.status)}` : ''}`);
}

// The item a detail view is about, or the text that says why there is none.
function selectedOrMessage(progress, options, s) {
  const data = asProgress(progress);
  if (data.selected && typeof data.selected === 'object') return { item: data.selected };
  if (list(data.candidates).length === 1 && data.candidates[0]?.unconfirmed) return { item: data.candidates[0] };
  const candidates = candidateLines(data);
  if (candidates.length) return { message: [s.choose, '', ...candidates].join('\n'), ambiguous: true };
  return { message: s.notFound(text(options.query)), notFound: true };
}

function historyLine(entry, options, s) {
  const date = dateOf(entry.date) || s.unknownDate;
  const what = firstLine(entry.text, options.lineChars) || firstLine(entry.title, options.lineChars);
  return `- ${date} · ${s.kinds[kindGroup(entry.kind)]} · ${what} ${link(entry, options, s.source)}`.trim();
}

/**
 * One work item in full: status as written in the source, decision, result, blocker, next
 * step, who decides, other names, files, evidence links and recent history.
 * @param {object} progress getProgress({query}) result
 * @param {object} [options] renderBoard options plus {query, historyCount}
 * @returns {string}
 */
function renderDetail(progress, options = {}) {
  const opts = normalizedOptions(options);
  const s = strings(opts.lang || 'ko');
  const picked = selectedOrMessage(progress, opts, s);
  if (!picked.item) return picked.message;
  const item = picked.item;
  const history = itemHistory(item);
  const shown = Number(opts.historyCount) > 0 ? Number(opts.historyCount) : DEFAULT_DETAIL_HISTORY;
  const recent = history.slice(-shown);
  const notices = [];
  if (asProgress(progress).complete !== true) notices.push(`**${s.scope}:** ${s.incomplete}`);
  for (const warning of list(progress.warnings)) {
    if (item.id !== (warning.target || warning.id)) continue;
    const refs = list(warning.sources).map(entry => link(entry, opts)).filter(Boolean);
    notices.push(`- ${warningText(warning, opts.lang)} ${refs.join(', ')}`.trim());
  }
  if (item.unconfirmed) notices.push(`**${s.unconfirmed}**`);
  if (item.conflict) notices.push(`**${s.conflictNotice}:** ${conflictText(item, opts, s)}`);
  if (!list(item.sources).length) notices.push(`**${s.noEvidence}**`);
  const out = [`# ${name(item)}${idTag(item)}`];
  if (notices.length) out.push('', ...notices);
  const fields = compact([
    field(s.status, text(item.status)),
    field(s.decision, text(item.decision)),
    field(s.result, text(item.result)),
    field(s.blocked, text(item.blocker)),
    field(s.next, text(item.next)),
    field(s.decider, text(item.owner)),
    field(s.aliases, list(item.aliases).map(text).filter(Boolean).join(', ')),
    field(s.files, list(item.files).map(text).filter(Boolean).join(', ')),
    field(s.updatedAt, displayTime(item.updatedAt)),
  ]).map(value => `-${value.slice(1)}`);
  if (fields.length) out.push('', ...fields);
  const sources = list(item.sources).map(entry => link(entry, opts)).filter(Boolean);
  if (sources.length) out.push('', `## ${s.sources}`, '', ...sources.map(value => `- ${value}`));
  if (recent.length) {
    out.push('', `## ${s.history}`, '', ...recent.map(entry => historyLine(entry, opts, s)));
    if (history.length > recent.length) out.push('', s.moreHistory(history.length - recent.length));
  }
  return out.join('\n');
}

/**
 * Every history entry of one item, oldest first, inside the date range.
 * @param {object} progress getProgress({query}) result
 * @param {object} [options] {lang, since, until, linkBase, lineChars, query}
 * @returns {string}
 */
function renderHistory(progress, options = {}) {
  const opts = normalizedOptions(options);
  const s = strings(opts.lang || 'ko');
  const picked = selectedOrMessage(progress, opts, s);
  if (!picked.item) return picked.message;
  const item = picked.item;
  const range = { since: opts.since, until: opts.until };
  const entries = itemHistory(item).filter(entry => inRange(entry.date, range));
  const head = `# ${name(item)}${idTag(item)} · ${s.history}`;
  if (!entries.length) return [head, '', s.noHistory].join('\n');
  return [head, '', ...entries.map(entry => historyLine(entry, opts, s))].join('\n');
}

/**
 * The evidence behind one item: each source link with the text recorded there.
 * @param {object} progress getProgress({query}) result
 * @param {object} [options] {lang, linkBase, lineChars, query}
 * @returns {string}
 */
function renderEvidence(progress, options = {}) {
  const opts = normalizedOptions(options);
  const s = strings(opts.lang || 'ko');
  const picked = selectedOrMessage(progress, opts, s);
  if (!picked.item) return picked.message;
  const item = picked.item;
  const head = `# ${name(item)}${idTag(item)} · ${s.sources}`;
  const sources = list(item.sources);
  if (!sources.length) return [head, '', `**${s.noEvidence}**`].join('\n');
  const history = new Map();
  for (const h of itemHistory(item)) {
    for (const entry of [h, ...list(h.alsoIn)]) history.set(`${entry.source}:${entry.line}`, h);
  }
  const lines = sources.map(entry => {
    const match = history.get(`${entry.source}:${entry.line}`);
    const quote = match ? firstLine(match.text, opts.lineChars) : '';
    const kind = match ? `${s.kinds[kindGroup(match.kind)]} · ` : '';
    return `- ${link(entry, opts)}${quote ? ` · ${kind}${quote}` : ''}`;
  });
  return [head, '', ...lines].join('\n');
}

// Fit lines into a character budget without dropping any line whole: short lines keep their
// full length and the room they leave goes to the longer ones; each cut is marked.
function fitLines(lines, limit) {
  const room = Math.max(0, limit - (lines.length - 1));
  const caps = new Array(lines.length);
  let left = room;
  const order = lines.map((value, i) => i).sort((a, b) => lines[a].length - lines[b].length);
  order.forEach((i, rank) => {
    const share = Math.floor(left / (order.length - rank));
    caps[i] = Math.min(lines[i].length, share);
    left -= caps[i];
  });
  return lines.map((value, i) => safeHead(value, caps[i])).filter(Boolean).join('\n');
}

/**
 * The short text an AI gets when it resumes one work item: the title, then what limits how
 * far it can be trusted (records that disagree, records not read), then the current
 * decision, result, blocker, next step, evidence links and the authority line. Earlier
 * decisions stay out unless they disagree. Every line keeps a share of maxChars, so a long
 * decision cannot push the caveats or the evidence out. '' when nothing applies, so a hook
 * can skip it. Never throws.
 * @param {object} progress getProgress({query, activeId}) result
 * @param {{lang?: string, maxChars?: number, linkBase?: string, taskGoal?: object}} [options] maxChars
 *   defaults to the prompt snippet cap (core/memory-budgets SNIPPET_CAP_CHARS); taskGoal: the
 *   item's contribution to the project goal (core/project-memory readDocGoal), one line (D226)
 * @returns {string}
 */
function renderResume(progress, { lang = 'ko', maxChars, linkBase, taskGoal } = {}) {
  try {
    const s = strings(lang);
    const limit = Number(maxChars) > 0 ? Number(maxChars) : SNIPPET_CAP_CHARS;
    const opts = { linkBase, lineChars: limit };
    const data = asProgress(progress);
    const item = data.selected && typeof data.selected === 'object' ? data.selected
      : list(data.candidates).length === 1 && data.candidates[0]?.unconfirmed ? data.candidates[0] : null;
    let lines;
    if (item) {
      const status = text(item.status);
      const refs = list(item.relevant).length ? item.relevant : list(item.sources);
      const sources = refs.map(entry => link(entry, opts, s.source)).filter(Boolean);
      const last = itemHistory(item).at(-1);
      const noteDate = item.recordedDecision ? dateOf(item.noteDecisions.at(-1).date) : '';
      lines = compact([
        `**${s.resumeTitle(name(item))}**${idTag(item)}${status ? ` · ${s.status} ${status}` : ''}`,
        item.conflict ? `${s.resumeConflict}: ${conflictText(item, opts, s)}` : '',
        item.missing ? s.missing : '',
        data.complete !== true ? s.resumeIncomplete : '',
        item.unconfirmed && last ? `${s.unconfirmed} (${dateOf(last.date) || s.unknownDate}): ${text(last.text)}` : '',
        text(item.decision) ? `${s.currentDecision}: ${text(item.decision)}${noteDate ? ` (${noteDate})` : ''}` : '',
        text(item.result) ? `${s.result}: ${text(item.result)}` : '',
        text(item.blocker) ? `${s.blocked}: ${text(item.blocker)}` : '',
        text(item.next) ? `${s.next}: ${text(item.next)}` : '',
        text(item.owner) ? `${s.decider}: ${text(item.owner)}` : '',
        status === CHANGED_STATUS && list(item.files).length ? `${s.files}: ${list(item.files).map(text).join(', ')}` : '',
        taskGoal && taskGoal.kind && taskGoal.kind !== 'unset' ? `${s.goalContribution}: ${formatDocGoal(taskGoal, lang)}` : '',
        s.resumeAuthority,
      ]);
      // Reserve enough room for the relevant source links. On a narrow budget,
      // use complete project-relative paths or leave a link out as a unit.
      let source = sources.length ? `${s.sources}: ${sources.join(', ')}` : s.noEvidence;
      const budget = Math.max(0, limit - lines.reduce((n, line) => n + Math.min(line.length, s.resumeAuthority.length) + 1, 0));
      if (source.length > budget && refs.length) {
        const compactRefs = refs.map(ref => link(ref, {}, s.source)).filter(Boolean);
        while (compactRefs.length && `${s.sources}: ${compactRefs.join(', ')}`.length > budget) compactRefs.pop();
        source = compactRefs.length ? `${s.sources}: ${compactRefs.join(', ')}` : '';
      }
      if (source && source.length < limit - lines.length) {
        const fitted = fitLines(lines, limit - source.length - 1).split('\n');
        fitted.splice(fitted.length - 1, 0, source);
        return fitted.join('\n');
      }
    } else {
      const candidates = list(data.candidates).filter(c => c && typeof c === 'object');
      if (!candidates.length) return '';
      lines = [`${s.resumeChoose}: ${candidates.map(c => `${name(c)}${idTag(c)}`).join(', ')}`];
    }
    return fitLines(lines, limit);
  } catch {
    return '';
  }
}

module.exports = {
  renderBoard,
  renderResume,
  renderDetail,
  renderHistory,
  renderEvidence,
  warningText,
  findRelease,
  kindGroup,
  stageOf,
  STRINGS,
  KIND_GROUPS,
  DEFAULT_LINE_CHARS,
};
