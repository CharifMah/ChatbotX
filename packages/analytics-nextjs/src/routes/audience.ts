import {
  audienceOverviewQuerySchema,
  audienceOverviewResponseSchema,
  channelAudienceAnalyticsService,
} from "@chatbotx.io/analytics"
import { os } from "@orpc/server"
import { z } from "zod"
import { logger } from "../lib/log"

const audienceOverviewAnalyticsResponseSchema = z.object({
  data: audienceOverviewResponseSchema,
})

export const analyticsAudienceRoutes = os.router({
  audienceOverviewAnalyticsAPI: os
    .route({
      method: "GET",
      path: "/analytics/audience/overview",
      summary: "Get channel audience overview",
      tags: ["Analytics"],
    })
    .input(audienceOverviewQuerySchema)
    .output(audienceOverviewAnalyticsResponseSchema)
    .handler(async ({ input }) => {
      try {
        const data = await channelAudienceAnalyticsService.getOverview(input)
        return { data }
      } catch (error) {
        logger.error({ err: error }, "[analytics:audienceOverview] failed")
        throw error
      }
    }),
})
