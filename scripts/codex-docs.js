#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const { STORAGE_ROOT } = require('./constants');
const { DOC_TYPES, TICKET_PARENT_SOURCE } = require('./core/doc-types');
const { ensureDir } = require('./utils');
const { planProblem, DESIGN_FIELDS, acceptanceCriteria, CRITERIA_FORMAT } = require('./core/plan-entry');
const { parseDocGoal } = require('./core/project-memory');

// D226: a document's one-line contribution to the project goal ("G1 — ...", "S2 — ...",
// "informs G1 — ...", "independent — ...", "unset"), written as "**Goal:** <value>" under
// the section the discussing pipeline names. A bare --goal flag (no value) writes nothing.
const goalValue = args => (typeof args.goal === 'string' && args.goal.trim() ? args.goal.trim() : '');
const goalBlock = value => (value ? `\n\n**Goal:** ${value}` : '');

// One argument per design line of the Plan (D145_T003), named from the same field list the
// ticket check reads: --values, --structure, --start-state, --user-burden, --skills, --design-review.
const designArgName = field => field.toLowerCase().replace(/\s+/g, '-');
function designLines(args) {
  return DESIGN_FIELDS.map(field => {
    const value = args[designArgName(field)];
    return typeof value === 'string' && value.trim() ? `\n**${field}:** ${value}` : '';
  }).join('');
}

// Codex runs a skill by name; a discussion log entry goes through the discussing skill.
const codexSkillRef = (name, args) => `the ${name} skill${args ? ` for ${args}` : ''}`;

const ALL_TYPES = Object.fromEntries(DOC_TYPES.map(type => [type.dir, { dir: type.dir, prefix: type.prefix, title: type.title, index: type.indexColumns }]));
// D, T, I, H and K are created (H: a small change, D214); P and W stay readable/log-only.
const CREATABLE_TYPES = Object.fromEntries(DOC_TYPES.filter(type => type.creatable).map(type => [type.dir, ALL_TYPES[type.dir]]));

function parseArgs(argv) {
  const args = { _: [] };
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq === -1) args[arg.slice(2)] = true;
      else args[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else {
      args._.push(arg);
    }
  }
  return args;
}

function nowParts() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    minute: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  };
}

function slugify(input) {
  return String(input || 'untitled')
    .normalize('NFKD')
    .replace(/[\\/:*?"<>|#`]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60)
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'untitled';
}

function ensureIndex(root, type) {
  const spec = CREATABLE_TYPES[type];
  const dir = path.join(root, STORAGE_ROOT, spec.dir);
  ensureDir(dir);
  const indexPath = path.join(dir, 'INDEX.md');
  if (!fs.existsSync(indexPath)) {
    const header = `# ${spec.title} Index\n\n| ${spec.index.join(' | ')} |\n| ${spec.index.map(() => '---').join(' | ')} |\n`;
    fs.writeFileSync(indexPath, header, 'utf8');
  }
  return { dir, indexPath, spec };
}

function nextId(dir, prefix) {
  const re = new RegExp(`^${prefix}(\\d{3})-.*\\.md$`);
  let max = 0;
  for (const file of fs.readdirSync(dir)) {
    const m = file.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

// The parent ID (a discussion D### or a legacy plan P###) in a bare ID or a wikilink.
function parentIdFromLink(input) {
  const match = String(input || '').trim().match(new RegExp(`\\b${TICKET_PARENT_SOURCE}\\b`));
  return match ? match[0] : null;
}

function nextTicketId(dir, parentId) {
  const re = new RegExp(`^${parentId}_T(\\d{3})-.*\\.md$`);
  let max = 0;
  for (const file of fs.readdirSync(dir)) {
    const m = file.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${parentId}_T${String(max + 1).padStart(3, '0')}`;
}

function appendIndex(indexPath, row) {
  fs.appendFileSync(indexPath, row + '\n', 'utf8');
}

function wikiTarget(filename) {
  return filename.replace(/\.md$/, '');
}

function listFromArg(value, fallback) {
  const text = String(value || '').trim();
  if (!text) return fallback;
  return text.split(/\s*(?:\r?\n|;)\s*/).filter(Boolean).map(item => `- ${item}`).join('\n');
}

function numberedListFromArg(value, fallbackItems) {
  const text = String(value || '').trim();
  const items = text ? text.split(/\s*(?:\r?\n|;)\s*/).filter(Boolean) : fallbackItems;
  return items.map((item, i) => `${i + 1}. ${item}`).join('\n');
}

function createKnowledge(root, title, args) {
  const { dir, indexPath } = ensureIndex(root, 'knowledge');
  const id = nextId(dir, 'K');
  const slug = slugify(title);
  const t = nowParts();
  const filename = `${id}-${slug}.md`;
  const filePath = path.join(dir, filename);
  const category = (args.category === 'tip') ? 'tip' : 'fact';
  const source = args.source || 'observation';
  const tagsArr = String(args.tags || '').split(',').map(s => s.trim()).filter(Boolean);
  const tagsYaml = `[${tagsArr.join(', ')}]`;
  const tagsCell = tagsArr.join(', ');
  const what = args.what || 'TBD.';
  const when = args.when || 'TBD.';
  const content = `---\ntype: knowledge\nid: ${id}\ncategory: ${category}\ntitle: "${title}"\nsource: ${source}\ncreated: ${t.date}\ntags: ${tagsYaml}\n---\n\n# ${id} - ${title}\n\n## What\n${what}\n\n## When\n${when}\n`;
  fs.writeFileSync(filePath, content, 'utf8');
  appendIndex(indexPath, `| [[${wikiTarget(filename)}|${id}]] | ${title} | ${category} | ${tagsCell} | ${source} |`);
  console.log(path.relative(root, filePath));
}

function createInvestigation(root, title, args) {
  const { dir, indexPath } = ensureIndex(root, 'investigation');
  const id = nextId(dir, 'I');
  const slug = slugify(title);
  const t = nowParts();
  const filename = `${id}-${slug}.md`;
  const filePath = path.join(dir, filename);
  const topic = args.topic || args.intent || title;
  const questions = numberedListFromArg(args.questions, [
    'What is the current state?',
    'What evidence supports the conclusion?',
    'What gaps or risks remain?'
  ]);
  const constraints = listFromArg(args.constraints, '- [Project] none declared');
  const sources = listFromArg(args.sources, '- Internet: TBD\n- Local: TBD\n- User-specified: none');
  const content = `---\ntype: investigation\nid: ${id}\ntitle: "${title}"\nstatus: open\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Topic\n${topic}${goalBlock(goalValue(args))}\n\n## Constraints\n${constraints}\n\n## Questions\n${questions}\n\n## Sources\n${sources}\n\n## Investigation Log\n\n### Findings: {source or focus area}\nTBD. Record queries, URLs, files, commands, dates, and observed outputs.\n\n## Cross-Review\nCross-review level used and why (independent reviewer or parent source check): TBD.\n\n## Synthesis\nTBD. Integrate the reviewed evidence into a coherent answer.\n\n## Conclusions\n- Key findings: TBD\n- Confidence level: TBD\n- Gaps/unknowns: TBD\n\n## Log\n### [${t.minute}] Investigation started\nCreated from Codex investigating skill.\n`;
  fs.writeFileSync(filePath, content, 'utf8');
  appendIndex(indexPath, `| [[${wikiTarget(filename)}|${id}]] | ${title} | open | ${t.date} | ${args.related || ''} |`);
  console.log(path.relative(root, filePath));
}

// D214: a small change gets a hotfix document written right before the edit. It starts
// in-progress (the work gate reads it as active) and lists the skills the fix uses.
function createHotfix(root, title, args) {
  const skills = typeof args.skills === 'string' ? args.skills.trim() : '';
  if (!skills || /^none\s*:?$/i.test(skills)) {
    console.error('ERROR: a hotfix needs --skills: each skill the fix uses and how ("a: how; b: how"), or "none: <reason>".');
    process.exit(1);
  }
  const { dir, indexPath } = ensureIndex(root, 'hotfix');
  const id = nextId(dir, 'H');
  const t = nowParts();
  const filename = `${id}-${slugify(title)}.md`;
  const filePath = path.join(dir, filename);
  const skillLines = /^none\b/i.test(skills) ? ` ${skills}` : '\n' + skills.split(/\s*;\s*/).filter(Boolean).map(item => `- ${item}`).join('\n');
  const content = `---\ntype: hotfix\nid: ${id}\ntitle: "${title}"\nstatus: in-progress\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Problem\n${args.problem || title}${goalBlock(goalValue(args))}\n${args.kind ? `\n**Kind:** ${args.kind}\n` : ''}\n## Fix\n${args.fix || 'TBD (file → what changes).'}\n\n**Skills:**${skillLines}\n\n## Check\n${args.check || 'TBD (how the fix is checked, then the result).'}\n\n## Log\n\n---\n### [${t.minute}] Created\nCreated from Codex hotfix skill.\n`;
  fs.writeFileSync(filePath, content, 'utf8');
  appendIndex(indexPath, `| [[${wikiTarget(filename)}|${id}]] | ${title} | in-progress | ${t.date} |`);
  console.log(path.relative(root, filePath));
}

function createSimple(root, type, title, args) {
  const { dir, indexPath, spec } = ensureIndex(root, type);
  const parentRef = args.parent || args.plan;
  const parentId = type === 'ticket' ? parentIdFromLink(parentRef) : null;
  if (type === 'ticket' && !parentId) {
    console.error('ERROR: ticket creation requires --parent with the discussion (D###) or existing plan (P###) it belongs to, e.g. --parent=D001');
    process.exit(1);
  }
  // A ticket's goal: its own --goal, else its discussion's Goal line (never a plan's, never "unset").
  let goal = goalValue(args);
  if (type === 'ticket') {
    const parentType = parentId.startsWith('D') ? 'discussion' : 'plan';
    const parentDir = path.join(root, STORAGE_ROOT, ALL_TYPES[parentType].dir);
    const parentFile = fs.existsSync(parentDir) && fs.readdirSync(parentDir).find(file => file.startsWith(`${parentId}-`) && file.endsWith('.md'));
    if (!parentFile) {
      console.error(`ERROR: parent ${parentId} does not exist under ${path.relative(root, parentDir) || parentDir}; create it first.`);
      process.exit(1);
    }
    const parentText = parentId.startsWith('D') ? fs.readFileSync(path.join(parentDir, parentFile), 'utf8') : '';
    const problem = parentId.startsWith('D')
      ? planProblem(parentText, parentId, { skillRef: codexSkillRef })
      : null;
    if (problem) {
      console.error(`ERROR: new ticket under ${parentId} refused: ${problem}`);
      process.exit(1);
    }
    if (parentId.startsWith('D') && !(typeof args.details === 'string' && args.details.trim() && !/^TBD\.?$/i.test(args.details.trim()))) {
      console.error(`ERROR: a ticket under ${parentId} needs --details: its part of ${parentId}'s plan (each file → function/section → what changes).`);
      process.exit(1);
    }
    // D216: numbered criteria, read by the same function the Claude docs guard uses.
    const criteria = acceptanceCriteria(`## Acceptance Criteria\n${args.ac || ''}\n`);
    if (parentId.startsWith('D') && (!criteria.numbers.length || criteria.unnumbered.length)) {
      console.error(`ERROR: a ticket under ${parentId} needs --ac with numbered criteria: ${CRITERIA_FORMAT}.`);
      process.exit(1);
    }
    if (!goal && parentText) {
      const inherited = parseDocGoal(parentText);
      if (inherited.kind !== 'unset') goal = inherited.raw;
    }
  }
  const id = type === 'ticket' ? nextTicketId(dir, parentId) : nextId(dir, spec.prefix);
  const slug = slugify(title);
  const t = nowParts();
  const filename = `${id}-${slug}.md`;
  const filePath = path.join(dir, filename);
  let body;
  let status;
  if (type === 'discussion') {
    status = 'open';
    const constraints = listFromArg(args.constraints, '- [Project] none declared');
    const ia = listFromArg(args.ia, 'IA-1: TBD');
    const outOfScope = listFromArg(args['out-of-scope'], '- none stated');
    const convergence = args.convergence || 'Not applicable.';
    const planBody = typeof args.how === 'string' && args.how.trim()
      ? args.how
      : '(placeholder — plan before tickets: approach, each file → what changes, order, rejected alternatives, risks, intent check, user confirmation)';
    const reader = typeof args.reader === 'string' && args.reader.trim() ? `\n**Reader Structure:** ${args.reader}` : '';
    body = `---\ntype: discussion\nid: ${id}\ntitle: "${title}"\nstatus: ${status}\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Intent\n${args.intent || title}${goalBlock(goal)}\n\n## Context\n${args.context || 'TBD.'}\n\n## Constraints\n${constraints}\n\n## Intent Anchor\n${ia}\n\n## Out of Scope\n${outOfScope}\n\n## IA Source Mapping\n| IA Item | What the user asked (generalized, not quoted) | Mapping Type |\n|---------|---------------------------------------------|-------------|\n\n## Convergence Criteria\n${convergence}\n\n## Plan\n${planBody}${reader}${designLines(args)}\n\n## Closing Check\n(placeholder — written before the discussion is concluded or abandoned: | Item | Where it went | Result | State | User decision |, a row for every Intent Anchor item, log entry [time] and ticket)\n\n## Discussion Log\n\n---\n### [${t.minute}] Started\nCreated from Codex discussion skill.\n`;
  } else {
    status = 'todo';
    const scope = args.scope || 'Included: TBD\nExcluded: TBD';
    const details = typeof args.details === 'string' && args.details.trim() ? args.details : 'TBD.';
    const verification = args.verification || '- Verify each acceptance criterion by running the feature the way its user would, and record what you saw.';
    body = `---\ntype: ticket\nid: ${id}\ntitle: "${title}"\nstatus: ${status}\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Parent\n- Parent: ${parentRef || parentId}\n\n## Intent\n${args.intent || title}${goalBlock(goal)}\n\n## Scope\n${scope}\n\n## Worktrees\nnone\n(One line per git worktree this ticket makes or hands to a worker, written when it is made: "- <path> | <branch> | active"; later "removed (<YYYY-MM-DD>)" or "keep: user: <decision>, <YYYY-MM-DD>".)\n\n## Implementation Details\n${details}\n\n## Acceptance Criteria\n${args.ac || '- [ ] AC1: TBD'}\n\n## Verification\n${verification}\n\n## Execution Results\n(placeholder — parent writes implementation evidence here)\n\n## Skill Use\n(placeholder — one "### <skill>" per skill on the discussion's **Skills:** line; when that line is "none", write "none" here. After the work: "Result: <what the skill produced and where>". At verification: "Check: <what you opened> → match", or "→ mismatch: <where>"; a mismatch joins the Verify list; after its fix add a new Check line, the last one counts; a mismatch that remains is reported to the user.)\n\n## Verification Results\n(placeholder — one line per criterion: "AC1: <what you ran, as its user would> → <what you saw> → pass", or "→ left: <ticket ID that takes it, or user: <decision>, <YYYY-MM-DD>>")\n\n## Reader Check\n(placeholder — person check: who used or read the result and what they did, or "not confirmed"; correction sweep: what the user corrected (generalized), defect type, same defect in N places, fixed, left, or "none")\n\n## Intent Fidelity\n(placeholder — parent compares the result with the discussion's Intent Anchor and Plan here)\n\n## Final Verification\n(placeholder — parent writes the final evaluation here)\n### Correctness\n### Coherence\n### Improvement Opportunities\n\n## Log\n\n---\n### [${t.minute}] Created\nCreated from Codex ticket skill.\n`;
  }
  fs.writeFileSync(filePath, body, 'utf8');
  const link = `[[${wikiTarget(filename)}|${id}]]`;
  if (type === 'ticket') appendIndex(indexPath, `| ${link} | ${title} | ${status} | ${t.date} | ${parentRef || ''} |`);
  else appendIndex(indexPath, `| ${link} | ${title} | ${status} | ${t.date} | ${args.related || ''} |`);
  console.log(path.relative(root, filePath));
}

function main(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv);
  if (options.requireProjectDir && (typeof args['project-dir'] !== 'string' || !path.isAbsolute(args['project-dir']))) {
    console.error('ERROR: the bundled document tool requires --project-dir with the absolute active project path.');
    process.exitCode = 1;
    return;
  }
  const command = args._.shift();
  const title = args._.join(' ').trim() || args.title;
  const root = path.resolve(args['project-dir'] || process.cwd());
  if (!command || !title) {
    console.error(`Usage: node scripts/codex-docs.js <${Object.keys(CREATABLE_TYPES).join('|')}> <title>`);
    process.exit(1);
  }
  if (command === 'investigation' || command === 'investigating') return createInvestigation(root, title, args);
  if (command === 'knowledge') return createKnowledge(root, title, args);
  if (command === 'hotfix') return createHotfix(root, title, args);
  if (Object.prototype.hasOwnProperty.call(CREATABLE_TYPES, command)) return createSimple(root, command, title, args);
  console.error(`Unknown or retired command: ${command}. Supported types: ${Object.keys(CREATABLE_TYPES).join(', ')}`);
  process.exit(1);
}

if (require.main === module) main();

module.exports = { main, createHotfix, createInvestigation, createKnowledge, createSimple, slugify };
