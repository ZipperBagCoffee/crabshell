#!/usr/bin/env node
'use strict';

try {
  process.exitCode = require('../../../scripts/special-cases').main(process.argv.slice(2), process.cwd());
} catch (error) {
  process.stderr.write(`special-cases: ${error.message.split('\n')[0]}\n`);
  process.exitCode = 1;
}
