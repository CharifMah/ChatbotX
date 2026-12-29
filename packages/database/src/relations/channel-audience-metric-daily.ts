import { defineRelationsPart } from "drizzle-orm"
// biome-ignore lint/performance/noNamespaceImport: drizzle schema
import * as schema from "../schema"

export const channelAudienceMetricDailyRelations = defineRelationsPart(
  schema,
  (r) => ({
    channelAudienceMetricDailyModel: {
      inbox: r.one.inboxModel({
        from: r.channelAudienceMetricDailyModel.inboxId,
        to: r.inboxModel.id,
      }),
    },
  }),
)
