import { facebookLeadAdsLeadService } from "@chatbotx.io/business"
import {
  buildLeadReceiptScope,
  judgeLeadRoute,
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
import { logger } from "@/lib/log"

/**
 * Stamps a lead delivery with who the route that authenticated it speaks for (its credential
 * owner and app), after checking that route may speak for the Page it names: the Page's app
 * must be the route's app, and the route's owner must own the Page's workspace or its tenant
 * (the platform route speaks for root-tenant workspaces). The worker judges the stamp against
 * the Page's binding again before it fetches anything.
 *
 * - a route of another app or owner (a validly signed delivery for a Page that is not its own)
 *   is dropped (`null`);
 * - a delivery that cannot be attributed (no route scope, a Page that stored no app id, a Page
 *   that does not resolve) is enqueued unstamped, which the worker quarantines and never
 *   processes from the job.
 */
export const stampLeadgenReceipt = async (
  job: IntegrationJobData,
  routeScope: ProviderAccountRouteScope | undefined,
): Promise<IntegrationJobData | null> => {
  const leadJob = job as IntegrationJobProcessLeadgen
  if (
    !routeScope ||
    (routeScope.kind !== "platform" && routeScope.kind !== "credentialOwner")
  ) {
    return job
  }
  try {
    const { inbox, integrationRow } =
      await integrationService.identifyInboxAndIntegrationAuthFromIdentifier(
        leadJob.data.integrationType as IntegrationType,
        leadJob.data.integrationIdentifier,
      )
    const binding = await facebookLeadAdsLeadService.resolveLeadBinding({
      workspaceId: inbox.workspaceId,
      integrationId: integrationRow.id,
      auth: integrationRow.auth,
    })
    if (!binding) {
      return job
    }
    const route = {
      ownerUserId:
        routeScope.kind === "credentialOwner" ? routeScope.ownerId : null,
      appId: routeScope.appId,
    }
    const verdict = judgeLeadRoute(route, binding)
    if (verdict === "unverifiable") {
      return job
    }
    if (verdict === "foreign") {
      logger.warn(
        {
          integrationType: leadJob.data.integrationType,
          integrationIdentifier: leadJob.data.integrationIdentifier,
          routeFamily: routeScope.kind,
          routeAppId: routeScope.appId,
          routeOwnerId: route.ownerUserId,
          workspaceId: binding.workspaceId,
        },
        "Lead delivery dropped: its route does not own the Page",
      )
      return null
    }
    const receiptScope = buildLeadReceiptScope(binding, route, routeScope.kind)
    return { ...leadJob, data: { ...leadJob.data, receiptScope } }
  } catch (err) {
    if (err instanceof IntegrationNotFoundError) {
      return job
    }
    throw err
  }
}
