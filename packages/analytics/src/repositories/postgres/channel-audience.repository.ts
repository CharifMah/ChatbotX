import {
  and,
  type DatabaseClient,
  db,
  eq,
  gte,
  inArray,
  lte,
  sql,
} from "@chatbotx.io/database/client"
import {
  channelAudienceMetricDailyModel,
  channelPostMetricDailyModel,
  inboxModel,
} from "@chatbotx.io/database/schema"
import {
  AUDIENCE_CHANNELS,
  type AudienceChannel,
  isAudienceChannel,
} from "@chatbotx.io/utils/channel"
import type { AnalyticsFilter } from "../../schemas/common"

export type AudienceInboxRow = {
  id: string
  channel: string
  name: string
}

export type AudienceDailyRow = {
  inboxId: string
  day: string
  followersCount: number | null
  fansCount: number | null
  followsCount: number | null
  mediaCount: number | null
  followerGainCount: number | null
  reachCount: number | null
  profileViewCount: number | null
  engagementCount: number | null
  impressionCount: number | null
}

export type PostEngagementRow = {
  inboxId: string
  day: string
  postEngagementCount: number
}

/** Audience channels an analytics filter can actually select, [] when it names none. */
const filteredAudienceChannels = (
  filter: AnalyticsFilter,
): AudienceChannel[] => {
  const requested = filter.channels ?? []
  if (requested.length === 0) {
    return [...AUDIENCE_CHANNELS]
  }
  return requested.filter((channel): channel is AudienceChannel =>
    isAudienceChannel(channel),
  )
}

export const channelAudienceRepository = {
  /** Inboxes of the workspace that track an audience, narrowed by the dashboard filters. */
  async listInboxes(
    input: { workspaceId: string } & AnalyticsFilter,
    tx: DatabaseClient = db,
  ): Promise<AudienceInboxRow[]> {
    const channels = filteredAudienceChannels(input)
    if (channels.length === 0) {
      return []
    }
    const conditions = [
      eq(inboxModel.workspaceId, input.workspaceId),
      inArray(inboxModel.channel, channels),
    ]
    if (input.inboxIds && input.inboxIds.length > 0) {
      conditions.push(inArray(inboxModel.id, [...input.inboxIds]))
    }
    return await tx
      .select({
        id: inboxModel.id,
        channel: inboxModel.channel,
        name: inboxModel.name,
      })
      .from(inboxModel)
      .where(and(...conditions))
      .orderBy(inboxModel.name, inboxModel.id)
  },

  /** Audience rows of those inboxes over an inclusive day range. */
  async listDailyRows(
    input: {
      workspaceId: string
      inboxIds: string[]
      since: string
      until: string
    },
    tx: DatabaseClient = db,
  ): Promise<AudienceDailyRow[]> {
    if (input.inboxIds.length === 0) {
      return []
    }
    return await tx
      .select({
        inboxId: channelAudienceMetricDailyModel.inboxId,
        day: channelAudienceMetricDailyModel.day,
        followersCount: channelAudienceMetricDailyModel.followersCount,
        fansCount: channelAudienceMetricDailyModel.fansCount,
        followsCount: channelAudienceMetricDailyModel.followsCount,
        mediaCount: channelAudienceMetricDailyModel.mediaCount,
        followerGainCount: channelAudienceMetricDailyModel.followerGainCount,
        reachCount: channelAudienceMetricDailyModel.reachCount,
        profileViewCount: channelAudienceMetricDailyModel.profileViewCount,
        engagementCount: channelAudienceMetricDailyModel.engagementCount,
        impressionCount: channelAudienceMetricDailyModel.impressionCount,
      })
      .from(channelAudienceMetricDailyModel)
      .where(
        and(
          eq(channelAudienceMetricDailyModel.workspaceId, input.workspaceId),
          inArray(channelAudienceMetricDailyModel.inboxId, input.inboxIds),
          gte(channelAudienceMetricDailyModel.day, input.since),
          lte(channelAudienceMetricDailyModel.day, input.until),
        ),
      )
  },

  /** Post engagement gained per inbox and day (reactions + comments + shares). */
  async sumPostEngagementByDay(
    input: {
      workspaceId: string
      inboxIds: string[]
      since: string
      until: string
    },
    tx: DatabaseClient = db,
  ): Promise<PostEngagementRow[]> {
    if (input.inboxIds.length === 0) {
      return []
    }
    const postEngagement = sql<string>`SUM(${channelPostMetricDailyModel.reactionsGain} + ${channelPostMetricDailyModel.commentsGain} + ${channelPostMetricDailyModel.sharesGain})`
    const rows = await tx
      .select({
        inboxId: channelPostMetricDailyModel.inboxId,
        day: channelPostMetricDailyModel.day,
        postEngagement,
      })
      .from(channelPostMetricDailyModel)
      .where(
        and(
          eq(channelPostMetricDailyModel.workspaceId, input.workspaceId),
          inArray(channelPostMetricDailyModel.inboxId, input.inboxIds),
          gte(channelPostMetricDailyModel.day, input.since),
          lte(channelPostMetricDailyModel.day, input.until),
        ),
      )
      .groupBy(
        channelPostMetricDailyModel.inboxId,
        channelPostMetricDailyModel.day,
      )
    return rows.map((row) => ({
      inboxId: row.inboxId,
      day: row.day,
      postEngagementCount: Number(row.postEngagement ?? 0),
    }))
  },
}
