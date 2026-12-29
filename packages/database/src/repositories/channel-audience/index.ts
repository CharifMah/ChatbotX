import { AUDIENCE_CHANNELS } from "@chatbotx.io/utils/channel"
import {
  and,
  type DatabaseClient,
  db,
  eq,
  gte,
  inArray,
  lte,
  sql,
} from "../../client"
import { channelAudienceMetricDailyModel, inboxModel } from "../../schema"

/** One audience snapshot row to write: the account counts and the daily metrics, all optional. */
export type ChannelAudienceRowInput = {
  channel: string
  day: string
  inboxId: string
  workspaceId: string
  engagementCount: number | null
  fansCount: number | null
  followerGainCount: number | null
  followersCount: number | null
  followsCount: number | null
  impressionCount: number | null
  mediaCount: number | null
  profileViewCount: number | null
  reachCount: number | null
}

/**
 * Writes audience rows, one per `(workspaceId, day, inboxId)`; a conflict keeps
 * a known value when the new row reports `null` for that metric, so a partial
 * read never erases what an earlier sync learned. Returns whether rows landed.
 */
export const upsertChannelAudienceRows = async (
  rows: ChannelAudienceRowInput[],
  tx: DatabaseClient = db,
): Promise<boolean> => {
  if (rows.length === 0) {
    return false
  }
  const written = await tx
    .insert(channelAudienceMetricDailyModel)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        channelAudienceMetricDailyModel.workspaceId,
        channelAudienceMetricDailyModel.day,
        channelAudienceMetricDailyModel.inboxId,
      ],
      set: {
        channel: sql`excluded."channel"`,
        engagementCount: sql`COALESCE(excluded."engagementCount", ${channelAudienceMetricDailyModel.engagementCount})`,
        fansCount: sql`COALESCE(excluded."fansCount", ${channelAudienceMetricDailyModel.fansCount})`,
        followerGainCount: sql`COALESCE(excluded."followerGainCount", ${channelAudienceMetricDailyModel.followerGainCount})`,
        followersCount: sql`COALESCE(excluded."followersCount", ${channelAudienceMetricDailyModel.followersCount})`,
        followsCount: sql`COALESCE(excluded."followsCount", ${channelAudienceMetricDailyModel.followsCount})`,
        impressionCount: sql`COALESCE(excluded."impressionCount", ${channelAudienceMetricDailyModel.impressionCount})`,
        mediaCount: sql`COALESCE(excluded."mediaCount", ${channelAudienceMetricDailyModel.mediaCount})`,
        observedAt: sql`CURRENT_TIMESTAMP`,
        profileViewCount: sql`COALESCE(excluded."profileViewCount", ${channelAudienceMetricDailyModel.profileViewCount})`,
        reachCount: sql`COALESCE(excluded."reachCount", ${channelAudienceMetricDailyModel.reachCount})`,
      },
    })
    .returning({ day: channelAudienceMetricDailyModel.day })

  return written.length > 0
}

/** Reads the audience rows of an inbox over an inclusive day range, oldest first. */
export const listChannelAudienceRows = async (
  input: { inboxId: string; since: string; until: string; workspaceId: string },
  tx: DatabaseClient = db,
) =>
  await tx
    .select()
    .from(channelAudienceMetricDailyModel)
    .where(
      and(
        eq(channelAudienceMetricDailyModel.workspaceId, input.workspaceId),
        eq(channelAudienceMetricDailyModel.inboxId, input.inboxId),
        gte(channelAudienceMetricDailyModel.day, input.since),
        lte(channelAudienceMetricDailyModel.day, input.until),
      ),
    )
    .orderBy(channelAudienceMetricDailyModel.day)

/** Every instagram/messenger inbox of every workspace that the daily sync visits. */
export const listAudienceInboxes = async (tx: DatabaseClient = db) =>
  await tx
    .select({
      id: inboxModel.id,
      workspaceId: inboxModel.workspaceId,
      channel: inboxModel.channel,
      name: inboxModel.name,
    })
    .from(inboxModel)
    .where(inArray(inboxModel.channel, [...AUDIENCE_CHANNELS]))

/** Audience storage, grouped as one object for services. */
export const channelAudienceRepository = {
  listAudienceInboxes,
  listRows: listChannelAudienceRows,
  upsertRows: upsertChannelAudienceRows,
}
