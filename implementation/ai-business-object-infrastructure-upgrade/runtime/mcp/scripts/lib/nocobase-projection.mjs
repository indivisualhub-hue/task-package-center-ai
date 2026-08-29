const MAX_TEXT_LENGTH = 4_000;
const safeScalar = (value) => typeof value === 'string' ? value.slice(0, MAX_TEXT_LENGTH)
  : value === null || ['number', 'boolean'].includes(typeof value) ? value : null;

// Maintenance-only helper for legacy provisioning/audit scripts. The deployed
// MCP runtime never imports this file and never receives raw database rows.
export function projectRow(item, row) {
  const projected = {};
  for (const field of item.output_fields) if (Object.hasOwn(row, field)) projected[field] = safeScalar(row[field]);
  for (const [relationName, relation] of Object.entries(item.relations)) {
    if (Object.hasOwn(projected, relation.foreign_key)) continue;
    const value = row[relationName];
    projected[relation.foreign_key] = value && typeof value === 'object' ? safeScalar(value.id) : safeScalar(value);
  }
  return projected;
}
