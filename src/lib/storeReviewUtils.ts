// Shared KPI logic for the Store Reviews feature — used by both the admin API
// route (manual resolve/refresh) and the daily cron, so the numbers always
// match no matter which path last touched a store.

export const RATING_TARGET = 4.8;
export const MONTHLY_REVIEW_GROWTH_TARGET = 20;

export type ReviewHistoryPoint = { date: string; rating: number | null; reviewCount: number | null };

// Finds the history point closest to `daysAgo` days before now, so "growth this
// month" compares against an actual snapshot rather than assuming one exists
// for the exact date.
export function findHistoryPointNearDaysAgo(history: ReviewHistoryPoint[], daysAgo: number): ReviewHistoryPoint | null {
  if (!history || history.length === 0) return null;
  const targetTime = Date.now() - daysAgo * 24 * 60 * 60 * 1000;
  let closest: ReviewHistoryPoint | null = null;
  let closestDiff = Infinity;
  for (const point of history) {
    const diff = Math.abs(new Date(point.date).getTime() - targetTime);
    if (diff < closestDiff) {
      closestDiff = diff;
      closest = point;
    }
  }
  return closest;
}

export function computeMonthlyGrowth(history: ReviewHistoryPoint[], currentCount: number | null): number | null {
  if (typeof currentCount !== 'number') return null;
  const monthAgoPoint = findHistoryPointNearDaysAgo(history, 30);
  if (!monthAgoPoint || typeof monthAgoPoint.reviewCount !== 'number') return null;
  return currentCount - monthAgoPoint.reviewCount;
}
