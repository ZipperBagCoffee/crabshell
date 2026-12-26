'use strict';
// Finding past records by the words they share with a question: rankByWords (search-docs.js), which
// the prompt hook uses to attach memory, and the deep memory search (counter.js search-memory
// --deep), which reads the session logs in sessions/ and in sessions/archive/.
const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const { rankByWords } = require('./search-docs');

const report = h.createReporter('search-docs');
const root = h.makeWorkRoot('search-docs');

// rankByWords: whole words shared with the question decide, whatever the Korean particle.
{
  const texts = [
    { body: '책갈피를 기기에 저장하기로 했다.' },
    { body: '화면의 글꼴을 크게 바꿨다.' },
    { body: 'Export rows as CSV, one file per month.' },
    { body: '책갈피 색을 정했다. 저장 단추는 그대로 둔다.' },
  ];
  const found = query => rankByWords(query, texts).map(text => texts.indexOf(text));
  const same = (name, query, expected) => report.check('rankByWords: ' + name, JSON.stringify(found(query)) === JSON.stringify(expected), JSON.stringify(found(query)));
  same('a record with the same word and another particle is found, others are left out', '글꼴은 어떻게 됐어?', [1]);
  same('the same question as an instruction finds the same record', '글꼴을 되돌려', [1]);
  same('an English word is matched whatever its case', 'csv export', [2]);
  same('a short question finds the stem of its verb', '저장했어?', [3]);
  same('no shared word finds nothing', '날씨 알려줘', []);
  same('two syllables shared inside other words are not a match', '갈피 색칠', []);
  same('an empty question finds nothing', '', []);
  const both = found('책갈피 저장');
  report.check('rankByWords: every record holding the words is found', both.slice().sort().join() === '0,3', both.join());

  const ranked = (query, bodies) => rankByWords(query, bodies.map(body => ({ body }))).map(text => text.body);
  report.check('rankByWords: the record sharing more words comes first',
    ranked('login button color', ['the button moved left', 'login button color is blue', 'a login page'])[0] === 'login button color is blue');
  report.check('rankByWords: on an equal score the later record comes first',
    ranked('login', ['login one', 'login two', 'other text']).join('|') === 'login two|login one');
}

// The prompt hook attaches the record that shares a word with the message, and only that one.
{
  const project = h.makeProject(root, 'prompt');
  fs.writeFileSync(h.memoryPath(project, 'logbook.md'), '## 2026-01-01_0900\n책갈피를 기기에 저장하기로 했다.\n\n## 2026-01-02_0900\n화면의 글꼴을 크게 바꿨다.\n');
  const result = h.runHook(root, 'inject-rules.js', [], { session_id: 'search-docs-0001', hook_event_name: 'UserPromptSubmit', prompt: '책갈피는 어디에 저장하기로 했지?', cwd: project }, project);
  const snippets = result.stdout.split('Relevant Memory Snippets')[1] || '';
  report.check('UserPromptSubmit: the logbook entry with the same word comes with the message, the other does not',
    result.status === 0 && snippets.includes('책갈피를 기기에') && !snippets.includes('글꼴을 크게'), result.stdout.slice(-600) + result.stderr);
}

// Deep search: current and archived session logs, five matches a session, the rest counted.
{
  const project = h.makeProject(root, 'deep');
  const sessions = h.memoryPath(project, 'sessions');
  fs.mkdirSync(path.join(sessions, 'archive'), { recursive: true });
  const log = (name, texts) => fs.writeFileSync(path.join(sessions, name), texts.map((text, i) => JSON.stringify({ ts: '2026-01-01T00:00:' + String(i).padStart(2, '0') + 'Z', role: 'user', text })).join('\n') + '\n');
  log('2026-03-01_0900_newsess00001.l1.jsonl', ['zebra question today', 'unrelated line']);
  log('archive/2026-01-01_0900_oldsess00001.l1.jsonl', Array.from({ length: 8 }, (_, i) => 'zebra decision number ' + (i + 1)));
  log('archive/2025-12-01_0900_oldsess00002.l1.jsonl', ['nothing about it here']);
  const search = (...args) => h.runHook(root, 'counter.js', ['search-memory', ...args, '--project-dir=' + project], {}, project).stdout;
  const deep = search('zebra', '--deep');
  report.check('deep search reads sessions/ and sessions/archive/, the newer session first',
    deep.indexOf('2026-03-01_0900_newsess00001.l1.jsonl') > 0 && deep.indexOf('archive/2026-01-01_0900_oldsess00001.l1.jsonl') > deep.indexOf('2026-03-01_0900_newsess00001.l1.jsonl'), deep);
  const shown = (deep.match(/>>> .*zebra decision number \d/g) || []).map(line => line.slice(-1)).join('');
  report.check('deep search shows five matches of a session and counts the rest', shown === '12345' && deep.includes('... and 3 more in this session'), deep);
  report.check('a session with five matches or fewer has no such line', (deep.match(/more in this session/g) || []).length === 1, deep);
  report.check('a session without the word is not shown', !deep.includes('oldsess00002'), deep);
  report.check('without --deep the session logs are not read', /No results/.test(search('zebra')), search('zebra'));
  fs.rmSync(path.join(sessions, 'archive'), { recursive: true });
  report.check('a project without an archive is searched the same', search('zebra', '--deep').includes('newsess00001') && !/rror/.test(search('zebra', '--deep')));
}

report.finish();
