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
} as const

export const adsLeadException = (
  key: keyof typeof adsLeadErrors,
): ChatbotXException => {
  const { code, status, message } = adsLeadErrors[key]
  return new ChatbotXException(message, code, status)
}
