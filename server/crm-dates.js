const timeZone = 'Pacific/Guadalcanal';
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });

// CRM reporting follows Honiara's business calendar, independent of the
// server's local timezone in development or cloud deployments.
function businessDate(value = new Date()) {
  return localDate.format(value);
}

function validDate(value) {
  // Round-trip through UTC to reject dates JavaScript would otherwise normalize.
  if (typeof value !== 'string' || !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function monthBounds(value) {
  // Return a half-open [start, next month) range for SQL date filtering.
  if (typeof value !== 'string' || !/^(19|20|21)\d{2}-\d{2}$/.test(value)) return null;
  const start = value + '-01';
  if (!validDate(start)) return null;
  const next = new Date(start + 'T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  return [start, next.toISOString().slice(0, 10)];
}

module.exports = { timeZone, businessDate, validDate, monthBounds };
