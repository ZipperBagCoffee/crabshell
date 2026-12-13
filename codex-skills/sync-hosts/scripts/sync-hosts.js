#!/usr/bin/env node
'use strict';

try {
  require('../../../scripts/sync-hosts').main();
} catch (err) {
  console.error(`[crabshell] sync-hosts: ${err.message}`);
  process.exitCode = 1;
}
