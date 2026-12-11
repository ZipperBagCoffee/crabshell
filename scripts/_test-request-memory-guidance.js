'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert'),{spawnSync}=require('child_process');
const {prepareDelta}=require('./core/delta-transaction');
const {buildCompactionContext,MAX_CONTEXT_CHARS}=require('./core/compaction-context');
const {getPostCompactWarning}=require('./core/first-turn-context');
const base=fs.mkdtempSync(path.join(os.tmpdir(),'request-memory-guidance-'));let passed=0,failed=0;
function test(name,fn){try{fn();passed++;console.log('PASS '+name);}catch(e){failed++;console.error('FAIL '+name+' '+e.stack);}}
function project(){const root=fs.mkdtempSync(path.join(base,'case-')),memory=path.join(root,'.crabshell','memory');fs.mkdirSync(memory,{recursive:true});fs.writeFileSync(path.join(memory,'memory-index.json'),JSON.stringify({deltaReady:true,rotatedFiles:[{file:'memory_test.md',summaryGenerated:false}]}));fs.writeFileSync(path.join(memory,'delta_temp.txt'),'input '.repeat(5000));
  // D220_T003: Claude's notice comes when the background memory worker failed at the pending work.
  for(const kind of ['delta','rotate'])require('./memory-worker').recordFailure(memory,kind,'test: worker failed');
  return {root,memory};}
function inject(f,host,prompt){const script=host==='codex'?'adapters/codex/user-prompt-submit.js':'inject-rules.js';const r=spawnSync(process.execPath,[path.join(__dirname,script)],{cwd:f.root,env:{...process.env,CLAUDE_PROJECT_DIR:f.root,CRABSHELL_BACKGROUND:'',HOOK_DATA:''},input:JSON.stringify({cwd:f.root,session_id:'guidance-test',hook_event_name:'UserPromptSubmit',prompt}),encoding:'utf8'});assert.equal(r.status,0,r.stderr);const out=JSON.parse(r.stdout);return {context:out.hookSpecificOutput.additionalContext,stderr:r.stderr};}
for(const host of ['claude','codex'])test(host+' actual prompt hook keeps core anchor without repeating rule checklists or prohibiting authorized tools',()=>{const f=project(),r=inject(f,host,'Can you fix this bug?');assert(r.context.includes('Project Root Anchor'));assert(!r.context.includes('Crabshell Turn Contract'));assert(!r.context.includes('DEFAULT_NO_EXECUTION'));assert(!r.context.includes('EXECUTION_JUDGMENT'));assert(!r.context.includes('CANNOT skip'));assert(!r.context.includes('follow Phase B'));});
test('Codex pending notice never emits unavailable skill trigger on either stream',()=>{const f=project(),r=inject(f,'codex','진행해봐');assert(r.context.includes('summaries are pending'));assert(!/CRABSHELL_DELTA|CRABSHELL_ROTATE|skill="memory-delta"|skill="memory-rotate"/.test(r.context+r.stderr));});
test('Claude prepared snapshot remains retryable after queue moved away',()=>{const f=project();prepareDelta(f.root);assert(!fs.existsSync(path.join(f.memory,'delta_temp.txt')));const r=inject(f,'claude','진행해봐');assert(r.context.includes('[CRABSHELL_DELTA]'));assert(r.context.includes('skill="memory-delta"'));});
test('compaction keeps post-compaction anchor within budget under a large memory context',()=>{const f=project();fs.writeFileSync(path.join(f.memory,'logbook.md'),'x'.repeat(40000));const output=buildCompactionContext(f.root);assert(output.length<=MAX_CONTEXT_CHARS);assert(output.includes(getPostCompactWarning(f.root).trim()));assert(output.includes('POST-COMPACTION WARNING'));assert(!output.includes('Wait for explicit'));});
// A passing run deletes its own folder; a failing run keeps it and names it for diagnosis.
if(failed)console.log(`${passed} passed, ${failed} failed; retained evidence: ${base}`);
else{fs.rmSync(base,{recursive:true,force:true});console.log(`${passed} passed, ${failed} failed`);}
process.exitCode=failed?1:0;
