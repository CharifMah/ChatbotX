"use client"

import BarChart from "@chatbotx.io/ui/components/charts/bar-chart"
import { useLocale, useTranslations } from "next-intl"
import { useAnalysisStore } from "../../provider/analysis-store-context"
import type { AudienceChartPoint } from "../../utils/audience-series"
import { formatTimeRangeDate } from "../../utils/date-format"

type AudienceDailyBarsChartProps = {
  title: string
  /** Legend label of the single bar series. */
  metricLabel: string
  points: readonly AudienceChartPoint[]
}

export function AudienceDailyBarsChart({
  title,
  metricLabel,
  points,
}: AudienceDailyBarsChartProps) {
  const t = useTranslations()
  const locale = useLocale()
  const from = useAnalysisStore((state) => state.from)
  const to = useAnalysisStore((state) => state.to)

  return (
    <BarChart
      data={points.map((point) => ({
        name: formatTimeRangeDate(point.day, from, to, locale),
        value: [
          {
            label: metricLabel,
            value: point.value,
          },
        ],
      }))}
      locale={locale}
      noDataLabel={t("analytics.audience.noData")}
      title={title}
    />
  )
}
