'use strict';
const path = require('path');
const {getStorageRoot}=require('../utils');
const {keepHead}=require('./cut');
const {RECOVERY_CONTEXT_CHARS}=require('./memory-budgets');

// Only the given session's record is shown: another session's request is not this
// session's work, and a new session (no record yet) gets no recovery text.
function buildRecoveryContext(projectDir, sessionId) {
  if(!sessionId)return '';
  const file=path.join(getStorageRoot(projectDir),'memory','completion-control.json');
  const {loadState}=require('./completion-control');
  const state=loadState(projectDir,sessionId),record=state?.recovery;
  if(!record||state.authorizedSessionId!==sessionId)return '';
  const output=[
    '## Crabshell Last Work Record',
    'Historical observations, not current permission or proof that current files pass. Follow the latest user request and reopen the named task documents.',
    `Source: ${file}`,
    `Observed: ${state.updatedAt || 'unknown'}; status: ${record.status}`,
    `Remaining: ${record.remaining}`,
  ];
  // D222_T004: the task this session selected (core/session-state), so the record says
  // which task's progress the remaining work belongs to.
  const selection=require('./session-state').readSelection(projectDir,sessionId);
  if(selection)output.push(`Selected task: ${selection.id} (since ${selection.selectedAt || 'unknown'})`);
  return keepHead(output.join('\n'),RECOVERY_CONTEXT_CHARS,{lineBoundary:true})+'\n';
}
module.exports={buildRecoveryContext};
