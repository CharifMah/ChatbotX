import { getIdFromParams } from "@chatbotx.io/utils"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { getTranslations } from "next-intl/server"
import type { SearchParams } from "nuqs/server"
import { Suspense } from "react"
import { AdsPageHeader } from "@/features/ads/components/ads-page-header"
import { AdsLeadsTabs } from "@/features/ads/components/leads/ads-leads-tabs"
import { AdsLeadsView } from "@/features/ads/components/leads/ads-leads-view"
import { requireAdsPage } from "@/features/ads/lib/require-ads-page"
import { adsLeadsTabCache } from "@/features/ads/schema/ads-leads-search-params"
import { FacebookLeadAdsTable } from "@/features/facebook-lead-ad-automation/components/facebook-lead-ads-table"
import { listFacebookLeadAdsAutomations } from "@/features/facebook-lead-ad-automation/queries"
import { listFacebookLeadAdsSearchParamsCache } from "@/features/facebook-lead-ad-automation/schema/query"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations()
  return { title: t("ads.nav.leads") }
}

/**
 * Ads > Leads: the leads themselves (members who may read lead data, see `hasLeadDataAccess`) and,
 * as before, the form automations. A member who cannot read lead data gets the automations only.
 */
export default async function AdsLeadsPage(props: {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<SearchParams>
}) {
  const workspaceId = getIdFromParams(await props.params, "workspaceId")
  if (!workspaceId) {
    notFound()
  }
  const { canUseLeadData, isSuperAdmin } = await requireAdsPage(
    workspaceId,
    "leads",
  )

  const t = await getTranslations()
  const searchParams = await props.searchParams
  const activeTab =
    canUseLeadData &&
    (adsLeadsTabCache.parse(searchParams).tab ?? "leads") === "leads"
      ? "leads"
      : "automations"

  return (
    <>
      <AdsPageHeader title={t("ads.nav.leads")} />
      {canUseLeadData ? (
        <AdsLeadsTabs active={activeTab} workspaceId={workspaceId} />
      ) : null}
      {activeTab === "leads" ? (
        <AdsLeadsView canErase={isSuperAdmin} workspaceId={workspaceId} />
      ) : (
        <Suspense>
          <FacebookLeadAdsTable
            promises={Promise.all([
              listFacebookLeadAdsAutomations({
                ...listFacebookLeadAdsSearchParamsCache.parse(searchParams),
                workspaceId,
              }),
            ])}
            workspaceId={workspaceId}
          />
        </Suspense>
      )}
    </>
  )
}
