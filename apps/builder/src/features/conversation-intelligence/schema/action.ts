import { intelligenceAnalysisRequest } from "@chatbotx.io/database/partials"
import { zodBigintAsString } from "@chatbotx.io/utils"
import { z } from "zod"
export const conversationRequest = z.strictObject({
  id: zodBigintAsString().describe("Conversation id from conversations.list"),
})
export const analyzeRequest = conversationRequest.extend(
  intelligenceAnalysisRequest.shape,
)
export const disableRequest = z.strictObject({
  expectedVersion: z
    .number()
    .int()
    .nonnegative()
    .describe("Version from conversationIntelligence.getSettings."),
})
export const evidenceRequest = conversationRequest.extend({
  analysisId: zodBigintAsString().describe(
    "Analysis id from conversationIntelligence.get",
  ),
  referenceId: z
    .string()
    .regex(/^m[1-9][0-9]*$/)
    .describe("Reference id from the analysis output refs"),
})
export { intelligenceSettingsInput as settingsRequest } from "@chatbotx.io/database/partials"
