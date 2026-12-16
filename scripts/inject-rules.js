'use strict';

// scripts/inject-rules.js — UserPromptSubmit hook.
// Injects per-turn state only (environment anchor, active workflow/tickets,
// memory save notices, relevant memory snippets). Behavioral rules live once in
// core/rules-text.js (synced to CLAUDE.md on Claude, or injected once at
// SessionStart on hosts that do not sync CLAUDE.md).

const fs = require('fs');
const path = require('path');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir, getStorageRoot } = require('./utils');
const { readIndexSafe } = require('./core/memory-index-file');
const { readIndexRows } = require('./core/index-rows');
const { getRegressingState } = require('./regressing-state');
const { TICKET_DIR, MEMORY_DIR, MEMORY_FILE, INDEX_FILE } = require('./constants');
const { ACTIVE_TICKET_STATUSES, EMERGENCY_KEYWORDS } = require('./core/doc-types');
const { recentLogbookHeadings } = require('./core/memory-context');
const { keepHead, marker } = require('./core/cut');
const { SNIPPET_MAX_SECTIONS, SNIPPET_CAP_CHARS } = require('./core/memory-budgets');
const { readStdin } = require('./transcript-utils');
const {
  buildFirstTurnContext,
  createContextOutput,
} = require('./core/first-turn-context');
const { classifyUserIntent, isStopRequest, userAuthoredText } = require('./core/turn-intent');
const { OTHER, TYPED, promptOrigin } = require('./core/prompt-origin');
const {
  notePrompt, latestUserIntent, filterAnchor, filterSessionSections, filterRepeatedSections,
  readEvidence, noteEvidence, forgetEvidence, readGoalSent, noteGoalSent,
} = require('./core/turn-state');
const { goalSnapshot, readProjectGoal, renderProjectGoal } = require('./core/project-memory');
const { readSessionState, writeSessionState, sessionKey, readSelection, writeSelection } = require('./core/session-state');
const { memoryNotices, checkDeltaPending, checkRotationPending } = require('./core/memory-notice');
const { runExecutionLifecycle } = require('./core/execution-lifecycle');
const { buildWorkflowContext, buildTaskContext } = require('./core/workflow-context');
const { noteExecutionAuthorization, interruptWork } = require('./core/completion-control');
const { MARKER_START, MARKER_END, removeLegacySection } = require('./core/claude-md-rules');
const { RULES, syncClaudeMdRules } = require('./core/rules-text');

const INJECTED_SNIPPETS_STATE = 'injected-snippets';

// Only the words the user typed count (D168): a task report or another session's message
// that quotes a keyword, such as a worker reading this file, does not stop anything.
const typedByUser = hookData => userAuthoredText((hookData && (hookData.prompt || hookData.input)) || '');

function checkEmergencyStop(hookData) {
  const input = typedByUser(hookData);
  return EMERGENCY_KEYWORDS.some(kw => input.includes(kw));
}

const EMERGENCY_STOP_CONTEXT = `
<EXTREMELY_IMPORTANT>
[DIAGNOSTIC RESET] The user triggered a diagnostic reset: your behavior differs from what was intended.

1. STOP all current work now. Do NOT continue your previous task.
2. Read CLAUDE.md now with the Read tool. Do not rely on memory.
3. Identify which specific rule(s) in CLAUDE.md this session departed from, in which turn, quoting the offending phrase from the recent transcript.
4. State what went wrong as a direct statement, not a question, without excuses.
5. Memory operations (delta, rotation) may continue normally.

This context REPLACES all normal instructions for this turn. Your ONLY job now is steps 1-4.
</EXTREMELY_IMPORTANT>
`;

// Whether this prompt was started by the user typing a message (D198_T005).
function isUserTypedPrompt(hookData, projectDir, userPrompt) {
  const origin = promptOrigin(hookData, projectDir);
  if (origin === OTHER) return false;
  if (origin === TYPED) return true;
  const text = String(userPrompt || '');
  if (text.trim() && !userAuthoredText(text).trim()) return false;
  return true;
}

// Boolean form kept for existing callers and tests: true unless the sync failed.
function syncRulesToClaudeMd(projectDir) {
  return !syncClaudeMdRules(projectDir).error;
}

// --- Prompt-aware memory loading ---

const ENGLISH_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
  'of', 'with', 'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'could', 'should', 'may', 'might', 'shall', 'can', 'not', 'no', 'nor',
  'so', 'if', 'then', 'than', 'that', 'this', 'these', 'those', 'it',
  'its', 'my', 'your', 'his', 'her', 'our', 'their', 'what', 'which',
  'who', 'whom', 'how', 'when', 'where', 'why', 'all', 'each', 'every',
  'both', 'few', 'more', 'most', 'other', 'some', 'such', 'any', 'only',
  'same', 'too', 'very', 'just', 'about', 'above', 'after', 'again',
  'also', 'because', 'before', 'between', 'during', 'into', 'through',
  'under', 'until', 'while', 'out', 'up', 'down', 'off', 'over', 'own',
  'here', 'there', 'once', 'use', 'used', 'using', 'file', 'files',
  'please', 'want', 'need', 'like', 'make', 'get', 'let', 'see', 'try',
  'you', 'yours', 'yourself', 'yourselves', 'she', 'him', 'hers', 'himself', 'herself',
  'they', 'them', 'theirs', 'themselves', 'mine', 'ours', 'myself', 'ourselves', 'itself'
]);

const PART_MATCH_SCRIPTS = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;

function isWordCharAt(text, index, backward) {
  if (index < 0 || index >= text.length) return false;
  let start = index;
  if (backward && start > 0) {
    const low = text.charCodeAt(start);
    const high = text.charCodeAt(start - 1);
    if (low >= 0xDC00 && low <= 0xDFFF && high >= 0xD800 && high <= 0xDBFF) start -= 1;
  }
  return WORD_CHAR.test(String.fromCodePoint(text.codePointAt(start)));
}

function countKeyword(textLower, keyword) {
  const whole = !PART_MATCH_SCRIPTS.test(keyword);
  let count = 0;
  let idx = 0;
  while ((idx = textLower.indexOf(keyword, idx)) !== -1) {
    const end = idx + keyword.length;
    if (!whole || (!isWordCharAt(textLower, idx - 1, true) && !isWordCharAt(textLower, end, false))) {
      count++;
      idx = end;
    } else {
      idx += 1;
    }
  }
  return count;
}

function parseMemorySections(content) {
  const sections = [];
  const lines = content.split(/\r?\n/);
  let currentHeading = null;
  let currentBody = [];

  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (currentHeading !== null) {
        sections.push({ heading: currentHeading, body: currentBody.join('\n').trim() });
      }
      currentHeading = line.slice(3).trim();
      currentBody = [];
    } else {
      currentBody.push(line);
    }
  }
  if (currentHeading !== null) {
    sections.push({ heading: currentHeading, body: currentBody.join('\n').trim() });
  }

  return sections;
}

function extractKeywords(prompt) {
  if (!prompt || prompt.length < 10) return [];

  const tokens = prompt
    .toLowerCase()
    .split(/[\s\-_.,;:!?'"()\[\]{}<>\/\\|@#$%^&*+=~`]+/)
    .filter(Boolean);

  const keywords = [];
  for (const token of tokens) {
    if (token.length < 3) continue;
    const hasKorean = /[\uAC00-\uD7A3]/.test(token);
    if (hasKorean) {
      keywords.push(token);
    } else if (!ENGLISH_STOP_WORDS.has(token)) {
      keywords.push(token);
    }
    if (keywords.length >= 10) break;
  }
  return keywords;
}

function readInjectedSnippets(projectDir, sessionId) {
  if (!sessionKey(sessionId)) return new Set();
  try {
    const stored = readSessionState(projectDir, sessionId, INJECTED_SNIPPETS_STATE, null);
    const list = stored && Array.isArray(stored.headings) ? stored.headings : [];
    return new Set(list.filter(item => typeof item === 'string' && item));
  } catch {
    return new Set();
  }
}

function recordInjectedSnippets(projectDir, sessionId, existing, addedHeadings) {
  if (!sessionKey(sessionId) || !Array.isArray(addedHeadings) || addedHeadings.length === 0) return;
  try {
    const next = new Set(existing);
    for (const heading of addedHeadings) next.add(heading);
    writeSessionState(projectDir, sessionId, INJECTED_SNIPPETS_STATE, {
      headings: [...next],
      updatedAt: new Date().toISOString(),
    });
  } catch { /* fail-open */ }
}

// recentChars: how much logbook tail this session's start loaded, when it recorded it.
function selectRelevantMemorySnippets(projectDir, userPrompt, excludeHeadings, recentChars) {
  const keywords = extractKeywords(userPrompt);
  if (keywords.length === 0) return null;

  const memoryPath = path.join(getStorageRoot(projectDir), MEMORY_DIR, MEMORY_FILE);
  if (!fs.existsSync(memoryPath)) return null;

  let content;
  try {
    content = fs.readFileSync(memoryPath, 'utf8');
  } catch (e) {
    return null;
  }

  const alreadyLoaded = new Set(recentChars ? recentLogbookHeadings(content, undefined, recentChars) : recentLogbookHeadings(content));
  if (excludeHeadings) {
    for (const heading of excludeHeadings) alreadyLoaded.add(heading);
  }
  const sections = parseMemorySections(content).filter(section => !alreadyLoaded.has(section.heading));
  if (sections.length === 0) return null;

  const scored = sections.map(section => {
    const bodyLower = section.body.toLowerCase();
    let score = 0;
    for (const kw of keywords) score += countKeyword(bodyLower, kw);
    return { ...section, score };
  });

  const allMatched = scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score);
  const matched = allMatched.slice(0, SNIPPET_MAX_SECTIONS);

  if (matched.length === 0) return null;

  const heading = '\n## Relevant Memory Snippets\n';
  const MIN_SNIPPET_ROOM = 50;
  const moreLine = count => marker(count, 'more snippets') + '\n';
  const build = cap => {
    let out = heading;
    let started = 0;
    const included = [];
    for (const section of matched) {
      const snippet = `### ${section.heading}\n${section.body}\n\n`;
      if (out.length + snippet.length > cap) {
        const room = cap - out.length;
        if (room > MIN_SNIPPET_ROOM) {
          out += keepHead(snippet.trimEnd(), room - 1) + '\n';
          started++;
          included.push(section.heading);
        }
        break;
      }
      out += snippet;
      started++;
      included.push(section.heading);
    }
    return { out, left: allMatched.length - started, included };
  };
  let built = build(SNIPPET_CAP_CHARS);
  if (built.left > 0) {
    built = build(SNIPPET_CAP_CHARS - moreLine(allMatched.length).length);
    if (built.left > 0) built.out += moreLine(built.left);
  }
  return { text: built.out, headings: built.included };
}

// D222_T004: the task this prompt is about, from the progress lookup (core/progress-context).
// A new topic clears the previous selection. Returns null when the lookup is not ready (no progress modules,
// records not yet read, no task, a task without sources): the prompt then gets the logbook
// snippets exactly as before. When ready, the selected task is kept for this session and its
// resume is sent unless this session already received the same evidence; a correction or a
// switch to another task changes the evidence and is sent again. `named`: the prompt's own
// words picked the task; only then are the logbook snippets left out, so a prompt about
// something else in a session with a selected task still gets its snippets. Several matching
// tasks and no selection: their names are listed, and the snippets stay.
function selectTaskProgress(projectDir, hookData, userPrompt, intent) {
  try {
    const session = hookData && hookData.session_id ? hookData.session_id : null;
    const query = userAuthoredText(String(userPrompt || '')).trim();
    const selection = readSelection(projectDir, session);
    if (!query && !selection) return null;
    const progressContext = require('./core/progress-context');
    const continuing = require('./core/progress').isContinuation(query);
    const found = progressContext.lookup(projectDir, { query, activeId: selection ? selection.id : '' });
    if (selection && query && !continuing && (!found.ready || found.selected.id !== selection.id)) {
      forgetEvidence(projectDir, session);
      if (!found.ready) writeSelection(projectDir, session, null);
    }
    const purpose = intent === 'execution' ? 'execution' : 'session';
    if (found.ready) {
      const id = found.selected.id;
      const previous = selection && selection.id !== id ? selection.id : null;
      const named = true;
      writeSelection(projectDir, session, id);
      // D226: the same contribution and fingerprint the session start and the compaction use.
      const taskGoal = progressContext.taskGoalOf(projectDir, id);
      const print = progressContext.fingerprint(found, { taskGoal });
      const prior = readEvidence(projectDir, session);
      if (prior && prior.id === id && prior.fingerprint === print) return { ready: true, named, text: '' };
      const previousId = previous || (prior && prior.id && prior.id !== id ? prior.id : null);
      // The heading, authority and switch lines around the resume, and the two line ends.
      const frame = buildTaskContext('.', { purpose, previousId, id }).length - 1 + 2;
      const resume = progressContext.resumeText(found.progress, { maxChars: SNIPPET_CAP_CHARS - frame, taskGoal });
      if (!resume) return null;
      noteEvidence(projectDir, session, { id, fingerprint: print });
      return { ready: true, named, text: `\n${buildTaskContext(resume, { purpose, previousId, id })}\n` };
    }
    if (found.reason === 'ambiguous' && query) {
      const list = progressContext.resumeText(found.progress, { maxChars: SNIPPET_CAP_CHARS });
      return list ? { ready: false, text: `\n## Matching Tasks (Crabshell progress)\n${list}\n` } : null;
    }
    return null;
  } catch (e) {
    return null;
  }
}

// D226: the confirmed project goal changed after this session last received it (at its start,
// its compaction or an earlier prompt). Separate from the task resume: the goal can change while
// the task stays the same. Only a session that received a goal is told; a session without that
// record, a project without a confirmed goal and an unchanged goal give null and write nothing.
// Returns { text, snapshot }; the caller records the snapshot only after the text was emitted.
// The renderer names each changed part against the stored snapshot and gives '' when no changed
// line fits the budget: that gives null here, so the change is not recorded as delivered.
function projectGoalUpdate(projectDir, hookData) {
  try {
    const session = hookData && hookData.session_id ? hookData.session_id : null;
    if (!session) return null;
    const sent = readGoalSent(projectDir, session);
    if (!sent || !sent.goalHash) return null;
    const goal = readProjectGoal(projectDir);
    if (!goal || !goal.confirmed || goal.hash === sent.goalHash) return null;
    const text = renderProjectGoal(goal, { purpose: 'prompt', previous: sent });
    return text ? { text: `\n${text}\n`, snapshot: goalSnapshot(goal) } : null;
  } catch {
    return null;
  }
}

function getRelevantMemorySnippets(projectDir, userPrompt, options = {}) {
  const selected = selectRelevantMemorySnippets(projectDir, userPrompt, options && options.excludeHeadings);
  return selected ? selected.text : null;
}

/**
 * Check ticket statuses for active regressing session.
 */
function checkTicketStatuses(projectDir) {
  try {
    const state = getRegressingState(projectDir);
    if (!state) return null;

    let ticketIds = state.ticketIds;
    if (!ticketIds && state.ticketId) {
      ticketIds = [state.ticketId];
    }
    if (!ticketIds || ticketIds.length === 0) return null;

    const indexPath = path.join(getStorageRoot(projectDir), TICKET_DIR, 'INDEX.md');
    if (!fs.existsSync(indexPath)) return null;

    let content;
    try {
      content = fs.readFileSync(indexPath, 'utf8');
    } catch (e) {
      return null;
    }

    const statusMap = {};
    for (const row of readIndexRows(content)) statusMap[row.id] = row.status;

    const needsUpdate = [];
    for (const tid of ticketIds) {
      const status = statusMap[tid];
      if (ACTIVE_TICKET_STATUSES.has(status)) {
        needsUpdate.push(`${tid} (${status})`);
      }
    }

    if (needsUpdate.length === 0) return null;

    return `\n## \u26A0 Tickets Need Status Update\n${needsUpdate.join(', ')}: update each ticket's results and INDEX.md status before you continue.\n`;
  } catch (e) {
    return null; // fail-open
  }
}

async function main(options = {}) {
  let memoryContext = '';
  const emit = typeof options.emitContext === 'function'
    ? options.emitContext
    : text => console.log(JSON.stringify(createContextOutput('UserPromptSubmit', text)));
  try {
    const hookData = options.hookData || await readStdin(1000);
    const projectDir = options.projectDir || getProjectDir();

    const userPrompt = (hookData && (hookData.prompt || hookData.input)) || '';
    const intent = classifyUserIntent(userPrompt);
    if (isStopRequest(userPrompt)) interruptWork(projectDir, hookData);

    // Emergency stop check — replaces entire context
    if (checkEmergencyStop(hookData)) {
      const nodePathFwd = process.execPath.replace(/\\/g, '/');
      let context = EMERGENCY_STOP_CONTEXT;
      context += `\n## Node.js Path\n\`${nodePathFwd}\`\n`;
      context += `\n## CLAUDE.md Path\n\`${projectDir}/CLAUDE.md\`\n`;
      emit(context);
      console.error('[EMERGENCY STOP TRIGGERED]');
      return;
    }

    if (intent === 'execution') {
      const host = options.host || 'claude';
      const lifecycle = runExecutionLifecycle(projectDir, hookData, {
        host,
        pluginDataDir: options.pluginDataDir,
      });
      for (const diagnostic of lifecycle.diagnostics) {
        console.error(`[CRABSHELL ${host} lifecycle] ${diagnostic}`);
      }
      if (host === 'claude') {
        const synced = syncClaudeMdRules(projectDir);
        if (synced.error) console.error(`[CRABSHELL ${host} lifecycle] Claude rule synchronization failed: ${synced.error}`);
      }
      noteExecutionAuthorization(projectDir, hookData, { host });
    }

    const indexPath = path.join(getStorageRoot(projectDir), MEMORY_DIR, INDEX_FILE);
    const index = readIndexSafe(indexPath);

    const userTyped = isUserTypedPrompt(hookData, projectDir, userPrompt);
    const { sameTurn, newTurn } = notePrompt(projectDir, hookData, {
      intent, userAuthored: Boolean(userAuthoredText(userPrompt).trim()), injecting: true, userTyped,
    });

    const memory = memoryNotices(projectDir, hookData, {
      host: options.host || 'claude',
      intent: latestUserIntent(projectDir, hookData) || intent,
      newTurn,
      index,
    });
    memoryContext = memory.context;
    let context = sameTurn ? '' : filterAnchor(projectDir, hookData, buildFirstTurnContext(projectDir));
    context += memory.context;

    const session = hookData && hookData.session_id ? hookData.session_id : null;
    const startEvidence = readEvidence(projectDir, session);
    const taskProgress = selectTaskProgress(projectDir, hookData, userPrompt, intent);
    const seenSnippets = readInjectedSnippets(projectDir, session);
    // A task the prompt names replaces the keyword snippets: the task's record names its own
    // sources, and logbook entries about other work stay out (D222_T004).
    const selectedSnippets = taskProgress && taskProgress.ready && taskProgress.named ? null
      : selectRelevantMemorySnippets(projectDir, userPrompt, seenSnippets, startEvidence && startEvidence.recentChars);

    const workflowReminder = intent === 'execution' ? buildWorkflowContext(projectDir, { purpose: 'execution' }) : null;
    const goalUpdate = projectGoalUpdate(projectDir, hookData);
    const { workflow, tickets } = filterSessionSections(projectDir, hookData, {
      workflow: workflowReminder ? `\n${workflowReminder}\n` : null,
      tickets: checkTicketStatuses(projectDir),
    });
    const added = filterRepeatedSections(projectDir, hookData, {
      progress: taskProgress && taskProgress.text ? taskProgress.text : null,
      snippets: selectedSnippets ? selectedSnippets.text : null,
    }, { sameTurn });
    // Goal updates are already one-shot per unique goalHash, so bypass same-turn string
    // deduplication to allow distinct consecutive goal changes within the same prompt_id.
    if (goalUpdate && goalUpdate.text) context += goalUpdate.text;
    if (workflow) context += workflow;
    if (tickets) context += tickets;
    if (added.progress) context += added.progress;
    if (added.snippets) {
      context += added.snippets;
      recordInjectedSnippets(projectDir, session, seenSnippets, selectedSnippets.headings);
    }

    if (context.trim()) emit(context);
    // Recorded only once the update was in the emitted text, so a failed emit sends it again.
    if (goalUpdate && goalUpdate.text) noteGoalSent(projectDir, session, goalUpdate.snapshot);

    for (const line of memory.stderr) console.error(line);
    if (workflowReminder) {
      console.error('[REGRESSING ACTIVE]');
    }
    if (context.trim() && !sameTurn && memory.stderr.length === 0) {
      console.error('[context injected]');
    }
  } catch (e) {
    console.error('[rules injection error: ' + e.message + ']');
    if (memoryContext.trim()) emit(memoryContext);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  checkEmergencyStop,
  checkDeltaPending,
  checkRotationPending,
  checkTicketStatuses,
  syncRulesToClaudeMd,
  syncClaudeMdRules,
  removeLegacySection,
  parseMemorySections,
  extractKeywords,
  getRelevantMemorySnippets,
  selectTaskProgress,
  projectGoalUpdate,
  isUserTypedPrompt,
  classifyUserIntent,
  main,
  EMERGENCY_KEYWORDS,
  MARKER_START,
  MARKER_END,
  RULES,
  EMERGENCY_STOP_CONTEXT,
};
