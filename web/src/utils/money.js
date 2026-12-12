export const formatETB = (amount) => `ETB ${Number(amount || 0).toFixed(2)}`;

export const FINAL_STATUSES = ['DELIVERED', 'DECLINED', 'CANCELLED'];

// Addis Ababa is UTC+3 all year. Computed directly, so it doesn't depend on the browser's timezone.
export const formatTime = (iso) => {
  if (!iso) return '';
  const local = new Date(new Date(iso).getTime() + 3 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
};
