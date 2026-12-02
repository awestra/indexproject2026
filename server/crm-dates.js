const timeZone = 'Pacific/Guadalcanal';
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });

function businessDate(value = new Date()) {
  return localDate.format(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{3}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function monthBounds(value) {
  if (typeof value !== 'string' || !/^(19|20|21)\d{2}-\d{2}$/.test(value)) return null;
  const start = value + '-01';
  if (!validDate(start)) return null;
  const next = new Date(start + 'T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth() + 1);
  return [start, next.toISOString().slice(0, 10)];
}

module.exports = { timeZone, businessDate, validDate, monthBounds };
