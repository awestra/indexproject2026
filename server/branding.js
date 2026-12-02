// Rebrand legacy content at the presentation boundary while keeping stored
// records and internal database identifiers stable.
function rebrand(value) {
  if (typeof value === 'string') return value.replace(/\bSRCA\b/g, 'SR&C');
  if (Array.isArray(value)) return value.map(rebrand);
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rebrand(entry)]));
  }
  return value;
}

module.exports = rebrand;
