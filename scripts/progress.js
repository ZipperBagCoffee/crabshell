#!/usr/bin/env node
'use strict';

// D222_T003: the progress command. Reads by default: the board, one work item's detail,
// history, evidence and the AI resume preview never write to disk (getProgress with
// persist:false). Only correct, alias and unlink write, through progress-store
// appendChange, and then read the item again so the user sees the decision as it now
// stands. The lookup (core/progress.js) and the store (core/progress-store.js) are loaded
// only when a command needs them, so this file and its parser load in any install.
//
// Usage:
//   node progress.js [board] [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--release=VERSION]
//   node progress.js show|history|evidence|resume <work> [--since=..] [--until=..]
//   node progress.js correct <work> --value=TEXT [--base=EVIDENCE_ID]
//   node progress.js alias <work> --value=OTHER_NAME
//   node progress.js unlink <work> --base=LINKED_ID
//   common: [--project-dir=PATH] [--lang=ko|en] [--json] [--key=RETRY_KEY] [--max-chars=N]

const path = require('path');
const { getProjectDir } = require('./utils');
const view = require('./core/progress-view');

const READ_COMMANDS = new Set(['board', 'show', 'history', 'evidence', 'resume']);
// command → the change type progress-store records (D222 shared interface) and the flag it needs.
const WRITE_COMMANDS = {
  correct: { type: 'correct', needs: 'value' },
  alias: { type: 'alias', needs: 'value' },
  unlink: { type: 'unlink', needs: 'base' },
};
const VALUE_FLAGS = new Set(['project-dir', 'lang', 'since', 'until', 'release', 'value', 'base', 'source', 'key', 'max-chars', 'page']);
const SWITCH_FLAGS = new Set(['json', 'help', 'all']);
const DATE_FLAGS = ['since', 'until'];
// Who records a change made through this command when --source is not given.
const DEFAULT_CHANGE_SOURCE = 'user';

const MESSAGES = {
  ko: {
    usage: '사용법: progress.js [board|show|history|evidence|resume|correct|alias|unlink] [작업] [--project-dir=경로] [--lang=ko|en] [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--release=버전] [--value=내용] [--base=근거] [--json]',
    unavailable: '진행 조회 기능이 이 설치에 없습니다',
    readFailed: '진행 정보를 읽지 못했습니다',
    needTarget: cmd => `${cmd}에는 작업 이름이나 번호가 필요합니다.`,
    needFlag: (cmd, flag) => `${cmd}에는 --${flag}가 필요합니다.`,
    badDate: (flag, value) => `--${flag} 날짜를 읽을 수 없습니다: ${value} (YYYY-MM-DD 형식)`,
    noRelease: version => `배포 기록에서 ${version}을(를) 찾지 못했습니다. 날짜 기준(--since)으로 볼 수 있습니다.`,
    tooSmall: chars => `--max-chars=${chars}에는 어떤 내용도 들어가지 않습니다. 더 큰 값을 주세요.`,
    releaseBasis: version => `${version} 배포 이후`,
    notUnique: '바꿀 작업을 하나로 정하지 못해 저장하지 않았습니다.',
    types: { correct: '정정', alias: '다른 이름', unlink: '연결 해제' },
    saved: (type, id) => `${type} 기록을 저장했습니다 (${id}). 다시 읽은 현재 상태:`,
    already: (type, id, date) => `같은 ${type} 기록이 ${date}에 이미 저장되어 있어 새로 쓰지 않았습니다 (${id}). 다시 읽은 현재 상태:`,
    notReflected: '다시 읽은 현재 결정에 정정 내용이 보이지 않습니다. 근거를 확인해 주세요.',
    saveFailed: '저장하지 못했습니다',
  },
  en: {
    usage: 'Usage: progress.js [board|show|history|evidence|resume|correct|alias|unlink] [work] [--project-dir=PATH] [--lang=ko|en] [--since=YYYY-MM-DD] [--until=YYYY-MM-DD] [--release=VERSION] [--value=TEXT] [--base=ID] [--json]',
    unavailable: 'The progress lookup is not available in this install',
    readFailed: 'Could not read progress',
    needTarget: cmd => `${cmd} needs a work name or number.`,
    needFlag: (cmd, flag) => `${cmd} needs --${flag}.`,
    badDate: (flag, value) => `Cannot read the --${flag} date: ${value} (use YYYY-MM-DD)`,
    noRelease: version => `No release record names ${version}. Use a date basis (--since) instead.`,
    tooSmall: chars => `Nothing fits in --max-chars=${chars}. Give a larger value.`,
    releaseBasis: version => `since release ${version}`,
    notUnique: 'Could not settle on one work item to change, so nothing was saved.',
    types: { correct: 'correction', alias: 'other-name', unlink: 'unlink' },
    saved: (type, id) => `Saved the ${type} record (${id}). Current state, read again:`,
    already: (type, id, date) => `The same ${type} record was already saved on ${date}, so nothing new was written (${id}). Current state, read again:`,
    notReflected: 'The current decision read again does not show the correction. Check its evidence.',
    saveFailed: 'Could not save',
  },
};

/**
 * Parse the command line. Unknown flags and commands come back as {error}.
 * @param {string[]} argv
 * @returns {{command: string, target: string, flags: object} | {error: string}}
 */
function parseArgs(argv) {
  const flags = {};
  const words = [];
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      if (SWITCH_FLAGS.has(key) && eq === -1) flags[key] = true;
      else if (VALUE_FLAGS.has(key) && eq !== -1) {
        const value = arg.slice(eq + 1).replace(/^["']|["']$/g, '');
        if (['page', 'max-chars'].includes(key) && (!Number.isSafeInteger(Number(value)) || Number(value) < 1)) return { error: `invalid --${key}` };
        flags[key] = key === 'base' && flags.base ? [].concat(flags.base, value) : value;
      }
      else return { error: `unknown or malformed option: ${arg}` };
    } else {
      words.push(arg);
    }
  }
  const command = words[0] || 'board';
  if (!READ_COMMANDS.has(command) && !WRITE_COMMANDS[command]) return { error: `unknown command: ${command}` };
  for (const key of DATE_FLAGS) {
    if (flags[key] && (!/^\d{4}-\d{2}-\d{2}/.test(flags[key]) || Number.isNaN(Date.parse(flags[key].slice(0, 10))))) {
      return { error: `bad date: --${key}=${flags[key]}`, badDate: key };
    }
  }
  return { command, target: words.slice(1).join(' ').trim(), flags };
}

function defaultLang() {
  try {
    return /^ko\b/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'ko' : 'en';
  } catch {
    return 'en';
  }
}

function loadDeps(deps) {
  const out = { ...deps };
  if (!out.getProgress) out.getProgress = (...args) => require('./core/progress').getProgress(...args);
  if (!out.appendChange) out.appendChange = (...args) => require('./core/progress-store').appendChange(...args);
  return out;
}

// The lookup, the store or the source reader (D222 T001/T002 modules) is not in this install.
function isMissingModule(error) {
  return Boolean(error) && error.code === 'MODULE_NOT_FOUND' && /progress(-store|-sources)?['"]/.test(String(error.message));
}

/**
 * Run the progress command.
 * @param {string[]} [argv]
 * @param {{getProgress?: Function, appendChange?: Function, stdout?: {write: Function}, stderr?: {write: Function}, now?: () => Date}} [deps]
 *   injectable lookup, store and streams (tests pass fixtures here)
 * @returns {number} exit code: 0 done, 1 failed, 2 bad usage
 */
function main(argv = process.argv.slice(2), deps = {}) {
  const stdout = deps.stdout || process.stdout;
  const stderr = deps.stderr || process.stderr;
  const say = value => stdout.write(`${value}\n`);
  const fail = value => stderr.write(`${value}\n`);
  const parsed = parseArgs(argv);
  // A language without its own wording falls back to English, in messages and on the board.
  const langArg = argv.find(arg => arg.startsWith('--lang='));
  const asked = (langArg && langArg.slice('--lang='.length).replace(/^["']|["']$/g, '')) || defaultLang();
  const lang = MESSAGES[asked] ? asked : 'en';
  const m = MESSAGES[lang];
  if (parsed.error) {
    fail(parsed.badDate ? m.badDate(parsed.badDate, parsed.error.split('=').slice(1).join('=')) : parsed.error);
    fail(m.usage);
    return 2;
  }
  const { command, target, flags } = parsed;
  if (flags.help) {
    say(`${m.usage} [--page=N | --all] [--max-chars=N] [--base=ID ...]`);
    return 0;
  }
  const projectDir = flags['project-dir'] ? path.resolve(flags['project-dir']) : getProjectDir();
  const { getProgress, appendChange } = loadDeps(deps);
  const viewOptions = {
    lang,
    projectName: path.basename(projectDir),
    linkBase: projectDir.replace(/\\/g, '/'),
    since: flags.since || '',
    until: flags.until || '',
    query: target,
    all: Boolean(flags.all),
    page: Number(flags.page) || 1,
    maxChars: Number(flags['max-chars']) || undefined,
  };

  // An explicit progress lookup can inspect finished work by title or alias.
  const read = query => getProgress(projectDir, { query, persist: false, includeTerminal: true });
  // D226: the project goal and a task's contribution, read-only; nothing when unavailable.
  const goalModule = () => { try { return require('./core/project-memory'); } catch { return null; } };
  const guarded = fn => {
    try {
      return { value: fn() };
    } catch (error) {
      fail(`${isMissingModule(error) ? m.unavailable : m.readFailed}: ${error.message}`);
      return { failed: true };
    }
  };

  if (command !== 'board' && !target) {
    fail(m.needTarget(command));
    return 2;
  }

  if (READ_COMMANDS.has(command)) {
    const result = guarded(() => read(command === 'board' ? '' : target));
    if (result.failed) return 1;
    const progress = result.value;
    if (flags.json) {
      say(JSON.stringify({ ...progress, warnings: (progress.warnings || []).map(w => w?.code ? { ...w, message: view.warningText(w, lang) } : w) }, null, 2));
      return 0;
    }
    if (command === 'board') {
      if (flags.release) {
        const since = view.findRelease(progress, flags.release);
        if (!since) {
          fail(m.noRelease(flags.release));
          return 1;
        }
        viewOptions.since = viewOptions.since && viewOptions.since > since ? viewOptions.since : since;
        viewOptions.basisLabel = m.releaseBasis(flags.release);
      }
      const goals = goalModule();
      say(view.renderBoard(progress, { ...viewOptions, projectGoal: goals ? goals.readProjectGoal(projectDir) : null }));
      return 0;
    }
    const render = { show: view.renderDetail, history: view.renderHistory, evidence: view.renderEvidence }[command];
    if (render) {
      say(render(progress, viewOptions));
      return progress && progress.selected ? 0 : 1;
    }
    const goals = goalModule();
    const taskGoal = goals && progress && progress.selected && progress.selected.id ? goals.readDocGoal(projectDir, progress.selected.id) : null;
    const resume = view.renderResume(progress, { lang, maxChars: Number(flags['max-chars']) || undefined, linkBase: viewOptions.linkBase, taskGoal });
    // D222_T008: a discussion or its ticket resumes under its family's text (core/held-work),
    // the text a session holding that work receives.
    const heldWork = require('./core/held-work');
    const family = resume && progress && progress.selected ? heldWork.familyOf(progress.selected.id) : null;
    const maxChars = Number(flags['max-chars']) || undefined;
    // Under a limit the record keeps up to half of it; the family's text gets the rest.
    const briefRoom = maxChars ? maxChars - Math.min(resume.length, Math.floor(maxChars / 2)) - 2 : undefined;
    const brief = family ? heldWork.familyBrief(projectDir, family, { item: progress.selected.id, maxChars: briefRoom }) : '';
    const room = maxChars ? maxChars - brief.length - 2 : undefined;
    const record = !brief || !maxChars ? resume : room > 0 ? view.renderResume(progress, { lang, maxChars: room, linkBase: viewOptions.linkBase, taskGoal }) : '';
    const resumed = [brief, record].filter(Boolean).join('\n\n');
    // A --max-chars limit is never exceeded: when nothing fits, say so instead of the full view.
    if (!resumed && maxChars && progress && progress.selected) {
      fail(m.tooSmall(maxChars));
      return 1;
    }
    say(resumed || view.renderDetail(progress, viewOptions));
    return resumed ? 0 : 1;
  }

  // Writes: correct, alias, unlink.
  const spec = WRITE_COMMANDS[command];
  if (!flags[spec.needs]) {
    fail(m.needFlag(command, spec.needs));
    return 2;
  }
  const lookup = guarded(() => read(target));
  if (lookup.failed) return 1;
  const selected = lookup.value && lookup.value.selected;
  if (!selected || !selected.id) {
    fail(m.notUnique);
    fail(view.renderDetail(lookup.value, viewOptions));
    return 1;
  }
  const now = deps.now ? deps.now() : new Date();
  const change = {
    type: spec.type,
    target: selected.id,
    value: flags.value || '',
    base: flags.base || (spec.type === 'correct' ? selected.id : ''),
    source: flags.source || DEFAULT_CHANGE_SOURCE,
    date: now.toISOString(),
  };
  // A key only when the caller gives one (a retry of the same request): a key made from the
  // content would turn a later, deliberate repeat (A → B → A) into "already stored".
  if (flags.key) change.key = flags.key;
  let saved;
  try {
    saved = appendChange(projectDir, change);
  } catch (error) {
    fail(`${isMissingModule(error) ? m.unavailable : m.saveFailed}: ${error.message}`);
    return 1;
  }
  const after = guarded(() => read(selected.id));
  if (after.failed) return 1;
  const typeName = m.types[spec.type];
  const savedId = (saved && saved.id) || '';
  // The store hands back the record it already had for a repeated key, with that record's date.
  if (saved && saved.date && saved.date !== change.date) say(m.already(typeName, savedId, String(saved.date).slice(0, 10)));
  else say(m.saved(typeName, savedId));
  say(view.renderDetail(after.value, { ...viewOptions, query: selected.id }));
  const current = after.value && after.value.selected;
  if (spec.type === 'correct' && !(current && String(current.decision || '').includes(change.value))) {
    fail(m.notReflected);
    return 1;
  }
  return 0;
}

module.exports = { main, parseArgs, MESSAGES };

if (require.main === module) {
  process.exitCode = main();
}
