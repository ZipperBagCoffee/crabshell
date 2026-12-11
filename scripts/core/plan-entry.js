'use strict';
// A discussion carries the plan (D123): tickets are made only after the plan
// says how the work will be built, and each ticket carries its part of it.

const TEMPLATE_MARKER = /^\((?:pending|placeholder)\b/i;
// "none" or "none: <reason>" means no skill, written inline or as any list item (D215).
const isNoneEntry = text => /^none\b/i.test(String(text || '').trim());

// Body of a "## Name" section: the text up to the next "## " heading.
function sectionBody(content, name) {
  const match = String(content || '').match(new RegExp(`(?:^|\\n)## ${name}[ \\t]*\\r?\\n([\\s\\S]*?)(?=\\n## [^#]|$)`));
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
// section, or a plan log entry ("Plan", "Plan revision", "Cycle N plan").
function discussionHasPlan(content) {
  if (isFilled(sectionBody(content, 'Plan'))) return true;
  return /^### \[[^\]]+\] (?:Plan(?: revision)?|Cycle \d+ plan)\b/im.test(String(content || ''));
}

// True when a ticket's "## Implementation Details" holds real specifics.
function ticketHasDetails(content) {
  return isFilled(sectionBody(content, 'Implementation Details'));
}

// True when a "**<label>:**" line in the Plan or a Plan revision is filled: it, or the
// lines under it, hold something other than a template placeholder, TBD, pending or a
// bare "none"; "none: <reason>" counts. This only sees that the line is filled in; the
// user judges its content when they confirm the plan.
function planFieldFilled(content, label) {
  const pattern = new RegExp(`^\\s*\\*\\*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\*\\*\\s*(.*)$`);
  const lines = String(content || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(pattern);
    if (!match) continue;
    const value = [match[1]];
    for (let j = i + 1; j < lines.length && lines[j].trim() && !/^\s*(?:\*\*|#|---)/.test(lines[j]); j++) value.push(lines[j]);
    const filled = value.map(line => line.trim()).filter(Boolean).some(line =>
      !/^\{.*\}$/.test(line) && !/^(?:TBD|pending)\.?$/i.test(line) && !/^\((?:pending|placeholder)\b/i.test(line) && !/^none\s*:?$/i.test(line));
    if (filled) return true;
  }
  return false;
}

// D133: how the result is structured for the person who gets it.
const discussionHasReaderStructure = content => planFieldFilled(content, 'Reader Structure');

// D145: the design is checked before building, once per discussion. Each line's
// meaning goes into the block message so the writer knows what belongs there.
const DESIGN_FIELD_MEANING = {
  Values: 'every name, list and number the work puts into code, tests or thresholds, and where each comes from (what the project declares, or a parameter with a default)',
  Structure: 'which modules and functions change, and why no special case or second copy of code is added',
  'Start state': 'what existing data, callers or users see right after the change, and how they keep working',
  'User burden': 'what the user has to do',
  Skills: 'each installed skill the work will use and how, one "- <skill>: <how it will be used>" line each (not discussing or ticketing, which run the documents themselves); the ticket later records what each produced and the check of that result against the skill',
  'Design review': 'a reviewer of the same or a higher model tier who did not write the plan reads only the plan and its files; on heavy paths (external processes, large I/O, GPU, hot loops) they also look for check-only steps on the normal path, a new process per item, repeated work or discarded results, full recomputation when nothing changed, and fixed sleeps; write "findings → fixes"',
};
const DESIGN_FIELDS = Object.keys(DESIGN_FIELD_MEANING);

// D204: skills that run the documents themselves, not the work, are not listed.
const DOCUMENT_SKILLS = new Set(['discussing', 'ticketing']);

// A skill name as written in a plan or a ticket heading: plugin prefix, backticks and a
// leading slash dropped, lower case ("`crabshell:verifying`" → "verifying").
function skillKey(name) {
  return String(name || '').trim().replace(/^[`*/]+|[`*]+$/g, '').replace(/^.*:/, '').trim().toLowerCase();
}

// D204: the skills the plan says the work uses — the last **Skills:** line (a Plan
// revision wins), its inline value ("a: how; b: how", as the Codex --skills argument
// writes it) or the "- <skill>: <how>" lines under it. [] for "none: <reason>" or no line.
function planSkills(content) {
  const lines = String(content || '').split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) if (/^\s*\*\*Skills:\*\*/.test(lines[i])) start = i;
  if (start === -1) return [];
  const inline = lines[start].replace(/^\s*\*\*Skills:\*\*\s*/, '');
  if (isNoneEntry(inline)) return [];
  const entries = inline.trim() ? inline.split(';') : [];
  for (let j = start + 1; j < lines.length && !/^\s*(?:\*\*|#|---)/.test(lines[j]); j++) {
    const item = lines[j].match(/^\s*[-*]\s+(.+)$/);
    if (item) entries.push(item[1]);
    else if (lines[j].trim()) break;
  }
  const names = [];
  for (const entry of entries) {
    if (isNoneEntry(entry)) continue;
    const colon = entry.search(/:\s/);
    const key = skillKey(colon === -1 ? entry : entry.slice(0, colon));
    if (key && !DOCUMENT_SKILLS.has(key) && !names.includes(key)) names.push(key);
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
const CRITERIA_FORMAT = 'number each acceptance criterion ("- [ ] AC1: …", "- [ ] AC2: …") so each gets its own pass or left record before the ticket is verified';

module.exports = {
  acceptanceCriteria, CRITERIA_FORMAT,
  discussionHasPlan, discussionHasReaderStructure, ticketHasDetails, sectionBody,
  planFieldFilled, DESIGN_FIELDS, missingDesignFields, planProblem, planSkills, skillKey,
};
