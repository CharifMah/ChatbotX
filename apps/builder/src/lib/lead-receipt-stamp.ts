import { buildLeadReceiptScope } from "@chatbotx.io/business/ads-lead/receipt-scope"
import type { ProviderAccountRouteScope } from "@chatbotx.io/database/partials"
import type {
  IntegrationJobData,
  IntegrationJobProcessLeadgen,
} from "@chatbotx.io/worker-config"
import { logger } from "@/lib/log"
import {
  isOwnedRouteScope,
  judgeDeliveryRoute,
  toRouteAuthority,
} from "@/lib/route-ownership"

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
  if (!isOwnedRouteScope(routeScope)) {
    return job
  }
  const route = toRouteAuthority(routeScope)
  const judgement = await judgeDeliveryRoute(route, leadJob.data)
  // `unverifiable` is enqueued unstamped, which the worker quarantines.
  if (!judgement || judgement.verdict === "unverifiable") {
    return job
  }
  if (judgement.verdict === "foreign") {
    logger.warn(
      {
        integrationType: leadJob.data.integrationType,
        integrationIdentifier: leadJob.data.integrationIdentifier,
        routeFamily: routeScope.kind,
        routeAppId: route.appId,
        routeOwnerId: route.ownerUserId,
        workspaceId: judgement.binding.workspaceId,
      },
      "Lead delivery dropped: its route does not own the Page",
    )
    return null
  }
  const receiptScope = buildLeadReceiptScope(
    judgement.binding,
    route,
    routeScope.kind,
  )
  return { ...leadJob, data: { ...leadJob.data, receiptScope } }
}
