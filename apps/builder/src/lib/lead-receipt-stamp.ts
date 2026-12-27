import { workspaceMemberService } from "@chatbotx.io/business"
import {
  buildLeadReceiptScope,
  readLeadBindingAppId,
} from "@chatbotx.io/business/ads-lead/receipt-scope"
import { IntegrationNotFoundError } from "@chatbotx.io/channel-registry/errors"
import { integrationService } from "@chatbotx.io/channel-registry/registry"
import type {
  IntegrationType,
  ProviderAccountRouteScope,
} from "@chatbotx.io/database/partials"
import type {
  IntegrationJobData,
  IntegrationJobProcessLeadgen,
} from "@chatbotx.io/worker-config"

/**
 * Stamps a lead delivery with the Page's binding as it is now (workspace, integration, owner,
 * app) and the route family that accepted it. The worker checks the stamp against the binding
 * again before it fetches anything, and quarantines a delivery that has none. A Page that does
 * not resolve is enqueued unstamped: the worker fails it the way it always did.
 */
export const stampLeadgenReceipt = async (
  job: IntegrationJobData,
  routeScope: ProviderAccountRouteScope | undefined,
): Promise<IntegrationJobData> => {
  const leadJob = job as IntegrationJobProcessLeadgen
  try {
    const { inbox, integrationRow } =
      await integrationService.identifyInboxAndIntegrationAuthFromIdentifier(
        leadJob.data.integrationType as IntegrationType,
        leadJob.data.integrationIdentifier,
      )
    const ownerUserId =
      await workspaceMemberService.findOwnerUserIdByWorkspaceId({
        workspaceId: inbox.workspaceId,
      })
    if (!ownerUserId) {
      return job
    }
    const receiptScope = buildLeadReceiptScope(
      {
        workspaceId: inbox.workspaceId,
        integrationId: integrationRow.id,
        ownerUserId,
        appId: readLeadBindingAppId(integrationRow.auth),
      },
      routeScope?.kind ?? "unscoped",
    )
    return { ...leadJob, data: { ...leadJob.data, receiptScope } }
  } catch (err) {
    if (err instanceof IntegrationNotFoundError) {
      return job
    }
    throw err
  }
}
