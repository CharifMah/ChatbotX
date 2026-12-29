import { iterateTzDays } from "../lib/time-series"
import {
  type AudienceDailyRow,
  channelAudienceRepository,
} from "../repositories/postgres/channel-audience.repository"
import type {
  AudienceAccount,
  AudienceOverview,
  AudienceOverviewQuery,
  AudiencePoint,
} from "../schemas/audience"

const lastNonNull = (rows: AudienceDailyRow[], key: keyof AudienceDailyRow) => {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const value = rows[index]?.[key]
    if (typeof value === "number") {
      return value
    }
  }
  return null
}

const sumNonNull = (
  rows: AudienceDailyRow[],
  key:
    | "followerGainCount"
    | "reachCount"
    | "profileViewCount"
    | "engagementCount"
    | "impressionCount",
) => {
  let total: number | null = null
  for (const row of rows) {
    const value = row[key]
    if (typeof value === "number") {
      total = (total ?? 0) + value
    }
  }
  return total
}

export class ChannelAudienceAnalyticsService {
  /**
   * Audience overview of a workspace over a time range: one account per
   * instagram/messenger inbox, with its series days padded by `null` for the
   * missing days and the period sums of every metric. Inboxes without any
   * stored point are still returned (empty series) so the UI can show the
   * "waiting for sync" state.
   */
  async getOverview(input: AudienceOverviewQuery): Promise<AudienceOverview> {
    const days = [...iterateTzDays(input.from, input.to, input.timezone)].map(
      ({ key }) => key,
    )
    const since = days[0] ?? ""
    const until = days.at(-1) ?? ""

    const inboxes = await channelAudienceRepository.listInboxes({
      workspaceId: input.workspaceId,
      channels: input.channels,
      inboxIds: input.inboxIds,
    })
    const inboxIds = inboxes.map((inbox) => inbox.id)
    const [rows, postRows] = await Promise.all([
      channelAudienceRepository.listDailyRows({
        workspaceId: input.workspaceId,
        inboxIds,
        since,
        until,
      }),
      channelAudienceRepository.sumPostEngagementByDay({
        workspaceId: input.workspaceId,
        inboxIds,
        since,
        until,
      }),
    ])

    const rowsByInbox = new Map<string, AudienceDailyRow[]>()
    for (const row of rows) {
      const bucket = rowsByInbox.get(row.inboxId) ?? []
      bucket.push(row)
      rowsByInbox.set(row.inboxId, bucket)
    }
    const postEngagementByInboxDay = new Map<string, number>()
    for (const row of postRows) {
      postEngagementByInboxDay.set(
        `${row.inboxId}|${row.day}`,
        row.postEngagementCount,
      )
    }

    const accounts: AudienceAccount[] = inboxes.map((inbox) => {
      const inboxRows = (rowsByInbox.get(inbox.id) ?? []).sort((a, b) =>
        a.day.localeCompare(b.day),
      )
      const rowsByDay = new Map(inboxRows.map((row) => [row.day, row]))
      const series: AudiencePoint[] = days.map((day) => {
        const row = rowsByDay.get(day)
        return {
          day,
          followersCount: row?.followersCount ?? null,
          followerGainCount: row?.followerGainCount ?? null,
          reachCount: row?.reachCount ?? null,
          profileViewCount: row?.profileViewCount ?? null,
          engagementCount: row?.engagementCount ?? null,
          impressionCount: row?.impressionCount ?? null,
          postEngagementCount:
            postEngagementByInboxDay.get(`${inbox.id}|${day}`) ?? null,
        }
      })

      const followerSnapshots = inboxRows
        .map((row) => row.followersCount)
        .filter((value): value is number => typeof value === "number")
      const followersDelta =
        followerSnapshots.length < 2
          ? null
          : (followerSnapshots.at(-1) ?? 0) - (followerSnapshots[0] ?? 0)

      const postEngagementCount = postRows
        .filter((row) => row.inboxId === inbox.id)
        .reduce<number | null>(
          (total, row) =>
            total === null
              ? row.postEngagementCount
              : total + row.postEngagementCount,
          null,
        )

      return {
        inboxId: inbox.id,
        channel: inbox.channel,
        name: inbox.name,
        followersCount: lastNonNull(inboxRows, "followersCount"),
        followersDelta,
        fansCount: lastNonNull(inboxRows, "fansCount"),
        followsCount: lastNonNull(inboxRows, "followsCount"),
        mediaCount: lastNonNull(inboxRows, "mediaCount"),
        followerGainCount: sumNonNull(inboxRows, "followerGainCount"),
        reachCount: sumNonNull(inboxRows, "reachCount"),
        profileViewCount: sumNonNull(inboxRows, "profileViewCount"),
        engagementCount: sumNonNull(inboxRows, "engagementCount"),
        impressionCount: sumNonNull(inboxRows, "impressionCount"),
        postEngagementCount,
        series,
      }
    })

    return { accounts }
  }
}

export const channelAudienceAnalyticsService =
  new ChannelAudienceAnalyticsService()
