'use strict';
// Shared by the overlap guards (D175: overlap-guard, resource-guard, pending-inputs): the
// override as the tool that runs the command spells it. They read the manifest through
// core/manifest-cache (D194_T004). Nothing here loads the runner's modules, so a guard
// module still loads without them.

// How to run a command anyway: <variable>=<value> before it, in Bash or PowerShell syntax.
function overrideSyntax(payload, command, variable, value = '1') {
  return payload && payload.tool_name === 'PowerShell'
    ? `\`$env:${variable}='${value}'; ${command}\``
    : `\`${variable}=${value} ${command}\``;
}

module.exports = { overrideSyntax };
