// @vitest-environment node

import { beforeEach, describe, expect, test, vi } from "vitest"

const { identify, findOwner, IntegrationNotFoundError } = vi.hoisted(() => ({
  identify: vi.fn(),
  findOwner: vi.fn(),
  IntegrationNotFoundError: class extends Error {},
}))

vi.mock("@chatbotx.io/channel-registry/errors", () => ({
  IntegrationNotFoundError,
}))
vi.mock("@chatbotx.io/channel-registry/registry", () => ({
  integrationService: {
    identifyInboxAndIntegrationAuthFromIdentifier: identify,
  },
}))
vi.mock("@chatbotx.io/business", () => ({
  workspaceMemberService: { findOwnerUserIdByWorkspaceId: findOwner },
}))

import { stampLeadgenReceipt } from "@/lib/lead-receipt-stamp"

const job = {
  type: "processLeadgen",
  data: {
    integrationType: "messenger",
    integrationIdentifier: "page-1",
    leadgenId: "lead-1",
    formId: "form-1",
  },
} as never

beforeEach(() => {
  vi.clearAllMocks()
  identify.mockResolvedValue({
    inbox: { workspaceId: "ws-1" },
    integrationRow: { id: "int-1", auth: { clientId: "app-1" } },
  })
  findOwner.mockResolvedValue("owner-1")
})

describe("stampLeadgenReceipt", () => {
  test("stamps the Page's current binding and the accepting route family", async () => {
    const stamped = (await stampLeadgenReceipt(job, {
      kind: "platform",
      appId: "app-1",
    })) as { data: { receiptScope: unknown; leadgenId: string } }

    expect(stamped.data.leadgenId).toBe("lead-1")
    expect(stamped.data.receiptScope).toMatchObject({
      workspaceId: "ws-1",
      integrationId: "int-1",
      ownerUserId: "owner-1",
      appId: "app-1",
      routeFamily: "platform",
    })
  })

  test("a route without a scope is stamped as unscoped", async () => {
    const stamped = (await stampLeadgenReceipt(job, undefined)) as {
      data: { receiptScope: { routeFamily: string } }
    }

    expect(stamped.data.receiptScope.routeFamily).toBe("unscoped")
  })

  test("a Page that does not resolve, or has no owner, is enqueued unstamped", async () => {
    identify.mockRejectedValueOnce(new IntegrationNotFoundError("gone"))
    await expect(stampLeadgenReceipt(job, undefined)).resolves.toBe(job)

    findOwner.mockResolvedValueOnce(undefined)
    await expect(stampLeadgenReceipt(job, undefined)).resolves.toBe(job)
  })

  test("any other failure is not swallowed", async () => {
    identify.mockRejectedValueOnce(new Error("db down"))

    await expect(stampLeadgenReceipt(job, undefined)).rejects.toThrow("db down")
  })
})
