import { isBigintId } from "@chatbotx.io/utils/bigint-id"
import { z } from "zod"

export const discardQuarantinedLeadInputSchema = z.object({
  leadId: z
    .string()
    .refine(isBigintId, "Not a lead id")
    .describe("The id of a lead that is awaiting verification (quarantined)."),
})

export const discardQuarantinedLeadOutputSchema = z.object({
  leadId: z.string(),
  discarded: z.literal(true),
})
