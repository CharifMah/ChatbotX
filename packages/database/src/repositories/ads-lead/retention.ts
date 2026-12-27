import { db, sql } from "../../client"

const BATCH_LOCK_TIMEOUT = "2s"
const BATCH_STATEMENT_TIMEOUT = "10s"

/**
 * Retention of lead answers: a lead older than the period keeps its ids, status, value and
 * counts, and loses the answers and the consent answers it holds. Not an erasure: no tombstone,
 * and the identity stays, so a redelivery of the lead is not mistaken for a new one.
 */
export const adsLeadRetentionRepository = {
  /**
   * Redacts the rows of one id window after `cursor` that are older than `months`, by the
   * lead's own time (received or created time when the network gave none). Idempotent.
   */
  async redactBatch(input: {
    cursor: string | null
    batchSize: number
    months: number
  }): Promise<{ lastId: string | null; scanned: number; redacted: number }> {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('lock_timeout', ${BATCH_LOCK_TIMEOUT}, true), set_config('statement_timeout', ${BATCH_STATEMENT_TIMEOUT}, true)`,
      )
      const result = await tx.execute<{
        lastId: string | null
        scanned: number
        redacted: number
      }>(sql`
        WITH scanned AS (
          SELECT "id" FROM "FacebookLeadAdsLead"
          WHERE "id" > ${input.cursor ?? "0"}::bigint
          ORDER BY "id" LIMIT ${input.batchSize}
        ),
        redacted AS (
          UPDATE "FacebookLeadAdsLead" AS lead
          SET "answers" = NULL, "consent" = NULL,
              "steps" = lead."steps" || jsonb_build_object('redactedAt', now()), "updatedAt" = now()
          FROM scanned
          WHERE lead."id" = scanned."id" AND lead."state" <> 'legacy'
            AND (lead."answers" IS NOT NULL OR lead."consent" IS NOT NULL)
            AND COALESCE(lead."submittedAt", lead."receivedAt", lead."createdAt")
                < now() - make_interval(months => ${input.months})
          RETURNING lead."id"
        )
        SELECT (SELECT max("id") FROM scanned)::text AS "lastId",
          (SELECT count(*) FROM scanned)::int AS "scanned",
          (SELECT count(*) FROM redacted)::int AS "redacted"
      `)
      const row = result.rows[0]
      return {
        lastId: row?.lastId ?? null,
        scanned: Number(row?.scanned ?? 0),
        redacted: Number(row?.redacted ?? 0),
      }
    })
  },
}
