import {
  bigint,
  date,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core"
import { bigintAsString, timestampConfig } from "../partials/shared"
import { inboxModel } from "./inbox"

/**
 * One row per connected channel inbox per workspace-local day: the audience
 * snapshot of the Facebook Page or Instagram account (followers, fans, follows,
 * media, reach, profile views, engagement, impressions). A metric the platform
 * did not report is NULL (unknown, not zero).
 *
 * The primary key is `(workspaceId, day, inboxId)` so the daily sync upserts
 * one row per inbox per day. `inboxId` is the only foreign key (cascade); the
 * workspace purge drains the table by `workspaceId` (`HEAVY_WORKSPACE_TABLES`)
 * before the final cascade. Not copied by templates.
 */
export const channelAudienceMetricDailyModel = pgTable(
  "ChannelAudienceMetricDaily",
  {
    workspaceId: bigintAsString().notNull(),
    // The local date, in the workspace time zone of the observation.
    day: date({ mode: "string" }).notNull(),
    inboxId: bigintAsString()
      .notNull()
      .references(() => inboxModel.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    channel: text().notNull(),
    followersCount: bigint({ mode: "number" }),
    fansCount: bigint({ mode: "number" }),
    followsCount: bigint({ mode: "number" }),
    mediaCount: bigint({ mode: "number" }),
    followerGainCount: bigint({ mode: "number" }),
    reachCount: bigint({ mode: "number" }),
    profileViewCount: bigint({ mode: "number" }),
    engagementCount: bigint({ mode: "number" }),
    impressionCount: bigint({ mode: "number" }),
    observedAt: timestamp(timestampConfig).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.day, table.inboxId] }),
    index("ChannelAudienceMetricDaily_workspaceId_inboxId_day_idx").on(
      table.workspaceId,
      table.inboxId,
      table.day,
    ),
    index("ChannelAudienceMetricDaily_inboxId_idx").on(table.inboxId),
  ],
)
