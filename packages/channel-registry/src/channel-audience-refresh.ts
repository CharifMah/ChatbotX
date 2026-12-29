import { channelAudienceService } from "@chatbotx.io/business"
import { getChildLogger } from "@chatbotx.io/logger"
import { resolveIntegrationContextFromContactInbox } from "./registry"

const logger = getChildLogger("channel-audience-refresh")

/**
 * Reads the audience of one inbox from its channel and stores it: account
 * counts for today plus the daily series over the inclusive `since`–`until`
 * range. `true` when something was written. A channel without an audience
 * handler, or any failure (permissions, API unavailable), is logged and reads
 * as `false`: one failing inbox never stops the daily sync.
 */
export async function syncChannelAudience(input: {
  channel: string
  inboxId: string
  since: string
  until: string
  workspaceId: string
}): Promise<boolean> {
  const { channel, inboxId, since, until, workspaceId } = input
  try {
    const { ctx, integration } =
      await resolveIntegrationContextFromContactInbox({
        contactInbox: { channel, inboxId },
        workspaceId,
      })
    if (!integration.hasChannelHandler("audience", "getAudience")) {
      return false
    }
    const snapshot = await integration.runChannelHandler(
      "audience",
      "getAudience",
      { ctx, data: { since, until } },
    )
    return await channelAudienceService.recordSnapshot({
      channel,
      inboxId,
      snapshot,
      workspaceId,
    })
  } catch (err) {
    logger.warn(
      { channel, err, inboxId, workspaceId },
      "channel-audience: syncing an inbox failed",
    )
    return false
  }
}
