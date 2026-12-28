import { adsLeadErrors } from "@chatbotx.io/business/ads-lead/errors"
import {
  declareBusinessErrors,
  possibleErrorsOnFindingResource,
  possibleErrorsOnListingResource,
  possibleErrorsOnMutatingResource,
} from "@/lib/orpc/orpc-error-helper"

export const discardQuarantinedLeadErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, ["notFound", "notQuarantined"]),
}

export const listLeadsErrors = {
  ...possibleErrorsOnListingResource,
  ...declareBusinessErrors(adsLeadErrors, ["backfillPending", "stale"]),
}

export const getLeadErrors = {
  ...possibleErrorsOnFindingResource,
  ...declareBusinessErrors(adsLeadErrors, ["notFound"]),
}

export const changeLeadErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "notFound",
    "stale",
    "idempotencyKeyReused",
    "erased",
    "notMutable",
  ]),
}

export const createLeadFromContactErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "contactNotFound",
    "touchNotFound",
    "receiptsNotEnabled",
    "idempotencyKeyReused",
    "erased",
    "capabilityRefused",
  ]),
}

export const closeLeadErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "notFound",
    "notConversation",
    "erased",
  ]),
}

export const eraseLeadErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "notFound",
    "contactNotFound",
    "capabilityRefused",
  ]),
}

export const readLeadExportErrors = {
  ...possibleErrorsOnFindingResource,
  ...declareBusinessErrors(adsLeadErrors, ["exportNotFound", "exportNotReady"]),
}

export const exportLeadsErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "backfillPending",
    "exportNotFound",
    "exportNotReady",
  ]),
}

export const recoverLeadsErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "disabled",
    "receiptsNotEnabled",
    "recoveryCoolingDown",
  ]),
}

export const listLeadWebhookEndpointsErrors = possibleErrorsOnListingResource

export const createLeadWebhookEndpointErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "googleNotConnected",
    "endpointExists",
    "capabilityRefused",
  ]),
}

export const changeLeadWebhookEndpointErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, [
    "endpointNotFound",
    "capabilityRefused",
  ]),
}
