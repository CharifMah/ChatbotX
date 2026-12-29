import type { ReactNode } from "react"
import type { AnalysisStoreProviderProps } from "../provider/analysis-store-context"
import { AnalysisStoreProvider } from "../provider/analysis-store-context"
import { AudienceOverview } from "./charts/audience-overview"
import { DashboardPanel } from "./dashboard-panel"
import AnalysisFilterForm from "./filter-form"

export function AudienceDashboard({
  defaultSearchParams,
  workspaceCreatedAt,
  nav,
  channelFilter,
  initialFilters,
}: {
  defaultSearchParams: AnalysisStoreProviderProps["defaultSearchParams"]
  workspaceCreatedAt?: Date
  /** Optional side navigation, rendered one row below the filter bar. */
  nav?: ReactNode
  /** Optional Channel / Inbox filter row, rendered below the date range row. Rendered inside the store provider, so it may also be a headless sync. */
  channelFilter?: ReactNode
  /** Channel / inbox filter the first load starts with (empty = All). */
  initialFilters?: AnalysisStoreProviderProps["initialFilters"]
}) {
  return (
    <AnalysisStoreProvider
      defaultSearchParams={defaultSearchParams}
      initialFilters={initialFilters}
      type="audience"
    >
      <AnalysisFilterForm
        defaultPreset="last30"
        workspaceCreatedAt={workspaceCreatedAt}
      />
      {channelFilter}

      <div className="flex flex-col gap-4 md:flex-row md:gap-6">
        {nav}
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <DashboardPanel action="getAudienceOverview">
            <AudienceOverview />
          </DashboardPanel>
        </div>
      </div>
    </AnalysisStoreProvider>
  )
}
