import {
  type AudienceHandlers,
  withMetaGraphReadErrors,
} from "@chatbotx.io/sdk"
import { getPageAudience } from "../apis/audience"
import { mapToChannelError } from "../lib/error-mapper"
import type { MessengerAuthValue } from "../schema"

export const audienceHandlers: AudienceHandlers<MessengerAuthValue> = {
  getAudience: async ({ ctx, data }) =>
    await withMetaGraphReadErrors(
      () =>
        getPageAudience({
          auth: ctx.auth,
          since: data.since,
          until: data.until,
        }),
      mapToChannelError,
    ),
}
