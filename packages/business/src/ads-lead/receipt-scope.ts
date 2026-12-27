import type {
  AdsLeadRoute,
  LeadReceiptScope,
} from "@chatbotx.io/database/partials"

/** The facts of a Page's current binding that a lead delivery is checked against. */
export type LeadBinding = Omit<LeadReceiptScope, "routeFamily" | "stampedAt">

/** The provider app a stored integration auth was connected through, if it carries one. */
export const readLeadBindingAppId = (auth: unknown): string | null =>
  typeof auth === "object" &&
  auth !== null &&
  "clientId" in auth &&
  typeof auth.clientId === "string" &&
  auth.clientId.length > 0
    ? auth.clientId
    : null

/** What ingress stamps on a delivery: the binding it just checked, and which route family accepted it. */
export const buildLeadReceiptScope = (
  binding: LeadBinding,
  routeFamily: string,
): LeadReceiptScope => ({
  ...binding,
  routeFamily,
  stampedAt: new Date().toISOString(),
})

/**
 * Whether a stamped delivery no longer matches the Page's current binding (the Page moved to
 * another workspace, integration, owner or app after the delivery was accepted). Such a job
 * must not be fetched or processed.
 */
export const leadReceiptScopeMismatch = (
  scope: LeadReceiptScope,
  current: LeadBinding,
): boolean =>
  scope.workspaceId !== current.workspaceId ||
  scope.integrationId !== current.integrationId ||
  scope.ownerUserId !== current.ownerUserId ||
  scope.appId !== current.appId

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
