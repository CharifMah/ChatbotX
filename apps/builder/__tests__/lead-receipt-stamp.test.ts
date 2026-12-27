// @vitest-environment node

import { beforeEach, describe, expect, test, vi } from "vitest"

const { identify, resolveBinding, enqueue, warn, IntegrationNotFoundError } =
  vi.hoisted(() => ({
    identify: vi.fn(),
    resolveBinding: vi.fn(),
    enqueue: vi.fn(),
    warn: vi.fn(),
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
  webhookRouteService: { resolveBinding },
  messageStatusBranchService: { continuesFlow: vi.fn() },
}))
vi.mock("@chatbotx.io/worker-config", () => ({
  IntegrationJobAction: {
    providerAccountEvent: "providerAccountEvent",
    messageStatus: "messageStatus",
    processLeadgen: "processLeadgen",
  },
  enqueueIntegrationJob: enqueue,
}))
vi.mock("@/lib/log", () => ({
  logger: { error: vi.fn(), warn, info: vi.fn(), debug: vi.fn() },
}))

import { addRouteScopedJob } from "@/lib/provider-account-route-scope"

const job = {
  type: "processLeadgen",
  data: {
    integrationType: "messenger",
    integrationIdentifier: "page-1",
    leadgenId: "1001",
    formId: "2001",
  },
} as never

/** The Page: connected through app-1, in a root-tenant workspace owned by owner-1. */
const rootBinding = {
  workspaceId: "ws-1",
  integrationId: "int-1",
  pageAppId: "app-1",
  workspaceOwnerId: "owner-1",
  tenantOwnerId: null,
}
const platform = { kind: "platform", appId: "app-1" } as const
const ownerRoute = (ownerId: string, appId = "app-1") =>
  ({ kind: "credentialOwner", ownerId, appId }) as const

const deliver = (
  routeScope: Parameters<typeof addRouteScopedJob>[3],
): Promise<unknown> =>
  addRouteScopedJob("processLeadgen", job, undefined, routeScope)

const enqueuedData = () =>
  (enqueue.mock.calls[0]?.[0] as { data: { receiptScope?: unknown } }).data

beforeEach(() => {
  vi.clearAllMocks()
  identify.mockResolvedValue({
    inbox: { workspaceId: "ws-1" },
    integrationRow: { id: "int-1", auth: { clientId: "app-1" } },
  })
  resolveBinding.mockResolvedValue(rootBinding)
})

describe("a lead delivery is accepted only through the route that owns its Page", () => {
  test("the platform route of the Page's app stamps what the route speaks for", async () => {
    await deliver(platform)

    expect(enqueuedData()).toMatchObject({
      leadgenId: "1001",
      receiptScope: {
        workspaceId: "ws-1",
        integrationId: "int-1",
        ownerUserId: null,
        appId: "app-1",
        routeFamily: "platform",
      },
    })
  })

  test("the credential owner of the workspace stamps its own owner id and app id", async () => {
    await deliver(ownerRoute("owner-1"))

    expect(enqueuedData()).toMatchObject({
      receiptScope: {
        ownerUserId: "owner-1",
        appId: "app-1",
        routeFamily: "credentialOwner",
      },
    })
  })

  test("a reseller's route stamps for a workspace in the reseller's tenant", async () => {
    resolveBinding.mockResolvedValue({
      ...rootBinding,
      workspaceOwnerId: "sub-account",
      tenantOwnerId: "reseller-1",
    })

    await deliver(ownerRoute("reseller-1"))

    expect(enqueuedData()).toMatchObject({
      receiptScope: {
        ownerUserId: "reseller-1",
        routeFamily: "credentialOwner",
      },
    })
  })

  test.each([
    ["another owner's route", ownerRoute("owner-2")],
    ["another app's route", ownerRoute("owner-1", "app-9")],
    [
      "the platform app with another app id",
      { kind: "platform", appId: "app-9" },
    ],
  ] as const)("%s for a Page bound elsewhere is dropped, not enqueued", async (_name, routeScope) => {
    await deliver(routeScope)

    expect(enqueue).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ integrationIdentifier: "page-1" }),
      "Lead delivery dropped: its route does not own the Page",
    )
  })

  test("the platform route stamps for a reseller tenant's workspace that uses the platform app", async () => {
    resolveBinding.mockResolvedValue({
      ...rootBinding,
      tenantOwnerId: "reseller-1",
    })

    await deliver(platform)

    expect(enqueuedData()).toMatchObject({
      receiptScope: { ownerUserId: null, routeFamily: "platform" },
    })
  })

  test("a manual-integration route is enqueued unstamped, for the worker to quarantine", async () => {
    await deliver({
      kind: "manualIntegration",
      integrationId: "int-1",
      workspaceId: "ws-1",
    })

    expect(enqueue).toHaveBeenCalledOnce()
    expect(enqueuedData().receiptScope).toBeUndefined()
  })

  test("a legacy Page that stored no app id is enqueued unstamped, never guessed", async () => {
    resolveBinding.mockResolvedValue({ ...rootBinding, pageAppId: null })

    await deliver(platform)

    expect(enqueue).toHaveBeenCalledOnce()
    expect(enqueuedData().receiptScope).toBeUndefined()
  })

  test("another owner's route to a legacy Page with no app id is dropped, never quarantined in that workspace", async () => {
    resolveBinding.mockResolvedValue({ ...rootBinding, pageAppId: null })

    await deliver(ownerRoute("owner-2"))

    expect(enqueue).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ integrationIdentifier: "page-1" }),
      "Lead delivery dropped: its route does not own the Page",
    )
  })

  test("a Page that does not resolve is enqueued unstamped; any other failure is not swallowed", async () => {
    identify.mockRejectedValueOnce(new IntegrationNotFoundError("gone"))
    await deliver(platform)
    expect(enqueuedData().receiptScope).toBeUndefined()

    identify.mockRejectedValueOnce(new Error("db down"))
    await expect(deliver(platform)).rejects.toThrow("db down")
  })
})
