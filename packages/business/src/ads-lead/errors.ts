import { ChatbotXException } from "../errors"

/** Every failure the lead operations throw, by code. */
export const adsLeadErrors = {
  notFound: {
    code: "notFound",
    status: 404,
    message: "Lead not found in this workspace",
  },
  notQuarantined: {
    code: "adsLeadNotQuarantined",
    status: 409,
    message:
      "Only a lead that is awaiting verification (quarantined) can be discarded",
  },
  backfillPending: {
    code: "adsLeadsBackfillPending",
    status: 409,
    message:
      "Leads are still being prepared for listing and export; try again later",
  },
  stale: {
    code: "adsLeadStale",
    status: 409,
    message: "The lead changed since it was read; read it again and retry",
  },
  idempotencyKeyReused: {
    code: "adsLeadIdempotencyKeyReused",
    status: 422,
    message: "This idempotency key was already used with different input",
  },
  erased: {
    code: "adsLeadErased",
    status: 409,
    message: "The lead was erased and can no longer be changed",
  },
  notMutable: {
    code: "adsLeadNotMutable",
    status: 409,
    message: "This lead cannot be changed in its current state",
  },
  notConversation: {
    code: "adsLeadNotConversation",
    status: 409,
    message: "Only a lead made from a conversation can be closed",
  },
  disabled: {
    code: "adsLeadsDisabled",
    status: 503,
    message: "Lead processing is switched off on this server",
  },
  receiptsNotEnabled: {
    code: "adsLeadReceiptsNotEnabled",
    status: 409,
    message: "The lead engine is not switched on yet",
  },
  recoveryCoolingDown: {
    code: "adsLeadRecoveryCoolingDown",
    status: 429,
    message: "Leads were checked a moment ago; try again in a minute",
  },
  exportNotReady: {
    code: "adsLeadExportNotReady",
    status: 409,
    message: "The export is not ready, or was invalidated or expired",
  },
  exportNotFound: {
    code: "adsLeadExportNotFound",
    status: 404,
    message: "Export not found in this workspace",
  },
  capabilityRefused: {
    code: "adsLeadCapabilityRefused",
    status: 503,
    message:
      "This server is older than the lead data it would change; try again after the deployment finishes",
  },
  contactNotFound: {
    code: "adsLeadContactNotFound",
    status: 404,
    message: "Contact not found in this workspace",
  },
  touchNotFound: {
    code: "adsLeadTouchNotFound",
    status: 404,
    message: "That inbox or ad touch does not belong to the contact",
  },
  googleNotConnected: {
    code: "adsLeadGoogleNotConnected",
    status: 409,
    message: "Connect a Google Ads account before setting up lead forms",
  },
  endpointExists: {
    code: "adsLeadEndpointExists",
    status: 409,
    message:
      "This Google Ads account already has a lead form address; rotate its key instead",
  },
  endpointNotFound: {
    code: "adsLeadEndpointNotFound",
    status: 404,
    message: "Lead form address not found in this workspace",
  },
} as const

export const adsLeadException = (
  key: keyof typeof adsLeadErrors,
): ChatbotXException => {
  const { code, status, message } = adsLeadErrors[key]
  return new ChatbotXException(message, code, status)
}
