import type {
  AdsLeadRoute,
  LeadReceiptScope,
} from "@chatbotx.io/database/partials"

/** The facts of a Page's current binding that a delivery's route is judged against. */
export type LeadBinding = {
  workspaceId: string
  integrationId: string
  /** The app the Page was connected through; null on a legacy Page that stored none. */
  pageAppId: string | null
  workspaceOwnerId: string
  /** The reseller tenant's owner; null for a workspace in the root tenant (the platform). */
  tenantOwnerId: string | null
}

/** The provider app a stored integration auth was connected through, if it carries one. */
export const readLeadBindingAppId = (auth: unknown): string | null =>
  typeof auth === "object" &&
  auth !== null &&
  "clientId" in auth &&
  typeof auth.clientId === "string" &&
  auth.clientId.length > 0
    ? auth.clientId
    : null

/** What a route that authenticated a delivery speaks for. */
export type LeadRouteAuthority = Pick<LeadReceiptScope, "ownerUserId" | "appId">

/**
 * Whether the route that authenticated a delivery may speak for the Page's binding:
 * - `authorised`: same app, and the route's credential owner owns the workspace or its tenant
 *   (the platform route has no owner, so the app match is all it claims: reseller tenants may use
 *   the platform app);
 * - `foreign`: the route belongs to another app or owner, so the delivery is not for this Page;
 * - `unverifiable`: the Page stored no app id (connected before it was recorded), so nothing
 *   proves which app it belongs to. Never guessed: the caller quarantines it.
 */
export const judgeLeadRoute = (
  route: LeadRouteAuthority,
  binding: LeadBinding,
): "authorised" | "foreign" | "unverifiable" => {
  // The platform route has no owner: any tenant may inherit the platform app, so the matching
  // app id is its whole claim. An owner route that owns neither the workspace nor its tenant is
  // foreign whatever the Page stored, so it never reaches another workspace's quarantine.
  const ownsBinding =
    route.ownerUserId === null ||
    route.ownerUserId === binding.workspaceOwnerId ||
    route.ownerUserId === binding.tenantOwnerId
  if (!ownsBinding) {
    return "foreign"
  }
  if (binding.pageAppId === null) {
    return "unverifiable"
  }
  return binding.pageAppId === route.appId ? "authorised" : "foreign"
}

/** What ingress stamps on a delivery: the authenticated route's authority, tied to the Page it was judged against. */
export const buildLeadReceiptScope = (
  binding: Pick<LeadBinding, "workspaceId" | "integrationId">,
  route: LeadRouteAuthority,
  routeFamily: string,
): LeadReceiptScope => ({
  workspaceId: binding.workspaceId,
  integrationId: binding.integrationId,
  ...route,
  routeFamily,
  stampedAt: new Date().toISOString(),
})

/**
 * Whether a stamped delivery no longer fits the Page's current binding: the Page moved to
 * another workspace or integration, or the stamped route is not (or no longer) allowed to speak
 * for it. Such a job must not be fetched or processed.
 */
export const leadReceiptScopeMismatch = (
  scope: LeadReceiptScope,
  current: LeadBinding,
): boolean =>
  scope.workspaceId !== current.workspaceId ||
  scope.integrationId !== current.integrationId ||
  judgeLeadRoute(scope, current) !== "authorised"

/** The route a receipt keeps so the scanner can resume it without the original job. */
export const buildLeadRoute = (job: {
  integrationType: string
  integrationIdentifier: string
  formId: string
  adgroupId?: string
  receiptScope?: LeadReceiptScope
}): AdsLeadRoute => ({
  ...(job.receiptScope
    ? { receiptScope: job.receiptScope }
    : { scopeUnstamped: true }),
  integrationType: job.integrationType,
  integrationIdentifier: job.integrationIdentifier,
  pageId: job.integrationIdentifier,
  formId: job.formId,
  ...(job.adgroupId ? { adgroupId: job.adgroupId } : {}),
})
