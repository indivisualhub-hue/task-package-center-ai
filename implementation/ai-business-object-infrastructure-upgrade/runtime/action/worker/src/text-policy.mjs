export const ORDINARY_TEXT_CONTRACT = Object.freeze({
  maximum: 8_000,
  unit: 'JavaScript UTF-16 code units after trim',
  normalization: 'trim before validation and persistence',
});

export function ordinaryTextContractFor(config, field) {
  if (!field?.writable || !['string', 'text'].includes(field.type)) return null;
  if (config.relations?.[field.name] || config.enums?.[field.name]?.length) return null;
  if (config.integer_fields?.includes(field.name) || config.date_fields?.includes(field.name) || field.type === 'boolean') return null;
  return ORDINARY_TEXT_CONTRACT;
}

export function normalizeOrdinaryText(value, policy = ORDINARY_TEXT_CONTRACT) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (!normalized || normalized.length > policy.maximum) return null;
  return normalized;
}
