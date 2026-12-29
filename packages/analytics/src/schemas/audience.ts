import { z } from "zod"
import { timeRangeQueryWithFilterSchema } from "./common"

/** One day of an inbox's audience series; a metric the platform never reported stays `null`. */
export const audiencePointSchema = z.object({
  day: z.string(),
  followersCount: z.number().nullable(),
  followerGainCount: z.number().nullable(),
  reachCount: z.number().nullable(),
  profileViewCount: z.number().nullable(),
  engagementCount: z.number().nullable(),
  impressionCount: z.number().nullable(),
  postEngagementCount: z.number().nullable(),
})
export type AudiencePoint = z.infer<typeof audiencePointSchema>

/** Account-level audience of one inbox over the queried range. */
export const audienceAccountSchema = z.object({
  inboxId: z.string(),
  channel: z.string(),
  name: z.string(),
  followersCount: z.number().nullable(),
  followersDelta: z.number().nullable(),
  fansCount: z.number().nullable(),
  followsCount: z.number().nullable(),
  mediaCount: z.number().nullable(),
  followerGainCount: z.number().nullable(),
  reachCount: z.number().nullable(),
  profileViewCount: z.number().nullable(),
  engagementCount: z.number().nullable(),
  impressionCount: z.number().nullable(),
  postEngagementCount: z.number().nullable(),
  series: z.array(audiencePointSchema),
})
export type AudienceAccount = z.infer<typeof audienceAccountSchema>

export const audienceOverviewResponseSchema = z.object({
  accounts: z.array(audienceAccountSchema),
})
export type AudienceOverview = z.infer<typeof audienceOverviewResponseSchema>

/** Query of the audience overview: a time range plus the shared channel/inbox filters. */
export const audienceOverviewQuerySchema = timeRangeQueryWithFilterSchema
export type AudienceOverviewQuery = z.infer<typeof audienceOverviewQuerySchema>
