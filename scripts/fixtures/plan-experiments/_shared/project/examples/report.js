'use strict';

// Example: a stock report printed with the table engine.
const { formatTable } = require('../engine/table');

const rows = [
  ['item', 'qty', 'note'],
  ['bolt', 120, 'zinc plated'],
  ['washer', 8, undefined],
  ['anchor', 1500, 'for concrete walls and ceilings, long shank'],
];

console.log(formatTable(rows));
