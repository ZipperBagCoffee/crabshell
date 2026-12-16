'use strict';

// Time limits shared by modules, defined once. Per-session state retention
// (SESSION_STATE_MAX_AGE_MS) stays with the session-state names in constants.js.

module.exports = {
  // Stale lock recovery threshold for background cross-host plugin sync (D227).
  HOST_SYNC_STALE_MS: 5 * 60 * 1000,
};
