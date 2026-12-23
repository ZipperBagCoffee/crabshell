'use strict';

const { EMERGENCY_KEYWORDS } = require('./doc-types');
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EMERGENCY_STOP_PATTERN = new RegExp(`^(?:그만|멈춰|중단해|중지해|취소해|${EMERGENCY_KEYWORDS.map(escapeRegExp).join('|')})(?:\\s|[.!]|$)`, 'i');

const KOREAN_EXECUTION_PATTERNS = /해라|진행해|작업\s*진행|수정해|만들어|구현해|실행해|시작해|고쳐|적용해|재발주해|저장해|기록해|남겨줘|append\s*해/;
const ENGLISH_EXECUTION_PATTERNS = /\b(do it|proceed|continue|fix|create|implement(?:ing|ed|s)?|build(?:ing|s)?|execut(?:e|ing|ed|es)|start(?:ing|ed|s)?|apply(?:ing|ied|ies)?|append|save)\b/i;
const KOREAN_QUESTION_PATTERNS = /(?:\?|？)|(?:뭐|왜|어떻게|무슨|어디|언제|누가|설명해|알려줘|뜻이|맞아|맞냐|인가|건가|거야|하냐|하나요|해요)(?:\s|$|[?.!])/;
// "do" is interrogative ("do you...", "do we...") but NOT the imperative "do it"
const ENGLISH_QUESTION_PATTERNS = /(?:\?|^(?:what|why|how|which|where|when|who|is|are|does|do(?!\s+it\b)|can|could|would|should)\b|\b(?:explain|tell me|what does)\b)/i;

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

function unquotedPrompt(userPrompt) {
  // This is a conservative lifecycle hint, not permission to exceed the user's
  // scope. Quoted references and punctuation alone do not issue instructions.
  return userAuthoredText(userPrompt).replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ').replace(/"(?:\\.|[^"\\])*"/g, ' ')
    .replace(/(?<!\w)'(?:\\.|[^'\\])*'/g, ' ').replace(/[“‘][^”’]*[”’]/g, ' ');
}

function isStopRequest(userPrompt) {
  const prompt = unquotedPrompt(userPrompt).trim();
  return /^(?:please\s+)?(?:stop|pause|cancel)(?:\s+(?:now|this|the|work|execution|task)\b|[.!]|$)/i.test(prompt)
    || EMERGENCY_STOP_PATTERN.test(prompt)
    || /(?:작업|실행|진행)\s*(?:을\s*)?(?:멈춰|중단해|중지해|하지\s*마)/.test(prompt);
}

// A question mark ends a sentence unless a URL or code goes on after it ("?id=3", "a?.b").
const SENTENCE_END = /([?？]+(?![\w=&%#/:-]|\.\w)|[!\n]+|\.\s+)/;
// A sentence that ends with a question mark asks, whatever verb is in it ("Before we start, what does
// this do?"), unless it has the form of a request: an order at its start or a favor asked of the reader.
const WORK_VERB = '(?:do it|proceed|continue|fix|create|implement|build|execute|run|start|apply|append|save)\\b';
const SOFTENER = '(?:(?:please|kindly|also|just|now|then|go ahead and|help me(?: to)?|try to)\\s+)*';
const ENGLISH_ORDER = new RegExp(`^(?:(?:ok(?:ay)?|yes|yeah|sure|great|and|so|now|then|also|please|let'?s|go ahead and)[\\s,]+)*${WORK_VERB}`, 'i');
const ENGLISH_FAVOR = new RegExp(`\\b(?:please|you (?:could|to))\\s+${SOFTENER}${WORK_VERB}`, 'i');
// "How would you fix this?" asks about the work, so no question word may stand before it.
const CAN_YOU = new RegExp(`(?<!\\b(?:what|why|how|which|where|when|who)\\b[^,;]*)\\b(?:can|could|would|will) you\\s+${SOFTENER}(?:fix|create|implement|build|execute|run|append|save)\\b`, 'i');
const KOREAN_REQUEST = /(?:줘요?|주세요|주십시오|줄래요?|주실래요?|주시겠\S*|주겠\S*|(?:줄|주실)\s*수\s*(?:있|없)\S*|(?:주면|주시면)\s*안\s*\S+|줄\s*거(?:지|죠|야)|해봐|해라|하셔)\s*$/;
// "고쳐, 알겠어?" is an order: the question mark belongs to the tag.
const KOREAN_TAG = /(?:알겠|알았)\S*$/;

function classifyUserIntent(userPrompt) {
  if (!userPrompt) return 'default';
  // A background task's completion notice arrives as a prompt but is host output,
  // not the user's request — its "implemented…" wording must not authorize work.
  if (/^\s*<task-notification>/i.test(userPrompt)) return 'default';
  const prompt = unquotedPrompt(userPrompt);
  if (isStopRequest(userPrompt)) return 'default';
  const parts = prompt.split(SENTENCE_END); // sentence, its end mark, sentence, …
  let question = false;
  for (let i = 0; i < parts.length; i += 2) {
    const clause = parts[i].trim();
    if (!clause) continue;
    if (/\b(?:do not|don't|never)\s+(?:edit|change|fix|implement|execute|run)\b/i.test(clause)
        || /(?:수정|변경|실행)\s*하지\s*마/.test(clause)) { question = true; continue; }
    if (CAN_YOU.test(clause)) return 'execution';
    const directKoreanRequest = KOREAN_REQUEST.test(clause);
    if (/^(?:what|why|how|which|where|when|who|is|are|does|do(?!\s+it\b)|can|could|would|should|explain|tell me)\b/i.test(clause)
        || (!directKoreanRequest && /(?:^|\s)(?:왜|뭐|어떻게|무슨|어디|언제|누가)/.test(clause))) { question = true; continue; }
    const inspection = /설명|알려\s*[줘줄주]|읽어봐|확인해봐|검토|조사/.test(clause);
    const mutation = /수정|구현|고쳐|만들|재발주|저장|기록|남겨|추가|append|진행/.test(clause);
    if (inspection && !mutation) { question = true; continue; }
    if (/[?？]/.test(parts[i + 1] || '') && !directKoreanRequest && !KOREAN_TAG.test(clause)
        && !ENGLISH_ORDER.test(clause) && !ENGLISH_FAVOR.test(clause)) { question = true; continue; }
    if (KOREAN_EXECUTION_PATTERNS.test(clause) || ENGLISH_EXECUTION_PATTERNS.test(clause)
        || /^(?:please\s+)?run\b/i.test(clause)) return 'execution';
    if (KOREAN_QUESTION_PATTERNS.test(clause) || ENGLISH_QUESTION_PATTERNS.test(clause)) question = true;
  }
  return question || /[?？]/.test(prompt) ? 'question' : 'default';
}

module.exports = {
  ENGLISH_EXECUTION_PATTERNS,
  ENGLISH_QUESTION_PATTERNS,
  KOREAN_EXECUTION_PATTERNS,
  KOREAN_QUESTION_PATTERNS,
  HOST_WRAPPERS,
  classifyUserIntent,
  isStopRequest,
  userAuthoredText,
};
