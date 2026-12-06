'use strict';

// Time limits shared by modules, defined once. Per-session state retention
// (SESSION_STATE_MAX_AGE_MS) stays with the session-state names in constants.js.

module.exports = {
  // Regressing state not updated for this long is reported as possibly stale.
  REGRESSING_STALE_MS: 24 * 60 * 60 * 1000,
};
