'use strict';

// Text the host wraps as not written by the user (D147_T001). Every shape is the host's:
// another session's message arrives in <cross-session-message …> (captured on Claude Code
// 2.1.319, scripts/fixtures/hook-payloads/native/claude-UserPromptSubmit-queued.json), a
// background task's report in <task-notification>, and pasted text between a
// <pasted_content id="X"> line and a </pasted_content id="X"> line
// (https://code.claude.com/docs/en/hooks, "UserPromptSubmit input").
const HOST_WRAPPERS = {
  notFromUser: [
    /<cross-session-message\b[^>]*>[\s\S]*?<\/cross-session-message>/g,
    /<task-notification>[\s\S]*?<\/task-notification>/g,
  ],
  // Paired by id, so a closing line quoted inside the pasted text does not end it early.
  pastedByUser: /<pasted_content id="([^"]*)">[\s\S]*?<\/pasted_content id="\1">/g,
};

// What the user wrote: another session's message and task reports never count; pasted
// text counts only when it is all the user sent (the pasted text is then the request).
function userAuthoredText(prompt) {
  let text = String(prompt || '');
  for (const pattern of HOST_WRAPPERS.notFromUser) text = text.replace(pattern, ' ');
  const withoutPasted = text.replace(HOST_WRAPPERS.pastedByUser, ' ');
  return withoutPasted.trim() ? withoutPasted : text;
}

// Orca's own notice, typed into a terminal session on a line of its own. The two shapes are the ones
// Orca v1.4.326 builds (app.asar): mail that waits, and mail that waits behind a delivery not yet
// acknowledged. The command's name is a variable there, so any name is taken.
const CHECK = '`\\S+ orchestration check(?: --(?:run|dispatch|terminal|ack) \\S+)*`';
const MAIL = 'orchestration messages?(?: \\([^)]*\\))?';
const ORCA_NOTICE = new RegExp(`^You have \\d+ (?:${MAIL}\\. Run ${CHECK}|new ${MAIL} after delivery \\S+, which you have not acknowledged\\. If you no longer have it, run ${CHECK} to see it again; once it is handled, run ${CHECK}, then ${CHECK} for the new mail)\\.?\\s*$`);
const CODE_FENCE = /^ {0,3}(`{3,}|~{3,})/;

// The text without those lines (D250). A line inside pasted text or a code fence, or quoted
// ("> You have …"), is something the user shows, so it stays. Apart from userAuthoredText: what
// counts as a turn of the user's does not change.
function withoutOrcaNotices(text) {
  const pasted = [...text.matchAll(HOST_WRAPPERS.pastedByUser)].map(match => [match.index, match.index + match[0].length]);
  let fence = null;
  let next = 0;
  return text.split('\n').filter(line => {
    const start = next;
    next += line.length + 1;
    if (pasted.some(([from, to]) => start < to && start + line.length > from)) return true;
    const mark = CODE_FENCE.exec(line);
    if (mark) {
      if (!fence) fence = mark[1];
      else if (mark[1].startsWith(fence)) fence = null;
      return true;
    }
    return Boolean(fence) || !ORCA_NOTICE.test(line);
  }).join('\n');
}

module.exports = { HOST_WRAPPERS, userAuthoredText, withoutOrcaNotices };
