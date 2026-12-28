import { conversationIntelligenceService } from "@chatbotx.io/business"
import { distributedLock } from "@chatbotx.io/redis"
import { enqueueConversationIntelligence } from "@chatbotx.io/worker-config"

export const reconcileConversationIntelligence = () =>
  distributedLock.runExclusive({
    key: "schedule:conversation-intelligence",
    timeoutInSeconds: 55,
    fn: async () => {
      await conversationIntelligenceService.reconcileStorage()
      for (const job of await conversationIntelligenceService.dueJobs()) {
        await enqueueConversationIntelligence(job)
      }
    },
  })
