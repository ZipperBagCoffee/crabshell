'use strict';

// Reads command-line arguments of the form "--key value" into an object.
function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg.startsWith('--') && index + 1 < argv.length) out[arg.slice(2)] = argv[++index];
  }
  return out;
}

module.exports = { parseArgs };
