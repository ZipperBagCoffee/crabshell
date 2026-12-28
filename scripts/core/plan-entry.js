'use strict';
// A discussion carries the plan (D123): tickets are made only after the plan
// says how the work will be built, and each ticket carries its part of it.

const TEMPLATE_MARKER = /^\((?:pending|placeholder)\b/i;
// "none" or "none: <reason>" means no skill, written inline or as any list item (D215).
const isNoneEntry = text => /^none\b/i.test(String(text || '').trim());

// Body of a "## Name" section: the text up to the next "## " heading, empty when that heading is
// the very next line.
function sectionBody(content, name) {
  const match = String(content || '').match(new RegExp(`(?:^|\\n)## ${name}[ \\t]*\\r?\\n([\\s\\S]*?)(?=\\n## [^#]|(?<=\\n)## [^#]|$)`));
  return match ? match[1] : null;
}

function isFilled(body) {
  if (body === null) return false;
  const lines = body.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.length === 0 || TEMPLATE_MARKER.test(lines[0])) return false;
  // A template left as is ("{...}" placeholders only, or "TBD") is not a plan.
  return lines.some(line => !/^(?:\*\*[^*]+:\*\*\s*)?(?:\{[^}]*\}|TBD\.?|-\s*TBD\.?)?$/i.test(line));
}

// True when the discussion says how the work will be built: a filled "## Plan"
// section, or a plan log entry ("Plan", "Plan revision").
function discussionHasPlan(content) {
  if (isFilled(sectionBody(content, 'Plan'))) return true;
  return /^### \[[^\]]+\] Plan(?: revision)?\b/im.test(String(content || ''));
}

// True when a ticket's "## Implementation Details" holds real specifics.
function ticketHasDetails(content) {
  const body = sectionBody(content, 'Implementation Details');
  return isFilled(body) && body.split(/\r?\n/).some(line => !isPlaceholderEntry(stripBullet(line)));
}

const PLACEHOLDER_TOKEN = /^(?:\{[^}]*\}(?:\s*:\s*\{[^}]*\})?|(?:TBD|pending)\.?|\((?:pending|placeholder)\b.*)$/i;
const PLACEHOLDER_VALUE = /^(?:\{[^}]*\}(?:\s*:\s*\{[^}]*\})?|(?:TBD|pending)\.?|\((?:pending|placeholder)\b.*|none\s*:?)$/i;
const stripBullet = line => String(line || '').replace(/^\s*[-*]\s+/, '').trim();

// Single-source field extractor (D229): returns the lines of the LAST matching
// "**<label>:**" block (so a later Plan revision wins consistently for both
// planFieldFilled and planSkills), or null when the label is absent.
// Preserves blank-line-separated bullet items while stopping at headings/fields/rules.
function lastFieldLines(content, label) {
  const pattern = new RegExp(`^\\s*\\*\\*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\*\\*\\s*(.*)$`);
  const lines = String(content || '').split(/\r?\n/);
  let start = -1;
  let inline = '';
  let inTickets = false;
  for (let i = 0; i < lines.length; i++) {
    if (PLAN_BOUNDARY.test(lines[i])) inTickets = lines[i].trimEnd() === TICKETS_FIELD;
    if (inTickets && /^\s/.test(lines[i])) continue;
    const match = lines[i].match(pattern);
    if (match) { start = i; inline = match[1]; }
  }
  if (start === -1) return null;
  const value = [inline];
  let sawBullet = false;
  for (let j = start + 1; j < lines.length; j++) {
    const line = lines[j];
    if (/^\s*(?:\*\*|#|---)/.test(line)) break;
    if (!line.trim()) {
      let next = j + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const nextIsBullet = next < lines.length && /^\s*[-*]\s+/.test(lines[next]);
      if (nextIsBullet && (sawBullet || (!inline.trim() && value.length === 1))) continue;
      break;
    }
    if (/^\s*[-*]\s+/.test(line)) sawBullet = true;
    value.push(line);
  }
  return value;
}

// Normalized non-empty entries of a "**<label>:**" block (inline split on ";" for Skills,
// plus bullet/body lines with leading bullet markers stripped once).
function fieldEntries(content, label, { skills = false } = {}) {
  const value = lastFieldLines(content, label);
  if (!value) return null;
  const entries = [];
  const inline = value[0].trim();
  if (inline) {
    if (skills && !isNoneEntry(inline)) entries.push(...inline.split(';').map(s => s.trim()).filter(Boolean));
    else entries.push(inline);
  }
  let sawBullet = false;
  for (let i = 1; i < value.length; i++) {
    const line = value[i];
    if (skills) {
      const item = line.match(/^\s*[-*]\s+(.+)$/);
      if (item) { sawBullet = true; entries.push(item[1].trim()); }
      else if (line.trim()) {
        if (!sawBullet && !entries.length) entries.push(line.trim());
        break;
      }
    } else {
      const cleaned = stripBullet(line);
      if (cleaned) entries.push(cleaned);
    }
  }
  return entries;
}

function isPlaceholderEntry(entry) {
  const trimmed = String(entry || '').trim();
  if (!trimmed || PLACEHOLDER_VALUE.test(trimmed)) return true;
  // A template line whose first part is still in braces ("{the assumption}; same kind elsewhere: {places}").
  if (/^\{[^}]*\}\s*[:;](?:\s|$)/.test(trimmed)) return true;
  const colon = trimmed.search(/:\s/);
  if (colon !== -1) {
    const head = trimmed.slice(0, colon).trim();
    const tail = trimmed.slice(colon + 1).trim();
    if (/^none$/i.test(head) && PLACEHOLDER_TOKEN.test(tail)) return true;
  }
  return false;
}

// True when the effective (last) "**<label>:**" line in the Plan or a Plan revision is
// filled with something other than a template placeholder, TBD, pending or a bare "none";
// "none: <reason>" counts.
function planFieldFilled(content, label) {
  const entries = fieldEntries(content, label, { skills: label === 'Skills' });
  if (!entries || !entries.length) return false;
  return entries.some(entry => !isPlaceholderEntry(entry));
}

// D133: how the result is structured for the person who gets it.
const discussionHasReaderStructure = content => planFieldFilled(content, 'Reader Structure');

// D145 / D229: the design is checked before building, once per discussion. Each line's
// meaning goes into the block message so the writer knows what belongs there.
const DESIGN_FIELD_MEANING = {
  Values: 'every name, list and number the work puts into code, tests or thresholds, and where each comes from (what the project declares, or a parameter with a default)',
  Structure: 'which modules and functions change, why shared business knowledge/contracts stay in one place while incidental duplicate shape waits for a third real case (Rule of Three / AHA), and why no ad hoc special case is added',
  'Start state': 'what existing data, callers or users see right after the change, and how they keep working',
  'User burden': 'what the user has to do',
  Skills: 'each installed skill the work will use and how, one "- <skill>: <how it will be used>" line each (not discussing or ticketing, which run the documents themselves); the ticket later records what each produced and the check of that result against the skill',
  'Design review': 'a reviewer of the same or a higher model tier who did not write the plan reads only the plan and its files ("findings → fixes"); focus on one-way doors (persisted schemas, hook/API contracts, destructive changes) and heavy paths (external processes, large I/O, GPU, hot loops: check-only steps, per-item process spawns, repeated work, fixed sleeps); "none: reversible internal structure" counts for low-risk two-way doors',
};
const DESIGN_FIELDS = Object.keys(DESIGN_FIELD_MEANING);

// D204: skills that run the documents themselves, not the work, are not listed.
const DOCUMENT_SKILLS = new Set(['discussing', 'ticketing']);

// A skill name as written in a plan or a ticket heading: plugin prefix, backticks and a
// leading slash dropped, lower case ("`crabshell:verifying`" → "verifying").
function skillKey(name) {
  return String(name || '').trim().replace(/^[`*/]+|[`*]+$/g, '').replace(/^.*:/, '').trim().toLowerCase();
}

// D204 / D229: the skills the effective (last) **Skills:** block names — inline ("a: how; b: how")
// or "- <skill>: <how>" lines under it. [] for "none: <reason>", placeholder/TBD, or no line.
function planSkills(content) {
  const entries = fieldEntries(content, 'Skills', { skills: true });
  if (!entries || !entries.length) return [];
  const names = [];
  for (const entry of entries) {
    if (!entry || isNoneEntry(entry) || isPlaceholderEntry(entry)) continue;
    const colon = entry.search(/:\s/);
    const key = skillKey(colon === -1 ? entry : entry.slice(0, colon));
    if (key && !DOCUMENT_SKILLS.has(key) && !isPlaceholderEntry(key) && !names.includes(key)) names.push(key);
  }
  return names;
}

function missingDesignFields(content) {
  return DESIGN_FIELDS.filter(field => !planFieldFilled(content, field));
}

// How a host names a skill to run: Claude's Skill tool call by default.
const claudeSkillRef = (name, args) => (args ? `skill="${name}", args="${args}"` : `skill="${name}"`);

// Every problem that blocks a new ticket under this discussion, as one message that
// says how to fix it, or null when the plan is ready. Without a plan yet, only the plan
// message is returned; once a plan exists, missing Reader Structure and missing design
// lines are returned together. The Claude guard and the Codex ticket command both use
// it, so the check and its words exist once; only the way a skill is named differs per
// host (skillRef).
function planProblem(content, parentId, { skillRef = claudeSkillRef } = {}) {
  const discussing = skillRef('discussing', parentId);
  if (!discussionHasPlan(content)) {
    return `the discussion has no plan yet. Write its ## Plan first — how it will be built, files and functions, order, rejected alternatives, risks — show it to the user and record their confirmation (${discussing}), then create the ticket.`;
  }
  const problems = [];
  if (!discussionHasReaderStructure(content)) {
    problems.push(`its plan has no **Reader Structure:** line. If a person will see or read the result, list what they will do (task → where they look → the words there) and every visible text (${skillRef('structuring')}), then show the user. If nobody will, write "none: <reason>".`);
  }
  const missing = missingDesignFields(content);
  if (missing.length) {
    problems.push(`its plan has no design check yet — missing ${missing.map(field => `**${field}:**`).join(', ')}. ${missing.map(field => `${field}: ${DESIGN_FIELD_MEANING[field]}.`).join(' ')} "none: <reason>" counts when a line does not apply or the risk is low.`);
  }
  if (!problems.length) return null;
  const target = problems.length === 1 && !missing.length ? 'it' : 'the lines';
  return `${problems.join(' Also, ')} Add ${target} to ## Plan, or as a Plan revision log entry once tickets exist (${discussing}).`;
}

// D216: acceptance criteria are numbered list items ("- [ ] AC1: …"), so each one gets its own
// pass/left record before verified. One reader for the docs guard, the Codex ticket command
// and the log guard. { numbers: ['AC1', …], unnumbered: [line, …] } over the list items of
// "## Acceptance Criteria" (checkbox optional).
const CRITERION_ITEM = /^\s*[-*]\s+(?:\[[ xX]\]\s*)?(.+)$/;
const CRITERION_NUMBER = /^\**(AC\d+)\**\s*:/;
function acceptanceCriteria(text) {
  const body = sectionBody(text, 'Acceptance Criteria') || '';
  const numbers = [];
  const unnumbered = [];
  for (const line of body.split(/\r?\n/)) {
    const item = line.match(CRITERION_ITEM);
    if (!item) continue;
    const number = item[1].trim().match(CRITERION_NUMBER);
    if (number) numbers.push(number[1]);
    else unnumbered.push(item[1].trim());
  }
  return { numbers, unnumbered };
}

// D236: the current verdict of each criterion in "## Verification Results", read by position,
// never from wording or numbers. A record line opens with its criterion ("AC1: …", also
// "AC1, AC2: …"); indented or arrow lines under it continue it. Arrows split it into fields. A
// verdict is a field that is "pass" and ends its line, or "fail" or "left" alone or before a
// delimiter or a handoff ("Left menu opened" is something seen). On a line that ends in pass, a
// "left: …" or "failed: …" field with detail is what was seen; alone it still ends the evidence.
// A line under the record needs no arrow to open with fail or left. The last verdict counts, so a
// later note or another criterion's result changes nothing. A pass is evidenced when its own
// record says before it what was done (in words) and what was seen (a number will do); a fail or
// left ends the evidence before it. Map: 'AC1' → { verdict: 'pass' | 'fail' | 'left', evidenced, text }.
const RECORD_HEAD = /^((?:AC\d+\b(?:\s*(?:,|·|\/|&|and|및)\s*(?=AC\d))?)+)([^:]*?)(:|→|->)(.*)$/;
const FIELD_ARROW = /→|->/;
const OPEN_VERDICT = /^(?:(fail)(?:ed)?(?=$|\s*[:;,.(—–]|\s+-\s)|(left)(?=$|\s*[:;,.(—–]|\s+-\s|\s+(?:user:|why:|[DP]\d{3}_T\d{3}\b)))/i;
function criterionVerdicts(text) {
  const verdicts = new Map();
  let record = null;
  for (const raw of (sectionBody(text, 'Verification Results') || '').split(/\r?\n/)) {
    const line = raw.replace(/~~.*?~~|\*\*|`/g, '');
    const body = line.replace(/^\s*(?:[-*]\s+)?(?:\[[ xX]\]\s*)?/, '');
    const head = body.match(RECORD_HEAD);
    let fields;
    if (head) {
      record = { numbers: head[1].match(/AC\d+/g), evidence: 0 };
      fields = head[4].split(FIELD_ARROW);
      // "AC1 opened it → saw it → pass": what stands before the first arrow is a field too.
      if (head[3] !== ':') fields.unshift(head[2]);
    } else if (record && body && (/^\s/.test(line) || /^(?:→|->)/.test(body))) {
      fields = body.split(FIELD_ARROW);
    } else {
      record = null;
      continue;
    }
    fields = fields.map(part => part.trim());
    const last = fields.length - 1;
    const passes = (head || last > 0) && /^pass\.?$/i.test(fields[last]);
    fields.forEach((field, index) => {
      const pass = passes && index === last;
      const word = field.match(OPEN_VERDICT);
      const open = word && (!passes || field.replace(/\.$/, '') === word[0]) ? word : null;
      if (!open && !pass) {
        if ((record.evidence ? /[\p{L}\p{N}]/u : /\p{L}/u).test(field)) record.evidence++;
        return;
      }
      for (const number of record.numbers) {
        verdicts.set(number, { verdict: pass ? 'pass' : (open[1] || open[2]).toLowerCase(), evidenced: pass && record.evidence >= 2, text: body });
      }
      if (open) record.evidence = 0;
    });
  }
  return verdicts;
}
const CRITERIA_FORMAT = 'number each acceptance criterion ("- [ ] AC1: …", "- [ ] AC2: …"), one per result its user gets that can fail separately, so each gets its own pass, fail or left record; the ticket is verified when every one passes';

// Only the current Plan supplies tickets. A nested heading or bold label in
// Details belongs to that ticket, even after a blank line.
const TICKETS_FIELD = '**Tickets:**';
const PLAN_BOUNDARY = /^(?:\*\*[^*]+:\*\*|#{1,6}(?:\s|$))/;
const TICKET_HEADER = /^- (T\d+):\s*(.*)$/;
const TICKET_FIELD = /^- (Details|Scope|Verification):\s*(.*)$/;
function planTickets(text) {
  const lines = (sectionBody(text, 'Plan') || '').split(/\r?\n/);
  const start = lines.findLastIndex(line => line.trimEnd() === TICKETS_FIELD);
  if (start < 0) throw new Error('Missing ' + TICKETS_FIELD + ' block in ## Plan.');
  const tickets = [];
  const labels = new Set();
  let current, field, indent;
  for (const line of lines.slice(start + 1)) {
    if (PLAN_BOUNDARY.test(line)) break;
    if (!line.trim()) continue;
    const header = line.match(TICKET_HEADER);
    if (header) {
      const [, label, title] = header;
      if (labels.has(label) || isPlaceholderEntry(title)) throw new Error('Invalid or duplicate ticket header: ' + line);
      labels.add(label);
      current = { title: title.trim(), ac: '' };
      tickets.push(current);
      field = null;
      indent = 0;
      continue;
    }
    const depth = line.length - line.trimStart().length;
    if (!current || !depth) throw new Error('Expected "- T1: title" in ' + TICKETS_FIELD + ', got ' + line);
    if (!indent) indent = depth;
    if (depth > indent && field === 'details') {
      // Keep a nested level-two heading from opening a new ticket section.
      current.details += (current.details ? '\n' : '') + (/^##\s/.test(line.trim()) ? line : line.trim());
      continue;
    }
    if (depth !== indent) throw new Error('Invalid indentation in ' + current.title + ': ' + line);
    const item = line.trim();
    const match = item.match(TICKET_FIELD);
    if (match) {
      field = match[1].toLowerCase();
      if (Object.hasOwn(current, field)) throw new Error('Duplicate ' + match[1] + ' in ' + current.title);
      if (field !== 'details' && isPlaceholderEntry(match[2])) throw new Error('Empty ' + match[1] + ' in ' + current.title);
      current[field] = match[2];
    } else {
      field = null;
      const number = item.slice('- [ ] '.length).match(CRITERION_NUMBER);
      if (!item.startsWith('- [ ] ') || !number || isPlaceholderEntry(item.slice('- [ ] '.length + number[0].length))) {
        throw new Error(current.title + ': ' + CRITERIA_FORMAT + '. Invalid line: ' + item);
      }
      current.ac += (current.ac ? '\n' : '') + item;
    }
  }
  if (!tickets.length) throw new Error('Empty ' + TICKETS_FIELD + ' block in ## Plan.');
  return tickets;
}

module.exports = {
  acceptanceCriteria, criterionVerdicts, CRITERIA_FORMAT, planTickets,
  discussionHasPlan, discussionHasReaderStructure, ticketHasDetails, sectionBody,
  planFieldFilled, fieldEntries, DESIGN_FIELDS, missingDesignFields, planProblem, planSkills, skillKey,
};
