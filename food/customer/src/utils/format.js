export const formatETB = (amount) => `ETB ${Number(amount || 0).toFixed(2)}`;

// Addis Ababa is UTC+3 all year. Computed directly, so it doesn't depend on the phone's
// timezone support or its clock setting.
export const formatTime = (iso) => {
  if (!iso) return '';
  const local = new Date(new Date(iso).getTime() + 3 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
};

// Case-insensitive match against any of the given fields.
export const matchesQuery = (query, fields) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => String(f || '').toLowerCase().includes(q));
};
