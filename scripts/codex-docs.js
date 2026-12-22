#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { normalizePath } = require('./transcript-utils');

const { STORAGE_ROOT } = require('./constants');
const { DOC_TYPES, documentArgs, parentIdFromLink, SKILLS_HINT } = require('./core/doc-types');
const { ensureDir } = require('./utils');
const { planProblem, planTickets, planFieldFilled, planSkills, ticketHasDetails, DESIGN_FIELDS, acceptanceCriteria, CRITERIA_FORMAT } = require('./core/plan-entry');
const { splitIndexRow, cellId } = require('./core/index-rows');
const { findDocument } = require('./core/doc-lookup');
const { parseDocGoal } = require('./core/project-memory');
const { sectionBody } = require('./core/plan-entry');
const { withStateLock } = require('./core/state-lock');
const {
  CARRIED_COLUMNS, CARRIED_FROM_LABEL, CARRIED_SECTION, TABLE_HEADER, USER_WORDS_SINCE,
  leftRows, leftoverLine, newTicketProblem, openDiscussions, openMessage, untakenLeftovers,
} = require('./core/discussion-close');

// D226: a document's one-line contribution to the project goal ("G1 — ...", "S2 — ...",
// "informs G1 — ...", "independent — ...", "unset"), written as "**Goal:** <value>" under
// the section the discussing pipeline names. A bare --goal flag (no value) writes nothing.
const goalValue = args => (typeof args.goal === 'string' && args.goal.trim() ? args.goal.trim() : '');
const goalBlock = value => (value ? `\n\n**Goal:** ${value}` : '');

// One argument per design line of the Plan (D145_T003), named from the same field list the
// ticket check reads: --values, --structure, --start-state, --user-burden, --skills, --design-review.
const designArgName = field => field.toLowerCase().replace(/\s+/g, '-');
function skillLines(value) {
  const items = value.trim().split(/\s*(?:;|\r?\n)\s*/).map(item => item.replace(/^[-*]\s+/, '')).filter(Boolean);
  if (items.length === 1 && /^none\b/i.test(items[0])) return ' ' + items[0];
  return items.map(item => '\n- ' + item).join('');
}

function designLines(args) {
  return DESIGN_FIELDS.map(field => {
    const value = args[designArgName(field)];
    if (field === 'Skills' && typeof value === 'string' && value.trim()) return '\n**Skills:**' + skillLines(value);
    return typeof value === 'string' && value.trim() ? `\n**${field}:** ${value}` : '';
  }).join('');
}

const skillRef = (name, args) => `the ${name} skill${args ? ` for ${args}` : ''}`;

const ALL_TYPES = Object.fromEntries(DOC_TYPES.map(type => [type.dir, { dir: type.dir, prefix: type.prefix, title: type.title, index: type.indexColumns }]));
// D, T, I, H and K are created (H: a small change, D214); P and W stay readable/log-only.
const CREATABLE_TYPES = Object.fromEntries(DOC_TYPES.filter(type => type.creatable).map(type => [type.dir, ALL_TYPES[type.dir]]));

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
    .normalize('NFC')
    .replace(/[\\/:*?"<>|#`]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60)
    .replace(/^-|-$/g, '')
    .toLowerCase().normalize('NFC') || 'untitled';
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

function appendIndex(indexPath, row) {
  const current = fs.readFileSync(indexPath, 'utf8');
  const newline = current.match(/\r?\n/)?.[0] || '\n';
  const separator = current && !current.endsWith('\n') ? newline : '';
  fs.appendFileSync(indexPath, separator + row + newline, 'utf8');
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
  console.log(normalizePath(path.relative(root, filePath)));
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
  const content = `---\ntype: investigation\nid: ${id}\ntitle: "${title}"\nstatus: open\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Topic\n${topic}${goalBlock(goalValue(args))}\n\n## Constraints\n${constraints}\n\n## Questions\n${questions}\n\n## Sources\n${sources}\n\n## Investigation Log\n\n### Findings: {source or focus area}\nTBD. Record queries, URLs, files, commands, dates, and observed outputs.\n\n## Cross-Review\nCross-review level used and why (independent reviewer or parent source check): TBD.\n\n## Synthesis\nTBD. Integrate the reviewed evidence into a coherent answer.\n\n## Conclusions\n- Key findings: TBD\n- Confidence level: TBD\n- Gaps/unknowns: TBD\n\n## Log\n### [${t.minute}] Investigation started\nCreated with the investigating skill.\n`;
  fs.writeFileSync(filePath, content, 'utf8');
  appendIndex(indexPath, `| [[${wikiTarget(filename)}|${id}]] | ${title} | open | ${t.date} | ${args.related || ''} |`);
  console.log(normalizePath(path.relative(root, filePath)));
}

function printNextSkills(content) {
  const names = planSkills(content);
  if (names.length) console.log(SKILLS_HINT + names.join(', '));
}

// D214: a small change gets a hotfix document written right before the edit. It starts
// in-progress (the work gate reads it as active) and lists the skills the fix uses.
function createHotfix(root, title, args) {
  const skills = typeof args.skills === 'string' ? skillLines(args.skills) : '';
  if (!planFieldFilled(`**Skills:**${skills}`, 'Skills')) {
    console.error('ERROR: a hotfix needs --skills: each skill the fix uses and how ("a: how; b: how"), or "none: <reason>".');
    process.exit(1);
  }
  const { dir, indexPath } = ensureIndex(root, 'hotfix');
  const id = nextId(dir, 'H');
  const t = nowParts();
  const filename = `${id}-${slugify(title)}.md`;
  const filePath = path.join(dir, filename);
  const content = `---\ntype: hotfix\nid: ${id}\ntitle: "${title}"\nstatus: in-progress\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Problem\n${args.problem || title}${goalBlock(goalValue(args))}\n${args.kind ? `\n**Kind:** ${args.kind}\n` : ''}\n## Fix\n${args.fix || 'TBD (file → what changes).'}\n\n**Skills:**${skills}\n\n## Check\n${args.check || 'TBD (how the fix is checked, then the result).'}\n\n## Log\n\n---\n### [${t.minute}] Created\nCreated with the hotfix skill.\n`;
  fs.writeFileSync(filePath, content, 'utf8');
  appendIndex(indexPath, `| [[${wikiTarget(filename)}|${id}]] | ${title} | in-progress | ${t.date} |`);
  console.log(normalizePath(path.relative(root, filePath)));
  printNextSkills(content);
}

// Preserve the original bytes outside Related, including both forms of wiki
// links ([[file|ID]] and [[file\|ID]]) and the file's newline convention.
function updateRelated(root, parentId, tickets) {
  const index = path.join(root, STORAGE_ROOT, ALL_TYPES.discussion.dir, 'INDEX.md');
  if (!fs.existsSync(index)) return;
  const original = fs.readFileSync(index, 'utf8');
  const lines = original.split('\n');
  let related = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Compare normalized cells, but splice the original line at its original offsets.
    const cells = splitIndexRow(line.normalize('NFC'));
    if (!cells) continue;
    if (cells[0] === 'ID') related = cells.indexOf('Related');
    if (related < 0 || related >= cells.length || cellId(cells[0]) !== parentId) continue;
    const links = tickets.filter(({ id }) => !new RegExp('\\b' + id + '\\b').test(cells[related]))
      .map(({ link }) => link.replace('|', '\\|'));
    if (!links.length) return;
    // splitIndexRow unescapes the cells. Locate the original separators for the splice.
    const pipes = Array.from(line.matchAll(/\[\[[^\]]*\]\]|\\\||\|/g)).filter(m => m[0] === '|');
    const start = pipes[related].index + 1;
    const end = pipes[related + 1]?.index ?? line.replace(/\r$/, '').length;
    const raw = line.slice(start, end);
    const value = raw.trimEnd();
    const addition = links.join(', ');
    const cell = value ? value + ', ' + addition + raw.slice(value.length) : ' ' + addition + ' ';
    lines[i] = line.slice(0, start) + cell + line.slice(end);
    fs.writeFileSync(index, lines.join('\n'), 'utf8');
    return;
  }
}

const titleKey = title => title.trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFC');

function existingTitles(root, parentId) {
  const dir = path.join(root, STORAGE_ROOT, ALL_TYPES.ticket.dir);
  const titles = new Set();
  if (!fs.existsSync(dir)) return titles;
  for (const file of fs.readdirSync(dir)) {
    if (!file.startsWith(parentId + '_T') || !file.endsWith('.md')) continue;
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const title = text.match(/^title:[ \t]*(.+)$/m)?.[1] || text.match(/^# \S+ - (.+)$/m)?.[1];
    if (title) titles.add(titleKey(title.trim().replace(/^(['"])(.*)\1$/, '$2')));
  }
  return titles;
}

// Use the same fenced document as the manual Write fallback. Keep the
// instructions intact and fill only the sections supplied by the caller.
function ticketTemplate() {
  const file = path.join(__dirname, '..', 'skills', 'ticketing', 'references', 'ticket-template.md');
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const template = source.match(/^```\n(---\ntype: ticket\n[\s\S]*?)^```$/m)?.[1];
  if (!template) throw new Error('Missing ticket document template in ' + file);
  return template;
}

function renderTicket(template, id, title, args, t) {
  const fields = {
    Parent: '- Parent: ' + args.parent,
    Intent: (args.intent || title) + goalBlock(goalValue(args)),
    Scope: args.scope || 'Included: TBD\nExcluded: TBD',
    'Implementation Details': typeof args.details === 'string' && args.details.trim() ? args.details : 'TBD.',
    'Acceptance Criteria': args.ac || '- [ ] AC1: TBD',
    Verification: args.verification || '- For each acceptance criterion: do on the finished result what its user would do, up to the result, and record what you did and saw. What could not be checked is left, never pass.',
  };
  const tokens = {
    '{PARENT}_T{NNN}': id, '{title}': title, '{YYYY-MM-DD}': t.date,
    '{YYYY-MM-DD HH:MM}': t.minute, '{work plan for this ticket}': 'Created with the ticket skill.',
  };
  return template.split(/(?=^## )/m).map(section => {
    const name = section.match(/^## (.+)\n/)?.[1];
    if (Object.hasOwn(fields, name)) return '## ' + name + '\n' + fields[name] + '\n\n';
    if (name && name !== 'Log') return section;
    return section.replace(/\{PARENT\}_T\{NNN\}|\{[^{}\n]+\}/g, key => tokens[key] ?? key);
  }).join('');
}

// D233: what a new discussion takes over from the closed ones --from names: their rows left
// undone (with why and how next time) and their [User] constraints. D234: the [User] lines of a
// discussion made before the rule against quoting the user (USER_WORDS_SINCE) may hold the
// user's words as said, so one line points to them instead; no created date counts as before.
function carriedOver(root, from) {
  if (from === undefined) return { ids: [], rows: [], constraints: [] };
  const ids = typeof from === 'string' ? [...new Set(from.match(/\bD\d{3}\b/g) || [])] : [];
  if (!ids.length) throw new Error('--from needs the closed discussions to carry from: --from=D001 or --from=D001,D002.');
  const open = new Set(openDiscussions(root).map(row => row.id));
  const rows = [];
  const constraints = [];
  for (const id of ids) {
    const file = findDocument(path.join(root, STORAGE_ROOT), ALL_TYPES.discussion.dir, id);
    if (!file) throw new Error('--from=' + id + ': ' + id + ' does not exist under ' + ALL_TYPES.discussion.dir + '.');
    if (open.has(id)) throw new Error('--from=' + id + ': ' + id + ' is still open; close it first.');
    const text = fs.readFileSync(file, 'utf8');
    for (const row of leftRows(text)) rows.push({ from: id + ' ' + row.item, left: row.result, why: row.why, next: row.next });
    const body = text.replace(/\r\n/g, '\n');
    const userLines = (sectionBody(body, 'Constraints') || '').split('\n').map(line => line.trim()).filter(item => /^[-*]\s*\[User\]/.test(item));
    if (!userLines.length) continue;
    const created = ((body.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '').match(/^created:\s*["']?(\d{4}-\d{2}-\d{2})/m);
    if (created && created[1] >= USER_WORDS_SINCE) constraints.push(...userLines.map(item => (/\(from D\d{3}\)\s*$/.test(item) ? item : item + ' (from ' + id + ')')));
    else constraints.push('- [User] ' + userLines.length + ' constraint line(s) in ' + id + "'s ## Constraints were written before " + USER_WORDS_SINCE + ", when the user's words were copied as said; they are not copied here. Read them there; write one here only as a plain restatement the user confirmed. (from " + id + ')');
  }
  return { ids, rows, constraints };
}

const tableCell = value => String(value || '').replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|').trim();

function carriedBlock(carried) {
  if (!carried.ids.length) return '';
  const header = '| ' + CARRIED_COLUMNS.join(' | ') + ' |\n|' + CARRIED_COLUMNS.map(() => '---').join('|') + '|';
  const rows = carried.rows.map((row, i) => '| C' + (i + 1) + ' | ' + [row.from, row.left, row.why, row.next].map(tableCell).join(' | ') + ' |');
  return '\n\n## ' + CARRIED_SECTION + '\n' + (rows.length ? header + '\n' + rows.join('\n') : 'Nothing was left undone in ' + carried.ids.join(', ') + '.');
}

// One discussion is open at a time (D233). The check, the number and the write share one lock,
// so two runs at once cannot both pass.
function createDiscussion(root, title, args) {
  const index = ensureIndex(root, 'discussion');
  return withStateLock(index.indexPath, () => {
    const open = openDiscussions(root);
    if (open.length) throw new Error('New discussion refused: ' + openMessage(open));
    const carried = carriedOver(root, args.from);
    const doc = writeSimple(root, 'discussion', title, { ...args, carried }, index, nextId(index.dir, index.spec.prefix));
    console.log(doc.relative);
    if (carried.ids.length) return;
    const left = untakenLeftovers(root);
    if (left.length) console.log('Left from closed discussions. ' + leftoverLine(left) + ' To take them up in this one, add "' + CARRIED_FROM_LABEL + ' <ID>" under Intent and a "## ' + CARRIED_SECTION + '" table (' + CARRIED_COLUMNS.join(' | ') + ').');
  });
}

function createTickets(root, title, args, batch) {
  const parentRef = args.parent || (!batch && args.plan);
  const parentId = parentIdFromLink(parentRef);
  if (!parentId || (batch && !parentId.startsWith('D'))) {
    throw new Error(batch ? 'tickets requires --parent=D###.' : 'ticket creation requires --parent with a discussion (D###) or existing plan (P###).');
  }
  const discussion = parentId.startsWith('D');
  const folder = discussion ? ALL_TYPES.discussion.dir : ALL_TYPES.plan.dir;
  const parentFile = findDocument(path.join(root, STORAGE_ROOT), folder, parentId);
  if (!parentFile) throw new Error('Parent ' + parentId + ' does not exist under ' + folder + '.');
  const parentText = discussion ? fs.readFileSync(parentFile, 'utf8') : '';
  let goal = goalValue(args);
  if (discussion) {
    const over = newTicketProblem(root, parentId);
    if (over) throw new Error('New ticket under ' + parentId + ' refused: ' + over);
    const problem = planProblem(parentText, parentId, { skillRef });
    if (problem) throw new Error('New ticket under ' + parentId + ' refused: ' + problem);
    const inherited = parseDocGoal(parentText);
    if (!goal && inherited.kind !== 'unset') goal = inherited.raw;
  }

  // Preflight the whole block, even entries that will be skipped. No folder,
  // document or INDEX is created until all inputs have passed.
  const items = batch ? planTickets(parentText) : [{ ...args, title }];
  if (discussion) {
    for (const item of items) {
      if (typeof item.details !== 'string' || !ticketHasDetails('## Implementation Details\n' + item.details + '\n')) {
        throw new Error(item.title + ' needs --details (Details: each file → function/section → what changes).');
      }
      const criteria = acceptanceCriteria('## Acceptance Criteria\n' + (item.ac || '') + '\n');
      if (!criteria.numbers.length || criteria.unnumbered.length || new Set(criteria.numbers).size !== criteria.numbers.length) {
        throw new Error(item.title + ' needs --ac with numbered criteria: ' + CRITERIA_FORMAT + '.');
      }
    }
  }
  const existing = batch ? existingTitles(root, parentId) : new Set();
  const seen = new Set();
  const pending = items.filter(item => {
    const key = titleKey(item.title);
    if (seen.has(key)) throw new Error('Duplicate ticket title in batch: ' + item.title);
    seen.add(key);
    return !existing.has(key);
  });
  if (!pending.length) return console.log('0 tickets created.');
  const template = ticketTemplate();
  const index = ensureIndex(root, 'ticket');
  const prefix = parentId + '_T';
  const first = Number(nextId(index.dir, prefix).slice(prefix.length));
  const tickets = pending.map((item, i) => {
    const id = prefix + String(first + i).padStart(3, '0');
    return writeSimple(root, 'ticket', item.title, { ...item, parent: parentRef, goal }, index, id, template);
  });
  if (discussion) updateRelated(root, parentId, tickets);
  for (const ticket of tickets) console.log(ticket.relative);
  if (discussion) printNextSkills(parentText);
}

function createSimple(root, type, title, args) {
  if (type === 'ticket' || type === 'tickets') return createTickets(root, title, args, type === 'tickets');
  if (type === 'discussion') return createDiscussion(root, title, args);
  const index = ensureIndex(root, type);
  const doc = writeSimple(root, type, title, args, index, nextId(index.dir, index.spec.prefix));
  console.log(doc.relative);
}

function writeSimple(root, type, title, args, { dir, indexPath }, id, template) {
  const goal = goalValue(args);
  const parentRef = args.parent;
  const slug = slugify(title);
  const t = nowParts();
  const filename = `${id}-${slug}.md`;
  const filePath = path.join(dir, filename);
  let body;
  let status;
  if (type === 'discussion') {
    status = 'open';
    const carried = args.carried || { ids: [], rows: [], constraints: [] };
    const constraints = [listFromArg(args.constraints, '- [Project] none declared'), ...carried.constraints].join('\n');
    const carriedLine = carried.ids.length ? `\n\n${CARRIED_FROM_LABEL} ${carried.ids.join(', ')}` : '';
    const ia = listFromArg(args.ia, 'IA-1: TBD');
    const outOfScope = listFromArg(args['out-of-scope'], '- none stated');
    const convergence = args.convergence || 'Not applicable.';
    const planBody = typeof args.how === 'string' && args.how.trim()
      ? args.how
      : '(placeholder — plan before tickets: approach, each file → what changes, order, rejected alternatives, risks, intent check, user confirmation)';
    const reader = typeof args.reader === 'string' && args.reader.trim() ? `\n**Reader Structure:** ${args.reader}` : '';
    body = `---\ntype: discussion\nid: ${id}\ntitle: "${title}"\nstatus: ${status}\ncreated: ${t.date}\ntags: []\n---\n\n# ${id} - ${title}\n\n## Intent\n${args.intent || title}${goalBlock(goal)}${carriedLine}\n\n## Context\n${args.context || 'TBD.'}${carriedBlock(carried)}\n\n## Constraints\n${constraints}\n\n## Intent Anchor\n${ia}\n\n## Out of Scope\n${outOfScope}\n\n## IA Source Mapping\n| IA Item | What the user asked (generalized, not quoted) | Mapping Type |\n|---------|---------------------------------------------|-------------|\n\n## Convergence Criteria\n${convergence}\n\n## Plan\n${planBody}${reader}${designLines(args)}\n\n## Closing Check\n(placeholder — written before the discussion is concluded or abandoned: ${TABLE_HEADER}, a row for every Intent Anchor item, carried-over item, log entry [time] and ticket; a row left undone says why and how to do it next time)\n\n## Discussion Log\n\n---\n### [${t.minute}] Started\nCreated with the discussion skill.\n`;
  } else {
    status = 'todo';
    body = renderTicket(template, id, title, args, t);
  }
  fs.writeFileSync(filePath, body, 'utf8');
  const link = `[[${wikiTarget(filename)}|${id}]]`;
  const lastCell = type === 'ticket' ? parentRef : args.related || '';
  appendIndex(indexPath, `| ${link} | ${title.replace(/(?<!\\)\|/g, '\\|')} | ${status} | ${t.date} | ${lastCell} |`);
  return { id, link, relative: normalizePath(path.relative(root, filePath)) };
}

function main(argv = process.argv.slice(2), options = {}) {
  const args = documentArgs(argv);
  const root = args['project-dir'] ?? (options.requireProjectDir ? null : process.env.CLAUDE_PROJECT_DIR);
  if (typeof root !== 'string' || !path.isAbsolute(root)) {
    console.error('ERROR: the document tool requires --project-dir with the absolute active project path.' +
      (options.requireProjectDir ? '' : ' Alternatively set CLAUDE_PROJECT_DIR.'));
    process.exitCode = 1;
    return;
  }
  const command = args._.shift();
  const title = args._.join(' ').trim() || args.title;
  if (!command || (command !== 'tickets' && !title)) {
    console.error(`Usage: node scripts/codex-docs.js <${Object.keys(CREATABLE_TYPES).join('|')}> <title> or tickets --parent=D###`);
    process.exit(1);
  }
  if (command === 'investigation') return createInvestigation(root, title, args);
  if (command === 'knowledge') return createKnowledge(root, title, args);
  if (command === 'hotfix') return createHotfix(root, title, args);
  if (command === 'tickets' || Object.hasOwn(CREATABLE_TYPES, command)) {
    try { return createSimple(root, command, title, args); }
    catch (error) {
      console.error('ERROR: ' + error.message);
      process.exitCode = 1;
      return;
    }
  }
  console.error(`Unknown or retired command: ${command}. Supported types: ${Object.keys(CREATABLE_TYPES).join(', ')}`);
  process.exit(1);
}

if (require.main === module) main();

module.exports = { main, createHotfix, createInvestigation, createKnowledge, createSimple, slugify };
