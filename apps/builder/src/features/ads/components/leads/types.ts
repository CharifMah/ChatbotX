import type {
  leadDetailSchema,
  leadSummarySchema,
} from "@chatbotx.io/business/ads-lead/schema"
import type { z } from "zod"

export type AdsLeadSummary = z.infer<typeof leadSummarySchema>
export type AdsLeadDetail = z.infer<typeof leadDetailSchema>
