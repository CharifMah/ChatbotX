/** Lifecycle of an `FacebookLeadAdsLead` row; `legacy` rows were written by the first processor. */
export const adsLeadStates = [
  "received",
  "processing",
  "partial",
  "ready",
  "failed",
  "quarantined",
  "legacy",
] as const
export type AdsLeadState = (typeof adsLeadStates)[number]

/** Where a lead came from: a lead form of a network or a conversation a member turned into a lead. */
export const adsLeadSources = ["form", "conversation"] as const
export type AdsLeadSource = (typeof adsLeadSources)[number]

/** The seller-facing status of a lead. */
export const adsLeadStatuses = [
  "new",
  "inProgress",
  "qualified",
  "converted",
  "lost",
] as const
export type AdsLeadStatus = (typeof adsLeadStatuses)[number]

export const adsLeadFailureClasses = ["retryable", "permanent"] as const
export type AdsLeadFailureClass = (typeof adsLeadFailureClasses)[number]

/** The network of the lead identity `(workspaceId, network, leadgenId)`. */
export const LEGACY_LEAD_NETWORK = "meta"

/** Who accepted a lead delivery at ingress, checked again by the worker against the Page's current binding. */
export type LeadReceiptScope = {
  workspaceId: string
  integrationId: string
  // What the route that authenticated the delivery speaks for: its credential owner (null on the
  // platform route) and its app. The worker re-judges these against the Page's current binding.
  ownerUserId: string | null
  appId: string
  routeFamily: string
  stampedAt: string
}

/** Where a receipt was accepted, kept for the scanner. */
export type AdsLeadRoute = {
  // Absent on a delivery queued by code that predates the stamp (`scopeUnstamped`).
  receiptScope?: LeadReceiptScope
  integrationType: string
  integrationIdentifier: string
  pageId: string
  formId: string
  adgroupId?: string
  adId?: string
  // The lead webhook endpoint that accepted the delivery (networks that post the whole lead).
  endpointId?: string
  scopeUnstamped?: boolean
}

/** What a conversation lead keeps of the ad touch it was made from, so the lead outlives the touch. */
export type AdsLeadConversationRoute = {
  conversation: {
    provider: string | null
    adId: string | null
    campaignId: string | null
    adGroupId: string | null
    clickIdType: string | null
  }
}

/** What each part of the system must support before a capability is used (see the rollout controller). */
export type AdsLeadCapabilities = {
  receiptAcceptance: number
  processing: number
  maintenance: number
}

export const INITIAL_ADS_LEAD_CAPABILITIES: AdsLeadCapabilities = {
  receiptAcceptance: 1,
  processing: 1,
  maintenance: 1,
}

export const adsLeadRolloutModes = ["legacy", "receipts"] as const
export type AdsLeadRolloutMode = (typeof adsLeadRolloutModes)[number]
