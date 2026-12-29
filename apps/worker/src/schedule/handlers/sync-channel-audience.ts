import { channelAudienceService } from "@chatbotx.io/business"
import { syncChannelAudience } from "@chatbotx.io/channel-registry"
import { getChildLogger } from "@chatbotx.io/logger"
import {
  distributedLock,
  distributedStore,
  isLockAcquisitionError,
} from "@chatbotx.io/redis"
import { subDays } from "date-fns"
import { formatInTimeZone } from "date-fns-tz"

const LOCK_KEY = "schedule:syncChannelAudience"
const LOCK_TIMEOUT_SECONDS = 3600
const LOCK_ACQUIRE_RETRY_SECONDS = 5
const BACKFILL_DAYS = 30

const log = getChildLogger("sync-channel-audience")

/**
 * Daily job (`register-schedules.ts`). Visits every instagram/messenger inbox
 * and stores its audience: today's account counts plus 30 days of daily
 * metrics, dated in the workspace's timezone. One inbox failing (blocked
 * permissions, API down) is logged and skipped so the rest of the batch runs.
 */
export async function runSyncChannelAudience(): Promise<void> {
  const now = new Date()
  try {
    await distributedLock.runExclusive({
      key: LOCK_KEY,
      timeoutInSeconds: LOCK_TIMEOUT_SECONDS,
      retryTimeoutInSeconds: LOCK_ACQUIRE_RETRY_SECONDS,
      fn: async () => {
        const inboxes = await channelAudienceService.listInboxes()
        const timezones = new Map<string, string>()
        let synced = 0

        for (const inbox of inboxes) {
          try {
            let timezone = timezones.get(inbox.workspaceId)
            if (!timezone) {
              timezone = await channelAudienceService.workspaceTimezone(
                inbox.workspaceId,
              )
              timezones.set(inbox.workspaceId, timezone)
            }
            const until = formatInTimeZone(now, timezone, "yyyy-MM-dd")
            const since = formatInTimeZone(
              subDays(now, BACKFILL_DAYS),
              timezone,
              "yyyy-MM-dd",
            )
            const written = await syncChannelAudience({
              channel: inbox.channel,
              inboxId: inbox.id,
              since,
              until,
              workspaceId: inbox.workspaceId,
            })
            if (written) {
              synced += 1
            }
          } catch (err) {
            log.warn(
              { err, inboxId: inbox.id, workspaceId: inbox.workspaceId },
              "syncChannelAudience: inbox failed",
            )
          }
        }

        log.info(
          { inboxes: inboxes.length, synced },
          "syncChannelAudience: done",
        )
      },
    })
  } catch (err) {
    if (
      isLockAcquisitionError(err, LOCK_KEY) &&
      (await distributedStore.exists(LOCK_KEY))
    ) {
      log.warn(
        { err },
        "syncChannelAudience: skipped because another run still holds the lock",
      )
      return
    }
    throw err
  }
}
