// scripts/inject-rules.js
const fs = require('fs');
const path = require('path');

// Skip processing during background memory summarization
// F1 mitigation: keep inline env check for fail-open invariant — D106 IA-10 RA2
if (process.env.CRABSHELL_BACKGROUND === '1') { process.exit(0); }

const { getProjectDir, getStorageRoot, readJsonOrDefault, writeJson } = require('./utils');
const { readIndexSafe } = require('./core/memory-index-file');
const { tryWithMemoryIndex } = require('./core/memory-lock');
const { readIndexRows } = require('./core/index-rows');
const { getRegressingState } = require('./regressing-state');
const { TICKET_DIR, REGRESSING_STATE_FILE, MEMORY_DIR, MEMORY_FILE, INDEX_FILE } = require('./constants');
const { recentLogbookHeadings } = require('./core/memory-context');
const { keepHead, marker } = require('./core/cut');
const { SNIPPET_MAX_SECTIONS, SNIPPET_CAP_CHARS } = require('./core/memory-budgets');
const { readStdin } = require('./transcript-utils');
const { COMPRESSED_CHECKLIST: COMPRESSED_CHECKLIST_SHARED, NON_USER_CHECKLIST } = require('./shared-context');
const {
  FIRST_TURN_RULES,
  buildFirstTurnContext,
  createContextOutput,
} = require('./core/first-turn-context');
const { classifyUserIntent, userAuthoredText } = require('./core/turn-intent');
const { OTHER, TYPED, promptOrigin } = require('./core/prompt-origin');
const { notePrompt, latestUserIntent, filterRepeatedSections } = require('./core/turn-state');
const { memoryNotices, noticeText, checkDeltaPending, checkRotationPending } = require('./core/memory-notice');
const { runExecutionLifecycle } = require('./core/execution-lifecycle');
const { buildWorkflowContext } = require('./core/workflow-context');
const { noteExecutionAuthorization, interruptWork } = require('./core/completion-control');

// Emergency stop keywords - when detected, replaces entire context with EMERGENCY STOP
const EMERGENCY_KEYWORDS = ['아시발멈춰', 'BRAINMELT'];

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
3. Go through CLAUDE.md line by line. For EACH rule, explain in your own words what it means and where this session departed from it.
4. After explaining every rule, state what went wrong, as a statement, not a question: which specific rule was violated, in which turn, with the offending phrase quoted. Base it on the re-read and the recent transcript. Do NOT ask the user what you got wrong; the reset already told you something is wrong.
5. Do NOT apologize or make excuses. Show understanding through the statement in step 4.
6. Memory operations (delta, rotation) may continue normally.

This context REPLACES all normal rules. Your ONLY job now is steps 1-5.
</EXTREMELY_IMPORTANT>
`;

// The memory-save and archive-summary notices live in core/memory-notice (D149): once per
// turn, answer-first on non-execution turns. These names keep the before-other-work text.
const DELTA_INSTRUCTION = noticeText('delta', { firm: true });
const ROTATION_INSTRUCTION = noticeText('rotate', { firm: true });

const COMPRESSED_CHECKLIST = COMPRESSED_CHECKLIST_SHARED;

// Parallel work reminder: independent parts run at the same time. Agent/reviewer counts are not completion criteria.
const DELEGATION_REMINDER = `\n## Parallel Work Check\nParts that touch different files and need no result from each other run at the same time: tool calls without a data dependency in one response, larger parts as background workers (a workflow when the user asked for multi-agent work), after checking free memory. Only dependent or shared-file parts run in order. The parent retains the task contract and completion decision. Each worker prompt must include the relevant original request, task and non-goal, authoritative references, read/write scope and the files others are editing, expected observation, direct verification, step timing for heavy paths, and claim/evidence/gap return. Exploration and review default to read-only; workers do not fan out. The parent must reopen decisive references, inspect the final diff, and run the --changed check once after merging (it reuses the worker's passing runner record on unchanged files; do not rerun it by hand).\n`;

// Codex delegation guidance — Claude host only (/codex:rescue is a Claude Code plugin surface;
// on the Codex host the guidance would be circular).
const CODEX_DELEGATION = `\n## Codex Delegation\n- /codex:rescue: stuck, second opinion, or large handoff. status·result·cancel for background jobs.\n- Model: the latest one available.\n- Launch from the project root — cwd keys the job registry, resume, and sandbox scope.\n- Codex inherits no CLAUDE.md/hooks — put constraints (no commit/push/installs, file scope) in the prompt.\n- "Task started" ≠ done — status --wait, then result; re-verify the diff yourself.\n- Code that reads a host's input (hook payloads, events): hand over a captured real payload — a synthetic shape passes the worker's test and fails on the host.\n- A sandbox error in the worker (git refusing the folder, a blocked namespace) is the sandbox's setup, not the task: report it with the exact message.\n`;

function shouldInjectDelegationReminder(userPrompt, isRegressingActive) {
  if (isRegressingActive) return true;
  if (!userPrompt) return false;
  const keywords = [/parallel/i, /병렬/, /sequential/i, /순차/, /\bagent/i, /에이전트/];
  return keywords.some(kw => kw.test(userPrompt));
}

// Whether this prompt was started by the user typing a message (D198_T005).
// Uses core/prompt-origin (the same transcript check as skill-check and best-answer) and,
// when the transcript origin is unknown, falls back to core/turn-intent userAuthoredText
// for host-wrapped non-user prompts (task notifications, cross-session messages).
function isUserTypedPrompt(hookData, projectDir, userPrompt) {
  const origin = promptOrigin(hookData, projectDir);
  if (origin === OTHER) return false;
  if (origin === TYPED) return true;
  const text = String(userPrompt || '');
  if (text.trim() && !userAuthoredText(text).trim()) return false;
  return true;
}

// getProjectDir, readJsonOrDefault imported from utils.js; readIndexSafe from core/memory-index-file.js


const { MARKER_START, MARKER_END, removeLegacySection } = require('./core/claude-md-rules');
const { RULES, syncClaudeMdRules } = require('./core/rules-text');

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
  // Personal pronouns of three letters or more: they are in every request ("can you ...")
  // and matched any memory section that held them, alone or inside another word (D194_T002).
  'you', 'yours', 'yourself', 'yourselves', 'she', 'him', 'hers', 'himself', 'herself',
  'they', 'them', 'theirs', 'themselves', 'mine', 'ours', 'myself', 'ourselves', 'itself'
]);

// Scripts written without spaces between words (and Korean, whose particles attach to the
// word): a keyword in them is found as a part of a longer text. Every other keyword must
// stand as a whole word, so "add" does not match "address" (D194_T002).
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

// How many times a keyword occurs in lowercased text: as part of any text for the scripts
// above, as a whole word (no letter or digit directly before or after) for the rest.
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
  // Push last section
  if (currentHeading !== null) {
    sections.push({ heading: currentHeading, body: currentBody.join('\n').trim() });
  }

  return sections;
}

function extractKeywords(prompt) {
  if (!prompt || prompt.length < 10) return [];

  // Split on whitespace and punctuation, keeping Korean chars
  const tokens = prompt
    .toLowerCase()
    .split(/[\s\-_.,;:!?'"()\[\]{}<>\/\\|@#$%^&*+=~`]+/)
    .filter(Boolean);

  const keywords = [];
  for (const token of tokens) {
    if (token.length < 3) continue;
    // Check if token contains Korean characters (가-힣)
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

// Sections SessionStart already loads as Recent Sessions are not offered again.
function getRelevantMemorySnippets(projectDir, userPrompt) {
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

  const alreadyLoaded = new Set(recentLogbookHeadings(content));
  const sections = parseMemorySections(content).filter(section => !alreadyLoaded.has(section.heading));
  if (sections.length === 0) return null;

  // Score each section by keyword overlap in body content
  const scored = sections.map(section => {
    const bodyLower = section.body.toLowerCase();
    let score = 0;
    for (const kw of keywords) score += countKeyword(bodyLower, kw);
    return { ...section, score };
  });

  // Filter sections with score > 0 and sort descending
  const allMatched = scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score);
  const matched = allMatched.slice(0, SNIPPET_MAX_SECTIONS);

  if (matched.length === 0) return null;

  // Build the result within the cap. A snippet cut to fit carries its own marker;
  // matching sections never reached are counted in one closing "more snippets" line.
  const heading = '\n## Relevant Memory Snippets\n';
  const MIN_SNIPPET_ROOM = 50;
  const moreLine = count => marker(count, 'more snippets') + '\n';
  const build = cap => {
    let out = heading;
    let started = 0;
    for (const section of matched) {
      const snippet = `### ${section.heading}\n${section.body}\n\n`;
      if (out.length + snippet.length > cap) {
        const room = cap - out.length;
        if (room > MIN_SNIPPET_ROOM) {
          out += keepHead(snippet.trimEnd(), room - 1) + '\n';
          started++;
        }
        break;
      }
      out += snippet;
      started++;
    }
    return { out, left: allMatched.length - started };
  };
  let built = build(SNIPPET_CAP_CHARS);
  if (built.left > 0) {
    // The closing line is paid for from the cap: leave room for it before cutting.
    built = build(SNIPPET_CAP_CHARS - moreLine(allMatched.length).length);
    if (built.left > 0) built.out += moreLine(built.left);
  }
  return built.out;
}

/**
 * Check ticket statuses for active regressing session.
 * If any ticketIds in regressing-state.json have status "todo" or "in-progress"
 * in the ticket INDEX.md, return a warning string. Otherwise return null.
 * Fail-open: returns null on any error (missing files, parse failures, etc.)
 */
function checkTicketStatuses(projectDir) {
  try {
    const state = getRegressingState(projectDir);
    if (!state) return null;

    // Backward compat: convert old singular ticketId to ticketIds array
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
      if (status === 'todo' || status === 'in-progress') {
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
  try {
    const hookData = options.hookData || await readStdin(1000);
    const projectDir = options.projectDir || getProjectDir();

    // Extract and classify before any optional state mutation.
    const userPrompt = (hookData && (hookData.prompt || hookData.input)) || '';
    const intent = classifyUserIntent(userPrompt);
    if (require('./core/turn-intent').isStopRequest(userPrompt)) interruptWork(projectDir, hookData);

    // Emergency stop check — replaces entire context
    if (checkEmergencyStop(hookData)) {
      const nodePathFwd = process.execPath.replace(/\\/g, '/');
      let context = EMERGENCY_STOP_CONTEXT;
      context += `\n## Node.js Path\n\`${nodePathFwd}\`\n`;
      context += `\n## CLAUDE.md Path\n\`${projectDir}/CLAUDE.md\`\n`;
      const output = createContextOutput('UserPromptSubmit', context);
      console.log(JSON.stringify(output));
      console.error('[EMERGENCY STOP TRIGGERED]');
      return;
    }

    if (intent === 'execution') {
      const host = options.host || 'claude';
      const lifecycle = runExecutionLifecycle(projectDir, hookData, {
        host,
        pluginDataDir: options.pluginDataDir,
        claudeConfigDir: options.claudeConfigDir,
      });
      for (const diagnostic of lifecycle.diagnostics) {
        console.error(`[CRABSHELL ${host} lifecycle] ${diagnostic}`);
      }
      // Every execution prompt, not once per session: a plugin update during a
      // session reaches CLAUDE.md on the next request (D148). No-op when current.
      if (host === 'claude') {
        const synced = syncClaudeMdRules(projectDir);
        if (synced.error) console.error(`[CRABSHELL ${host} lifecycle] Claude rule synchronization failed: ${synced.error}`);
      }
      noteExecutionAuthorization(projectDir, hookData, { host });
    }

    const configPath = path.join(getStorageRoot(projectDir), 'memory', 'config.json');
    const config = readJsonOrDefault(configPath, {});

    const frequency = config.rulesInjectionFrequency || 1;

    // Counter stored in memory-index.json
    const indexPath = path.join(getStorageRoot(projectDir), MEMORY_DIR, INDEX_FILE);
    const memoryDir = path.join(getStorageRoot(projectDir), 'memory');

    // --- RMW (Read-Modify-Write) block — all index mutations inside lock for atomicity ---
    // Lock-fail fallback (fail-open): on lock acquisition failure, still perform the read
    // and compute in-memory state so context injection proceeds, but SKIP the write
    // (prevents lost-update race when another process is mid-write). Warn to stderr.
    const mayMutateState = intent === 'execution';
    // The counter is written (under the index lock) only when the block is injected every
    // Nth prompt; with frequency 1 there is nothing to write, so the lock is not taken.
    const needsIndexWrite = mayMutateState && frequency > 1;
    let index;
    let count;
    const readAndUpdate = idxLocked => {
      // READ inside lock — snapshot is now consistent with the write below
      index = readIndexSafe(indexPath);

      if (mayMutateState) {
        count = (index.rulesInjectionCount || 0) + 1;
        if (frequency > 1) index.rulesInjectionCount = count;
        if (idxLocked && frequency > 1) {
          writeJson(indexPath, index);
        } else if (!idxLocked && frequency > 1) {
          console.error('[inject-rules: index lock busy, skipping write (fail-open)]');
        }
      } else {
        count = frequency;
      }
    };
    if (!needsIndexWrite || !tryWithMemoryIndex(memoryDir, () => readAndUpdate(true)).ran) readAndUpdate(false);

    // Check if should inject. The turn record is kept for every prompt (the Stop hooks read
    // the latest user intent and whether this prompt was user-typed); the fixed rule block
    // is added once per host turn (D147_T002).
    const injecting = count % frequency === 0 || frequency === 1;
    const userTyped = isUserTypedPrompt(hookData, projectDir, userPrompt);
    const { sameTurn, newTurn } = notePrompt(projectDir, hookData, {
      intent, userAuthored: Boolean(userAuthoredText(userPrompt).trim()), injecting, userTyped,
    });
    // Memory notices go on the turn's first prompt whether or not the injection frequency
    // adds the fixed block; their wording follows the latest text the user wrote (D149).
    const memory = memoryNotices(projectDir, hookData, {
      host: options.host || 'claude',
      intent: latestUserIntent(projectDir, hookData) || intent,
      newTurn,
      index,
    });
    memoryContext = memory.context;
    if (injecting) {
      // A later prompt of the same turn already has the fixed block in context: only the
      // changing notices below are added.
      let context = sameTurn ? '' : buildFirstTurnContext(projectDir);
      if (!sameTurn && !userTyped) {
        context = context.replace(COMPRESSED_CHECKLIST_SHARED, () => NON_USER_CHECKLIST);
      }

      // Codex delegation guidance — Claude host, execution turns only (I083 R2:
      // delegation guidance is only actionable when work is authorized)
      if (!sameTurn && (options.host || 'claude') === 'claude' && intent === 'execution') {
        context += CODEX_DELEGATION;
      }

      context += memory.context;

      // Active regressing session, ticket statuses and prompt-aware memory snippets: a later
      // prompt of the same turn gets only the ones whose text changed since the turn last
      // received them (core/turn-state filterRepeatedSections).
      const workflowReminder = intent === 'execution' ? buildWorkflowContext(projectDir, { purpose: 'execution' }) : null;
      const added = filterRepeatedSections(projectDir, hookData, {
        workflow: workflowReminder ? `\n${workflowReminder}\n` : null,
        tickets: checkTicketStatuses(projectDir),
        snippets: getRelevantMemorySnippets(projectDir, userPrompt),
      }, { sameTurn });
      if (added.workflow) context += added.workflow;
      if (added.tickets) context += added.tickets;

      // Risk-based delegation reminder (after regressing reminder, before memory snippets)
      if (!sameTurn && shouldInjectDelegationReminder(userPrompt, !!workflowReminder)) {
        context += DELEGATION_REMINDER;
      }

      if (added.snippets) context += added.snippets;

      // Pressure levels are tracked for telemetry only — no model-visible
      // injection (I083 R4, retired v21.113.0).

      // Output rules via additionalContext (hidden from user, seen by Claude); nothing at
      // all when a later prompt of the turn has no changing notice.
      if (context.trim()) console.log(JSON.stringify(createContextOutput('UserPromptSubmit', context)));

      // Explicit trigger patterns to stderr (visible to Claude)
      for (const line of memory.stderr) console.error(line);
      if (workflowReminder) {
        console.error('[REGRESSING ACTIVE]');
      }
      if (!sameTurn && memory.stderr.length === 0) {
        console.error('[rules injected]');
      }
    } else if (memory.context.trim()) {
      // The injection frequency skipped the fixed block; the memory notices still go out.
      console.log(JSON.stringify(createContextOutput('UserPromptSubmit', memory.context)));
      for (const line of memory.stderr) console.error(line);
    }
  } catch (e) {
    // On error, still try to inject rules (fail-safe)
    console.error('[rules injection error: ' + e.message + ']');

    // Output rules anyway to not break the workflow, with any memory notice already decided.
    const output = createContextOutput('UserPromptSubmit', FIRST_TURN_RULES + memoryContext);
    console.log(JSON.stringify(output));
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  // Functions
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
  shouldInjectDelegationReminder,
  isUserTypedPrompt,
  classifyUserIntent,
  main,
  // Constants
  EMERGENCY_KEYWORDS,
  MARKER_START,
  MARKER_END,
  RULES,
  EMERGENCY_STOP_CONTEXT,
  DELTA_INSTRUCTION,
  ROTATION_INSTRUCTION,
  COMPRESSED_CHECKLIST,
  DELEGATION_REMINDER,
  CODEX_DELEGATION,
};
