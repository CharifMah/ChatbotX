"use client"

import AreaChart from "@chatbotx.io/ui/components/charts/area-chart"
import { useLocale, useTranslations } from "next-intl"
import { useAnalysisStore } from "../../provider/analysis-store-context"
import type { AudienceChartPoint } from "../../utils/audience-series"
import { formatTimeRangeDate } from "../../utils/date-format"

type AudienceFollowersChartProps = {
  points: readonly AudienceChartPoint[]
}

export function AudienceFollowersChart({
  points,
}: AudienceFollowersChartProps) {
  const t = useTranslations()
  const locale = useLocale()
  const from = useAnalysisStore((state) => state.from)
  const to = useAnalysisStore((state) => state.to)

  return (
    <AreaChart
      data={points.map((point) => ({
        label: formatTimeRangeDate(point.day, from, to, locale),
        value: point.value,
      }))}
      title={t("analytics.audience.followersEvolution")}
      valueLabel={t("analytics.audience.followers")}
    />
  )
}
