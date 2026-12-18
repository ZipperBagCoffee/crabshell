'use strict';

// Renders rows of cells as a text table. The first row is the header.
function formatTable(rows, options = {}) {
  const widths = [];
  for (const row of rows) row.forEach((cell, index) => { widths[index] = Math.max(widths[index] || 0, String(cell).length); });
  const line = row => row.map((cell, index) => String(cell).padEnd(widths[index])).join(' | ').trimEnd();
  const [header, ...body] = rows;
  return [line(header), widths.map(width => '-'.repeat(width)).join('-+-'), ...body.map(line)].join('\n');
}

module.exports = { formatTable };
