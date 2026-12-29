import {
  type ChannelAudienceRowInput,
  channelAudienceRepository,
} from "@chatbotx.io/database/repositories"
import type { ChannelAudienceSnapshot } from "@chatbotx.io/sdk"
import { formatInTimeZone } from "date-fns-tz"
import { BaseService } from "../base.service"
import { channelPostSyncService } from "../channel-post/sync.service"

const hasDailyMetric = (point: ChannelAudienceSnapshot["daily"][number]) =>
  point.followersCount !== null ||
  point.followerGainCount !== null ||
  point.reachCount !== null ||
  point.profileViewCount !== null ||
  point.engagementCount !== null ||
  point.impressionCount !== null

class ChannelAudienceService extends BaseService {
  /** Inboxes with an audience to sync, across every workspace. */
  async listInboxes(): Promise<
    Array<{ id: string; workspaceId: string; channel: string; name: string }>
  > {
    return await channelAudienceRepository.listAudienceInboxes()
  }

  /** Timezone the workspace's days are cut in (shared with channel post metrics). */
  async workspaceTimezone(workspaceId: string): Promise<string> {
    return await channelPostSyncService.workspaceTimezone(workspaceId)
  }

  /**
   * Saves what a channel reported: one row per day carrying at least one
   * metric, plus today's row holding the account counts (dated in the
   * workspace's timezone). Nothing non-null means nothing is written.
   */
  async recordSnapshot(input: {
    at?: Date
    channel: string
    inboxId: string
    snapshot: ChannelAudienceSnapshot
    workspaceId: string
  }): Promise<boolean> {
    const rows: ChannelAudienceRowInput[] = []
    for (const point of input.snapshot.daily) {
      if (!hasDailyMetric(point)) {
        continue
      }
      rows.push({
        channel: input.channel,
        day: point.day,
        engagementCount: point.engagementCount,
        fansCount: null,
        followerGainCount: point.followerGainCount,
        followersCount: point.followersCount,
        followsCount: null,
        impressionCount: point.impressionCount,
        inboxId: input.inboxId,
        mediaCount: null,
        profileViewCount: point.profileViewCount,
        reachCount: point.reachCount,
        workspaceId: input.workspaceId,
      })
    }

    const { followersCount, fansCount, followsCount, mediaCount } =
      input.snapshot.account
    if (
      followersCount !== null ||
      fansCount !== null ||
      followsCount !== null ||
      mediaCount !== null
    ) {
      const timezone = await channelPostSyncService.workspaceTimezone(
        input.workspaceId,
      )
      const today = formatInTimeZone(
        input.at ?? new Date(),
        timezone,
        "yyyy-MM-dd",
      )
      rows.push({
        channel: input.channel,
        day: today,
        engagementCount: null,
        fansCount,
        followerGainCount: null,
        followersCount,
        followsCount,
        impressionCount: null,
        inboxId: input.inboxId,
        mediaCount,
        profileViewCount: null,
        reachCount: null,
        workspaceId: input.workspaceId,
      })
    }

    if (rows.length === 0) {
      return false
    }
    return await channelAudienceRepository.upsertRows(rows)
  }
}

export const channelAudienceService = new ChannelAudienceService()
