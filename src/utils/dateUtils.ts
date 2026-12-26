/**
 * Date utilities strictly anchored to India Standard Time (Asia/Kolkata, UTC+5:30).
 * Prevents UTC midnight rollover bugs in attendance, MDM, and overdue work calculations.
 */

export function getTodayIST(referenceDate: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(referenceDate);
  } catch {
    // Fallback manual IST offset (+5:30)
    const istMs = referenceDate.getTime() + 5.5 * 60 * 60 * 1000;
    return new Date(istMs).toISOString().split('T')[0];
  }
}

export function addDaysIST(baseDateStr: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(baseDateStr)) {
    return getTodayIST();
  }
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().split('T')[0];
}

export function isValidIsoDate(dateStr?: string | null): boolean {
  if (!dateStr || typeof dateStr !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim());
}
