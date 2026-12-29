"use client"

import ChartHeader from "@chatbotx.io/ui/components/charts/chart-header"
import { CardContent } from "@chatbotx.io/ui/components/ui/card"
import { useTranslations } from "next-intl"
import { useAnalysisStore } from "../../provider/analysis-store-context"
import { AudienceAccountSection } from "./audience-account-section"

export function AudienceOverview() {
  const t = useTranslations()
  const audienceOverview = useAnalysisStore((state) => state.audienceOverview)
  const accounts = audienceOverview?.accounts ?? []

  return (
    <>
      <ChartHeader title={t("analytics.audience.title")} />
      <CardContent className="flex flex-col gap-6">
        {accounts.length === 0 ? (
          <p
            className="flex min-h-48 items-center justify-center text-muted-foreground text-sm"
            role="status"
          >
            {t("analytics.audience.empty")}
          </p>
        ) : (
          accounts.map((account) => (
            <AudienceAccountSection account={account} key={account.inboxId} />
          ))
        )}
      </CardContent>
    </>
  )
}
