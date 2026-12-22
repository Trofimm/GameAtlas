/** Компактный формат часов для подписи внутри маркера: 500млн, 4.0млрд. */
export function formatHoursCompact(hours) {
  if (hours >= 1_000_000_000) return `${(hours / 1_000_000_000).toFixed(hours >= 10_000_000_000 ? 0 : 1)}млрд`;
  if (hours >= 1_000_000) return `${Math.round(hours / 1_000_000)}млн`;
  if (hours >= 1000) return `${Math.round(hours / 1000)}к`;
  return String(hours);
}

/** Формат часов для карточек: 1.5 млрд, 1.5 млн, 500 тыс. */
export function formatHours(hours) {
  if (hours >= 1_000_000_000) return `${(hours / 1_000_000_000).toFixed(1)} млрд`;
  if (hours >= 1_000_000) return `${(hours / 1_000_000).toFixed(1)} млн`;
  if (hours >= 1000) return `${(hours / 1000).toFixed(0)} тыс.`;
  return String(hours);
}
