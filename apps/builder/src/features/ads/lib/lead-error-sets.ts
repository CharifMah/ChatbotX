import { adsLeadErrors } from "@chatbotx.io/business/ads-lead/errors"
import {
  declareBusinessErrors,
  possibleErrorsOnMutatingResource,
} from "@/lib/orpc/orpc-error-helper"

export const discardQuarantinedLeadErrors = {
  ...possibleErrorsOnMutatingResource,
  ...declareBusinessErrors(adsLeadErrors, ["notFound", "notQuarantined"]),
}
