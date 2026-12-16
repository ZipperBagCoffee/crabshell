'use strict';

const fs = require('fs');
const path = require('path');
const h = require('./testlib/hook-harness');
const report = h.createReporter('lint-obsidian');
const root = h.makeWorkRoot('lint-obsidian');
const project = h.makeProject(root, 'project');
const dir = path.join(project, '.crabshell', 'discussion');
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'D001-topic.md'), '# D001\n');
const index = path.join(dir, 'INDEX.md');
fs.writeFileSync(index, '| [[D001-topic|D001]] | [[D001-topic\\|D001]] |\n');
function lint() {
  const run = h.runHook(root, 'lint-obsidian.js', ['--check=wikilinks', '--project-dir=' + project], {}, project);
  if (run.status !== 0 || run.stderr) throw new Error(run.stderr || run.stdout);
  return fs.readFileSync(path.join(dir, '..', 'lint-report.md'), 'utf8');
}
const valid = lint();
report.check('escaped and plain links in INDEX resolve to the same document', !valid.includes('Broken wikilink'), valid);
fs.appendFileSync(index, '| [[D002-missing\\|D002]] |\n');
const broken = lint();
report.check('a missing escaped link is still reported with its actual target',
  broken.includes('Broken wikilink: [[D002-missing]]') && !broken.includes('[[D001-topic'), broken);
report.finish();
