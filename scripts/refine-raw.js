'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { fileWrites, shellCommand, transcriptCall } = require('./core/tool-shape');
const { keepHead, keepFirst } = require('./core/cut');
const { L1_COMMAND_CHARS, L1_TOOL_OUTPUT_CHARS, L1_DIFF_LINES, L1_DIFF_CHARS } = require('./core/memory-budgets');
// Loaded on first use: counter.js loads this module on every tool call, and most calls
// refine nothing.
let userWordsModule;
const userWords = () => userWordsModule || (userWordsModule = require('./core/user-words'));
let humanOrigin;
const HUMAN = () => humanOrigin || (humanOrigin = require('./core/prompt-origin').HUMAN_ORIGIN);
let agyTranscriptModule;
const agyTranscript = () => agyTranscriptModule || (agyTranscriptModule = require('./core/agy-transcript'));

// A message the person typed while a turn ran is written to the transcript when it is
// delivered, after entries with later times, and its entry keeps the time it was typed.
// extract-delta takes only lines after its saved time, so a save between the typing and the
// delivery left the message out for good (D194_T001 review: about 9% of such messages in
// three recorded transcripts). Its L1 line takes a time just after the latest line written
// before it and keeps the typed time in typedAt. Only these lines move: another line with an
// earlier time is left as it is, so nothing already saved is queued again.
const deliveredLate = new WeakSet();
// The end of an L1 file read to find its latest time (lines are short; one buffer).
const L1_TAIL_BYTES = 64 * 1024;

// A user entry that another sender started (origin.kind other than a person: a task
// notification, say) becomes one notice line: its kind and the start of its worded text,
// this many characters at most. The whole envelope (a finished worker's report) stays in
// the transcript; the L1 only notes that it arrived and what it says first.
const L1_NOTICE_CHARS = 200;
const MARKUP_TAG = /<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?>/g;
// Elements the host adds to every notification with the same text (Claude Code 2.1.334 task
// notification, scripts/fixtures/hook-payloads/refine-raw/claude-transcript-l1-sources.json):
// left out so the notice line holds the task's own summary and result.
const NOTICE_HOST_ELEMENTS = ['note'];
const HOST_ELEMENT = new RegExp(`<(${NOTICE_HOST_ELEMENTS.join('|')})(?:\\s[^<>]*)?>[\\s\\S]*?</\\1>`, 'g');

// The first lines of one side of an edit, cut to the L1 diff size, saying what was left out.
const diffSide = text => keepHead(keepFirst(text.split(/\r?\n/), L1_DIFF_LINES, { label: 'more lines' }).join('\n'), L1_DIFF_CHARS);

// Types to completely remove
const JUNK_TYPES = [
  'queue-operation',
  'file-history-snapshot'
];

// Process a single raw.jsonl file into l1.jsonl
async function refineRaw(inputPath, outputPath) {
  const output = [];

  const rl = readline.createInterface({
    input: fs.createReadStream(inputPath),
    crlfDelay: Infinity
  });

  for await (const line of rl) {
    const refined = processLine(line);
    if (Array.isArray(refined)) {
      output.push(...refined);
    } else if (refined) {
      output.push(refined);
    }
  }

  const lines = placeLateLines(output, null).map(entry => JSON.stringify(entry));
  fs.writeFileSync(outputPath, lines.join('\n'));
  return output.length;
}

// The latest ts among the last lines of an existing L1 file, or null. Reads the end of the
// file, twice as much each time no whole line with a ts is in it (one long line), up to all of it.
function latestTs(l1Path) {
  let fd;
  try {
    fd = fs.openSync(l1Path, 'r');
    const size = fs.fstatSync(fd).size;
    for (let length = Math.min(size, L1_TAIL_BYTES); length > 0; length = Math.min(size, length * 2)) {
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, size - length);
      let latest = null;
      for (const line of buffer.toString('utf8').split('\n')) {
        try {
          const ts = JSON.parse(line).ts;
          if (typeof ts === 'string' && (!latest || ts > latest)) latest = ts;
        } catch (_) {} // the first line may start inside a line
      }
      if (latest || length === size) return latest;
    }
    return null;
  } catch (_) {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
  }
}

// Gives each delivered-late line (processAttachment) a time just after the latest line before
// it, starting from latest (the file's latest time when appending, else null). In place.
function placeLateLines(entries, latest) {
  for (const entry of entries) {
    if (deliveredLate.has(entry) && latest && !(entry.ts > latest)) {
      const after = Date.parse(latest);
      if (Number.isFinite(after)) {
        entry.typedAt = entry.ts;
        entry.ts = new Date(after + 1).toISOString();
      }
    }
    if (typeof entry.ts === 'string' && (!latest || entry.ts > latest)) latest = entry.ts;
  }
  return entries;
}

// Process a single line, return refined object or null
function processLine(line) {
  try {
    const obj = JSON.parse(line);
    return refineLine(obj);
  } catch (e) {
    return null;
  }
}

// Refine based on type
function refineLine(obj) {
  if (agyTranscript().isAgyEntry(obj)) {
    return agyTranscript().refineAgyLine(obj, { processToolUse });
  }
  const type = obj.type;

  if (JUNK_TYPES.includes(type)) {
    return null;
  }

  switch (type) {
    // A message the person typed while a turn ran (core/user-words humanText); other
    // attachments are host context, not conversation.
    case 'attachment': return processAttachment(obj);
    case 'user': {
      // Check if this is a tool_result wrapped in user message
      const content = obj.message?.content;
      if (content?.length >= 1 && content[0].type === 'tool_result') {
        return processToolResult(obj, content[0]);
      }
      return processUser(obj);
    }
    case 'assistant': {
      // Check if this is a tool_use wrapped in assistant message
      const content = obj.message?.content;
      if (content?.length === 1 && content[0].type === 'tool_use') {
        return processToolUse(obj, content[0]);
      }
      return processAssistant(obj);
    }
    case 'tool_use': return processToolUse(obj, obj);
    case 'tool_result': return processToolResult(obj, obj);
    default: return null;
  }
}

// Extract tool use with summary
// wrapper = the raw line object (has timestamp), toolContent = the tool_use content
function processToolUse(wrapper, toolContent) {
  const tool = {
    ts: wrapper.timestamp || new Date().toISOString(),
    role: 'tool',
    name: toolContent.name || 'unknown'
  };

  const input = toolContent.input || {};

  // Shell calls and file writes are summarized by their shape (core/tool-shape),
  // whatever the tool is named.
  const call = transcriptCall(toolContent);
  const command = shellCommand(call);
  if (command) {
    tool.cmd = keepHead(command, L1_COMMAND_CHARS);
    return tool;
  }
  const writes = fileWrites(call);
  if (writes.length) {
    const write = writes[0];
    tool.target = write.path;
    if (write.kind === 'edit') {
      // Create diff summary
      if (write.oldString && write.newString) {
        tool.diff = `-${diffSide(write.oldString)}\n+${diffSide(write.newString)}`;
      }
    } else if (typeof write.content === 'string') {
      tool.size = write.content.length;
    }
    if (writes.length > 1) tool.targets = writes.map(each => each.path);
    return tool;
  }

    // Extract relevant info based on tool type
    switch (tool.name) {
      case 'Read':
        tool.target = input.file_path || input.path;
        if (input.offset) tool.lines = `${input.offset}-${input.offset + (input.limit || 100)}`;
        break;

      case 'Grep':
        tool.pattern = input.pattern;
        tool.path = input.path;
        break;

      case 'Glob':
        tool.pattern = input.pattern;
        break;

      default:
        // A skill call names its skill in input.skill: kept so the memory says which one ran.
        if (typeof input.skill === 'string' && input.skill) tool.skill = input.skill;
        // A call that says what it does (a script's or an agent's description) keeps that text:
        // its key names alone told the summarizer nothing.
        if (typeof input.description === 'string' && input.description.trim()) {
          tool.desc = keepHead(input.description.trim(), L1_COMMAND_CHARS);
        } else if (Object.keys(input).length === 0 && !tool.skill) {
          // No input at all (a wait for events): nothing to tell, no line.
          return null;
        } else {
          // Generic: just store input keys
          tool.params = Object.keys(input).join(',');
        }
    }

  return tool;
}

// Extract tool result (success/fail + brief output)
// wrapper = the raw line object (has timestamp), resultContent = the tool_result content
function processToolResult(wrapper, resultContent) {
  const result = {
    ts: wrapper.timestamp || new Date().toISOString(),
    role: 'tool_result',
    tool_use_id: resultContent.tool_use_id
  };

  // Check if error
  if (resultContent.is_error) {
    result.result = 'error';
    const content = extractToolResultContent(resultContent.content);
    result.output = keepHead(content, L1_TOOL_OUTPUT_CHARS);
  } else {
    result.result = 'ok';
    // Brief output for context
    const content = extractToolResultContent(resultContent.content);
    if (content && content.length > 0) {
      result.output = keepHead(content, L1_TOOL_OUTPUT_CHARS);
    }
  }

  return result;
}

// Extract text content from tool_result content (can be string, array, or object)
function extractToolResultContent(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    // Content is array of {type: 'text', text: '...'} objects
    return content
      .filter(c => c.type === 'text')
      .map(c => c.text)
      .join('\n');
  }
  if (content && typeof content === 'object') {
    return JSON.stringify(content);
  }
  return '';
}

// Extract assistant message (text only, no thinking)
function processAssistant(obj) {
  if (obj.type === 'assistant' && obj.message?.content) {
    const textContent = obj.message.content
      .filter(c => c.type === 'text')
      .map(c => c.text)
      .join('\n');

    if (textContent) {
      return {
        ts: obj.timestamp || new Date().toISOString(),
        role: 'assistant',
        text: textContent
      };
    }
  }
  return null;
}

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// A user entry that another sender started: it carries origin and its kind is not a person's
// (the same test as core/user-words fromProgram). An entry without origin (older transcripts,
// claude -p) stays a user line.
const startedByOther = entry => entry.origin !== undefined
  && !(isObject(entry.origin) && entry.origin.kind === HUMAN());

// The text's lines with markup tags removed. Lines of a single word (an id, a file path, a
// status) are left out when any line has words: in a recorded task notification such lines
// took the first 195 characters, before its summary.
function noticeText(text) {
  const lines = text.replace(HOST_ELEMENT, '\n').split(/\r?\n/).map(line => line.replace(MARKUP_TAG, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const worded = lines.filter(line => line.includes(' '));
  return keepHead((worded.length ? worded : lines).join(' '), L1_NOTICE_CHARS);
}

// A message the person typed while a turn ran (a queued_command attachment), as a user line.
function processAttachment(obj) {
  const texts = userWords().humanText(obj);
  if (texts.length === 0) return null;
  const line = {
    ts: obj.timestamp || new Date().toISOString(),
    role: 'user',
    text: texts.join('\n')
  };
  deliveredLate.add(line);
  return line;
}

// Extract user message
function processUser(obj) {
  if (obj.type === 'user' && obj.message?.content) {
    // Not conversation: a compact summary, meta text (a skill's body, a command caveat, a
    // scheduled prompt) and transcript-only text (core/user-words hidden).
    if (userWords().hidden(obj)) return null;
    const content = obj.message.content;
    let textContent;

    if (typeof content === 'string') {
      // User-typed messages: content is a plain string
      textContent = content;
    } else if (Array.isArray(content)) {
      // System-injected messages: content is array of {type, text} objects
      textContent = content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join('\n');
    }

    if (textContent) {
      const ts = obj.timestamp || new Date().toISOString();
      if (startedByOther(obj)) {
        const kind = isObject(obj.origin) && typeof obj.origin.kind === 'string' && obj.origin.kind ? obj.origin.kind : 'other';
        return { ts, role: 'notice', kind, text: noticeText(textContent) };
      }
      return { ts, role: 'user', text: textContent };
    }
  }
  return null;
}

// Synchronous version for use in PostToolUse hook (check())
// Same logic as refineRaw but uses readFileSync instead of readline stream
// Optional startOffset: byte offset to read from (avoids O(n^2) re-reads)
// Returns { lineCount, newOffset } when startOffset is a number, plain lineCount otherwise (backward compat)
function refineRawSync(inputPath, outputPath, startOffset) {
  const useOffset = typeof startOffset === 'number';

  // Edge case: empty file
  let fileSize;
  try {
    fileSize = fs.statSync(inputPath).size;
  } catch (e) {
    return useOffset ? { lineCount: 0, newOffset: 0 } : 0;
  }
  if (fileSize === 0) {
    if (!useOffset) fs.writeFileSync(outputPath, '');
    return useOffset ? { lineCount: 0, newOffset: 0 } : 0;
  }

  let content;
  let effectiveOffset = 0;
  let consumedTo = fileSize;

  if (useOffset) {
    // Edge case: file smaller than offset (truncated/rotated) → reset to 0
    effectiveOffset = startOffset > fileSize ? 0 : startOffset;

    // Edge case: offset at or past end → nothing to process
    if (effectiveOffset >= fileSize) {
      return { lineCount: 0, newOffset: fileSize };
    }

    const remaining = fileSize - effectiveOffset;
    const buf = Buffer.alloc(remaining);
    const fd = fs.openSync(inputPath, 'r');
    try {
      fs.readSync(fd, buf, 0, remaining, effectiveOffset);
    } finally {
      fs.closeSync(fd);
    }
    // Work on bytes so offsets stay exact at multi-byte characters.
    let begin = 0;
    // Edge case: offset lands in middle of a JSON line → skip to next newline.
    // The offset is at a line boundary when the byte before it is '\n' (the usual
    // case, since newOffset ends after a complete line); then the first line is
    // whole and must be kept.
    if (effectiveOffset > 0) {
      const previous = Buffer.alloc(1);
      const fdPrevious = fs.openSync(inputPath, 'r');
      try { fs.readSync(fdPrevious, previous, 0, 1, effectiveOffset - 1); } finally { fs.closeSync(fdPrevious); }
      if (previous[0] !== 0x0a) {
        const firstNewline = buf.indexOf(0x0a);
        if (firstNewline === -1) {
          // Edge case: no newlines in chunk (single giant partial line) → skip entirely
          return { lineCount: 0, newOffset: fileSize };
        }
        begin = firstNewline + 1;
      }
    }
    // A trailing line without '\n' may still be written by the host. Hold it back
    // (and stop the offset before it) unless it is already a complete JSON record.
    let finish = buf.length;
    if (buf.length > begin && buf[buf.length - 1] !== 0x0a) {
      const tailStart = Math.max(begin, buf.lastIndexOf(0x0a) + 1);
      let complete = false;
      try { JSON.parse(buf.slice(tailStart).toString('utf8')); complete = true; } catch {}
      if (!complete) finish = tailStart;
    }
    consumedTo = effectiveOffset + finish;
    content = buf.slice(begin, finish).toString('utf8');
  } else {
    content = fs.readFileSync(inputPath, 'utf8');
  }

  const lines = content.split(/\r?\n/);

  const refinedLines = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const refined = processLine(line);
    if (Array.isArray(refined)) refinedLines.push(...refined);
    else if (refined) refinedLines.push(refined);
  }
  // Appending: a delivered-late line goes after the file's latest time too (read only when
  // this part has such a line).
  const appendingLate = useOffset && refinedLines.some(entry => deliveredLate.has(entry));
  const output = placeLateLines(refinedLines, appendingLate ? latestTs(outputPath) : null).map(entry => JSON.stringify(entry));

  if (useOffset) {
    // Append to existing output file (incremental mode)
    if (output.length > 0) {
      if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
        fs.appendFileSync(outputPath, '\n' + output.join('\n'));
      } else {
        fs.writeFileSync(outputPath, output.join('\n'));
      }
    }
    return { lineCount: output.length, newOffset: consumedTo };
  }

  fs.writeFileSync(outputPath, output.join('\n'));
  return output.length;
}

module.exports = { refineRaw, refineRawSync, processLine, refineLine, placeLateLines };

// CLI usage
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.log('Usage: node refine-raw.js <input.raw.jsonl> <output.l1.jsonl>');
    process.exit(1);
  }
  refineRaw(args[0], args[1]).then(count => {
    console.log(`Refined ${count} lines`);
  });
}