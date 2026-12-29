import type { AudiencePoint } from "@chatbotx.io/analytics"

export type AudienceChartPoint = {
  day: string
  value: number
}

const pointMetricValues = (point: AudiencePoint): (number | null)[] => [
  point.followersCount,
  point.followerGainCount,
  point.reachCount,
  point.profileViewCount,
  point.engagementCount,
  point.impressionCount,
  point.postEngagementCount,
]

/** True when at least one day of the series reported a metric. */
export function hasAudienceSeriesData(
  series: readonly AudiencePoint[],
): boolean {
  return series.some((point) =>
    pointMetricValues(point).some((value) => typeof value === "number"),
  )
}

/** The days that reported the metric — a `null` day is a hole, not a zero. */
export function audienceMetricPoints(
  series: readonly AudiencePoint[],
  metric: Exclude<keyof AudiencePoint, "day">,
): AudienceChartPoint[] {
  const points: AudienceChartPoint[] = []
  for (const point of series) {
    const value = point[metric]
    if (typeof value === "number") {
      points.push({ day: point.day, value })
    }
  }
  return points
}
