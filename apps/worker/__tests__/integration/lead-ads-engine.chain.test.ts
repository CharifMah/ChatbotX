import { facebookLeadAdsLeadService } from "@chatbotx.io/business"
import { buildLeadReceiptScope } from "@chatbotx.io/business/ads-lead/receipt-scope"
import { db, sql } from "@chatbotx.io/database/client"
import { facebookLeadAdsAutomationModel } from "@chatbotx.io/database/schema"
import { createId } from "@chatbotx.io/utils"
import type { IntegrationJobProcessLeadgen } from "@chatbotx.io/worker-config"
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest"
import {
  assertThrowawayDatabase,
  closeDatabase,
  hasThrowawayDatabase,
} from "./support/real-database"
import {
  numericId,
  seedContact,
  seedMessengerChannel,
  seedWorkspace,
  uniq,
} from "./support/seed"

// Only the outbound Graph calls are stubbed; the receipt, the claim, the contact path, the
// mapping and every write run for real on the throwaway database.
const graph = vi.hoisted(() => ({
  getLead: vi.fn(),
  getLeadgenFormName: vi.fn(),
  getLeadAdAttribution: vi.fn(),
}))
vi.mock("@chatbotx.io/integration-messenger/apis/leadgen", () => ({
  getLead: graph.getLead,
  getLeadgenFormName: graph.getLeadgenFormName,
  getLeadAdAttribution: graph.getLeadAdAttribution,
}))

const leadResponse = (psid: string | null, email = "ada@example.test") => ({
  id: "lead",
  created_time: "2026-10-23T08:00:00+0000",
  field_data: [
    ...(psid
      ? [
          {
            name: "inbox_url",
            values: [`https://business.facebook.com/latest/${psid}?nav=1`],
          },
        ]
      : []),
    { name: "full_name", values: ["Ada Lead"] },
    { name: "email", values: [email] },
  ],
})

type World = Awaited<ReturnType<typeof buildWorld>>

const buildWorld = async () => {
  const { workspace, owner } = await seedWorkspace()
  const pageId = numericId()
  const channel = await seedMessengerChannel(workspace.id, pageId)
  const integration = await db.query.integrationMessengerModel.findFirst({
    where: { pageId },
  })
  const psid = numericId()
  const contact = await seedContact({
    workspaceId: workspace.id,
    inboxId: channel.inboxId,
    channel: "messenger",
    sourceId: psid,
    firstName: "Ada",
  })
  return {
    workspaceId: workspace.id,
    ownerUserId: owner.id,
    integrationId: integration?.id ?? "",
    inboxId: channel.inboxId,
    pageId,
    psid,
    contact,
  }
}

const stamped = (
  world: World,
  leadgenId: string,
  appId = "e2e-app",
): IntegrationJobProcessLeadgen["data"] => ({
  integrationType: "messenger",
  integrationIdentifier: world.pageId,
  leadgenId,
  formId: "8001",
  receiptScope: buildLeadReceiptScope(
    { workspaceId: world.workspaceId, integrationId: world.integrationId },
    { ownerUserId: null, appId },
    "platform",
  ),
})

const seedAutomation = async (
  world: World,
  fieldMapping: { key: string; label: string; type: string; target: string }[],
) => {
  const id = createId()
  await db.insert(facebookLeadAdsAutomationModel).values({
    id,
    name: uniq("automation"),
    workspaceId: world.workspaceId,
    pageId: world.pageId,
    pageName: "Page",
    formId: "8001",
    formName: "Form",
    fieldMapping,
  })
  return id
}

const setMode = (mode: "legacy" | "receipts") =>
  db.execute(
    sql`UPDATE "AdsLeadRollout" SET "mode" = ${mode}, "quietUntil" = NULL WHERE "id" = 1`,
  )

const leadOf = async (leadgenId: string) =>
  (
    await db.query.facebookLeadAdsLeadModel.findMany({
      where: { leadgenId },
    })
  )[0]

const counterOf = async (id: string) =>
  (await db.query.facebookLeadAdsAutomationModel.findFirst({ where: { id } }))
    ?.leadsHandledCount

const rowsOf = async (text: ReturnType<typeof sql>) =>
  (await db.execute<Record<string, unknown>>(text)).rows

describe.skipIf(!hasThrowawayDatabase())(
  "Lead receipts: accepted, leased, processed, retried, arbitrated",
  () => {
    beforeAll(async () => {
      await assertThrowawayDatabase()
      // Receipts the other suites of this database left behind are not this suite's to process.
      await db.execute(
        sql`DELETE FROM "FacebookLeadAdsLead" WHERE "state" IN ('received', 'processing', 'partial', 'failed')`,
      )
    })
    afterAll(async () => {
      await setMode("legacy")
      await closeDatabase()
    })
    beforeEach(async () => {
      graph.getLead.mockReset()
      graph.getLeadgenFormName.mockReset()
      graph.getLeadAdAttribution.mockReset()
      graph.getLeadAdAttribution.mockRejectedValue(new Error("graph #100"))
      await setMode("receipts")
    })

    const accept = async (world: World, leadgenId: string) => {
      const { acceptLeadgenReceipt } = await import(
        "../../src/integration/handlers/lead-ads/receipt"
      )
      await acceptLeadgenReceipt(stamped(world, leadgenId))
      const [row] = await rowsOf(
        sql`SELECT "id"::text AS "id" FROM "FacebookLeadAdsLead" WHERE "leadgenId" = ${leadgenId} AND "state" <> 'legacy'`,
      )
      if (!row) {
        throw new Error("no receipt stored")
      }
      return row.id as string
    }

    const process = async (id: string) => {
      const { processReceipt } = await import(
        "../../src/integration/handlers/lead-ads/receipt-processor"
      )
      await processReceipt(id)
    }

    const makeDue = (id: string) =>
      db.execute(
        sql`UPDATE "FacebookLeadAdsLead" SET "nextAttemptAt" = now() - interval '1 second' WHERE "id" = ${id}::bigint`,
      )

    test("a receipt becomes a ready lead: answers, existing contact, identity, mapping, counter once, event stored", async () => {
      const world = await buildWorld()
      const automationId = await seedAutomation(world, [
        { key: "email", label: "Email", type: "EMAIL", target: "email" },
      ])
      graph.getLead.mockResolvedValue(leadResponse(world.psid))
      const id = await accept(world, "9001")

      await process(id)
      await process(id)

      const row = await leadOf("9001")
      expect(row).toMatchObject({
        state: "ready",
        contactId: world.contact.contactId,
        matchedAutomationId: automationId,
        automationId: null,
        formName: "Form",
        engineProtocol: 2,
      })
      expect(row?.submittedAt).toBeTruthy()
      expect(row?.answers).toEqual(leadResponse(world.psid).field_data)
      expect(row?.processingToken).toBeNull()
      expect(await counterOf(automationId)).toBe(1)
      expect(graph.getLead).toHaveBeenCalledTimes(1)
      expect(
        await rowsOf(sql`
          SELECT 1 FROM "AdsLeadIdentity" WHERE "leadgenId" = '9001' AND "contactId" = ${world.contact.contactId}::bigint
        `),
      ).toHaveLength(1)
      expect(
        await rowsOf(
          sql`SELECT 1 FROM "AdsLeadMappingOp" WHERE "leadId" = ${id}::bigint AND "fieldKey" = 'email'`,
        ),
      ).toHaveLength(1)
      const events = await rowsOf(
        sql`SELECT "kind", "dispatchedAt" FROM "AdsLeadEvent" WHERE "leadId" = ${id}::bigint`,
      )
      expect(events).toEqual([{ kind: "received", dispatchedAt: null }])
    })

    test("a lead of a new person creates the contact and links it atomically; a lead with no PSID is kept without a contact", async () => {
      const world = await buildWorld()
      await seedAutomation(world, [])
      const newPsid = numericId()
      graph.getLead.mockResolvedValueOnce(leadResponse(newPsid))
      graph.getLead.mockResolvedValueOnce(leadResponse(null))
      const created = await accept(world, "9002")
      const noPsid = await accept(world, "9003")

      await process(created)
      await process(noPsid)

      const createdRow = await leadOf("9002")
      expect(createdRow?.state).toBe("ready")
      expect(createdRow?.contactId).toBeTruthy()
      expect(createdRow?.contactId).not.toBe(world.contact.contactId)
      expect(
        await rowsOf(sql`
          SELECT 1 FROM "AdsLeadIdentity" WHERE "leadgenId" = '9002' AND "contactId" = ${createdRow?.contactId}::bigint
        `),
      ).toHaveLength(1)
      expect(await leadOf("9003")).toMatchObject({
        state: "ready",
        contactId: null,
      })
    })

    test("a failed fetch keeps the row retryable (never deleted), and the retry stores exactly one lead", async () => {
      const world = await buildWorld()
      const automationId = await seedAutomation(world, [])
      graph.getLead.mockRejectedValueOnce(
        Object.assign(new Error("graph 500"), { code: 2 }),
      )
      graph.getLead.mockResolvedValue(leadResponse(world.psid))
      const id = await accept(world, "9004")

      await process(id)

      expect(await leadOf("9004")).toMatchObject({
        state: "failed",
        failureClass: "retryable",
        failureReason: "graph:2",
      })
      expect(await counterOf(automationId)).toBe(0)

      await makeDue(id)
      await process(id)

      expect(await leadOf("9004")).toMatchObject({
        state: "ready",
        failureClass: null,
      })
      expect(await counterOf(automationId)).toBe(1)
    })

    test("a field that cannot be applied leaves the lead partial, names it, and a retry applies only what is missing", async () => {
      const world = await buildWorld()
      const automationId = await seedAutomation(world, [
        { key: "email", label: "Email", type: "EMAIL", target: "email" },
        {
          key: "salary",
          label: "Salary",
          type: "CUSTOM",
          target: "no-such-field",
        },
      ])
      graph.getLead.mockResolvedValue({
        ...leadResponse(world.psid),
        field_data: [
          ...leadResponse(world.psid).field_data,
          { name: "salary", values: ["10"] },
        ],
      })
      const id = await accept(world, "9005")

      await process(id)

      expect(await leadOf("9005")).toMatchObject({
        state: "partial",
        failureReason: "mapping:salary",
      })
      expect(await counterOf(automationId)).toBe(0)
      // The applied field stays reserved, the failed one was given back.
      const ops = await rowsOf(
        sql`SELECT "fieldKey" FROM "AdsLeadMappingOp" WHERE "leadId" = ${id}::bigint`,
      )
      expect(ops).toEqual([{ fieldKey: "email" }])

      await db.execute(sql`
        UPDATE "FacebookLeadAdsAutomation" SET "fieldMapping" = '[{"key":"email","label":"Email","type":"EMAIL","target":"email"}]'::jsonb
        WHERE "id" = ${automationId}::bigint
      `)
      await makeDue(id)
      await process(id)

      expect(await leadOf("9005")).toMatchObject({
        state: "ready",
        failureReason: null,
      })
      expect(await counterOf(automationId)).toBe(1)
    })

    test("a field that can never be applied is given up on after many failed mappings, the lead kept ready with the reason", async () => {
      const world = await buildWorld()
      const automationId = await seedAutomation(world, [
        {
          key: "salary",
          label: "Salary",
          type: "CUSTOM",
          target: "no-such-field",
        },
      ])
      graph.getLead.mockResolvedValue({
        ...leadResponse(world.psid),
        field_data: [
          ...leadResponse(world.psid).field_data,
          { name: "salary", values: ["10"] },
        ],
      })
      const id = await accept(world, "9011")
      await db.execute(
        sql`UPDATE "FacebookLeadAdsLead" SET "steps" = '{"mappingFailures":19}'::jsonb WHERE "id" = ${id}::bigint`,
      )

      await process(id)

      expect(await leadOf("9011")).toMatchObject({
        state: "ready",
        failureReason: "mapping:salary",
      })
      expect(await counterOf(automationId)).toBe(1)
    })

    test("a delivery stamped by a route that is not this Page's is ended without a fetch", async () => {
      const world = await buildWorld()
      const { acceptLeadgenReceipt } = await import(
        "../../src/integration/handlers/lead-ads/receipt"
      )
      await acceptLeadgenReceipt(stamped(world, "9006"))
      const id = (await leadOf("9006"))?.id as string
      // The Page was rebound to another app after the receipt was stored.
      await db.execute(sql`
        UPDATE "FacebookLeadAdsLead"
        SET "route" = jsonb_set("route", '{receiptScope,appId}', '"other-app"')
        WHERE "id" = ${id}::bigint
      `)

      await process(id)

      expect(await leadOf("9006")).toMatchObject({
        state: "failed",
        failureClass: "permanent",
        failureReason: "rebound",
      })
      expect(graph.getLead).not.toHaveBeenCalled()
    })

    test("a lead erased while it waited is scrubbed at the claim, with no fetch and no contact", async () => {
      const world = await buildWorld()
      await seedAutomation(world, [])
      const id = await accept(world, "9007")
      await db.execute(sql`
        INSERT INTO "AdsLeadErasure" ("workspaceId", "network", "leadgenId") VALUES (${world.workspaceId}::bigint, 'meta', '9007')
      `)

      await process(id)

      expect(await leadOf("9007")).toMatchObject({
        answers: null,
        contactId: null,
      })
      expect((await leadOf("9007"))?.erasedAt).toBeTruthy()
      expect(graph.getLead).not.toHaveBeenCalled()
    })

    test("a flip with a first-processor attempt in flight: the receipt waits, then is a duplicate once the attempt finishes", async () => {
      const world = await buildWorld()
      const automationId = await seedAutomation(world, [])
      await setMode("legacy")
      const claim = await facebookLeadAdsLeadService.claim({
        automationId,
        workspaceId: world.workspaceId,
        leadgenId: "9008",
        formId: "8001",
        route: {
          integrationType: "messenger",
          integrationIdentifier: world.pageId,
          pageId: world.pageId,
          formId: "8001",
        },
      })
      await setMode("receipts")
      const id = await accept(world, "9008")

      await process(id)
      expect(
        await rowsOf(
          sql`SELECT "state" FROM "FacebookLeadAdsLead" WHERE "id" = ${id}::bigint`,
        ),
      ).toEqual([{ state: "received" }])

      await facebookLeadAdsLeadService.markAttemptDone({
        id: (claim as { id: string }).id,
      })
      await makeDue(id)
      await process(id)

      expect(
        await rowsOf(
          sql`SELECT "state", "duplicateOf"::text AS "duplicateOf" FROM "FacebookLeadAdsLead" WHERE "id" = ${id}::bigint`,
        ),
      ).toEqual([{ state: "ready", duplicateOf: (claim as { id: string }).id }])
      expect(graph.getLead).not.toHaveBeenCalled()
    })

    test("the scanner takes due receipts only, in either mode, and does nothing while the engine is switched off", async () => {
      const world = await buildWorld()
      await seedAutomation(world, [])
      graph.getLead.mockResolvedValue(leadResponse(world.psid))
      const { runAdsLeadReceiptScan } = await import(
        "../../src/integration/handlers/lead-ads/receipt-scanner"
      )
      const due = await accept(world, "9009")
      const future = await accept(world, "9010")
      await makeDue(due)
      await db.execute(
        sql`UPDATE "FacebookLeadAdsLead" SET "nextAttemptAt" = now() + interval '1 hour' WHERE "id" = ${future}::bigint`,
      )

      vi.stubEnv("ADS_LEADS_DISABLED", "true")
      await expect(runAdsLeadReceiptScan()).resolves.toEqual({ processed: 0 })
      vi.unstubAllEnvs()
      expect((await leadOf("9009"))?.state).toBe("received")

      await setMode("legacy")
      await expect(runAdsLeadReceiptScan()).resolves.toMatchObject({
        processed: expect.any(Number),
      })

      expect((await leadOf("9009"))?.state).toBe("ready")
      expect((await leadOf("9010"))?.state).toBe("received")
    })
  },
)
