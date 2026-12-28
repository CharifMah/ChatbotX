import { adsLeadStatuses } from "@chatbotx.io/database/partials"
import {
  createSearchParamsCache,
  parseAsString,
  parseAsStringLiteral,
} from "nuqs/server"

/** The tabs of Ads > Leads: the leads themselves, the form automations that were there before, and the Google lead form address. */
export const ADS_LEADS_TABS = ["leads", "automations", "google"] as const
export type AdsLeadsTab = (typeof ADS_LEADS_TABS)[number]

/** The tab, read on the server (the other filters live in the browser URL only). */
export const adsLeadsTabCache = createSearchParamsCache({
  tab: parseAsStringLiteral(ADS_LEADS_TABS),
})

/** The leads tab's filters and the open lead, all in the URL. Defaults stay out of it. */
export const adsLeadsParsers = {
  network: parseAsString,
  status: parseAsStringLiteral(adsLeadStatuses),
  formId: parseAsString,
  /** `YYYY-MM-DD`, the day the lead was submitted from (inclusive) and to (inclusive). */
  from: parseAsString,
  to: parseAsString,
  /** The lead whose sheet is open. */
  lead: parseAsString,
}
