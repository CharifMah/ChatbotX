import { parseEnvBool } from "@chatbotx.io/utils/env"
import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

/**
 * Emergency off switch of the lead workspace backfill, on by default. Set to false, the
 * scheduled job does nothing; the rest of the lead engine is unaffected.
 */
export const adsLeadsEnv = () =>
  createEnv({
    server: {
      ADS_LEADS_BACKFILL_ENABLED: z.stringbool().default(true),
    },
    runtimeEnv: process.env,
    skipValidation: process.env.SKIP_ENV_CHECK === "true",
  })

/**
 * With SKIP_ENV_CHECK=true the zod default is skipped: the value is then
 * undefined (unset, so on) or the raw text (`parseEnvBool`).
 */
export const isAdsLeadBackfillEnabled = (): boolean => {
  const value: unknown = adsLeadsEnv().ADS_LEADS_BACKFILL_ENABLED
  return value === undefined || parseEnvBool(value)
}
