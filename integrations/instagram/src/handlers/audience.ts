import {
  type AudienceHandlers,
  withMetaGraphReadErrors,
} from "@chatbotx.io/sdk"
import { getAccountAudience } from "../apis/audience"
import { mapToChannelError } from "../lib/error-mapper"
import type { InstagramAuthValue } from "../schema"

export const audienceHandlers: AudienceHandlers<InstagramAuthValue> = {
  getAudience: async ({ ctx, data }) =>
    await withMetaGraphReadErrors(
      () =>
        getAccountAudience({
          auth: ctx.auth,
          since: data.since,
          until: data.until,
        }),
      mapToChannelError,
    ),
}
