import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const insertBuilder = {
    values: vi.fn(() => insertBuilder),
    onConflictDoNothing: vi.fn(() => insertBuilder),
    returning: vi.fn(async () => [{ id: "claim-1" }]),
  }
  const updateBuilder = {
    set: vi.fn(() => updateBuilder),
    where: vi.fn(async () => undefined),
  }
  return {
    insertBuilder,
    updateBuilder,
    findFirst: vi.fn(),
    insert: vi.fn(() => insertBuilder),
    update: vi.fn(() => updateBuilder),
  }
})

vi.mock("@chatbotx.io/database/client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@chatbotx.io/database/client")>()
  return {
    ...actual,
    db: {
      query: { facebookLeadAdsLeadModel: { findFirst: mocks.findFirst } },
      insert: mocks.insert,
      update: mocks.update,
    },
  }
})

vi.mock("@chatbotx.io/redis", () => ({
  withCache: vi.fn((callback) => callback),
  invalidateCacheByTags: vi.fn(async () => undefined),
  createRedisConnection: vi.fn(() => ({ on: vi.fn() })),
}))

const { findWorkspace, findTenant } = vi.hoisted(() => ({
  findWorkspace: vi.fn(),
  findTenant: vi.fn(),
}))
vi.mock("../src/workspace/service", () => ({
  workspaceService: { find: findWorkspace },
}))
vi.mock("../src/enterprise/tenant/service", () => ({
  tenantService: { findById: findTenant },
}))

vi.mock("../src/audit/dispatcher", () => ({
  dispatchAuditRecord: vi.fn(),
}))

const { facebookLeadAdsLeadService } = await import(
  "../src/facebook-lead-ads-automation/service"
)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.insertBuilder.returning.mockResolvedValue([{ id: "claim-1" }])
})

describe("facebookLeadAdsLeadService.setFormName", () => {
  test("updates only the form name of the claimed lead", async () => {
    await facebookLeadAdsLeadService.setFormName({
      id: "claim-1",
      formName: "Winter promo",
    })

    expect(mocks.updateBuilder.set).toHaveBeenCalledWith({
      formName: "Winter promo",
    })
  })
})

describe("facebookLeadAdsLeadService.findLatestByContact", () => {
  test("reads the newest lead of the contact, scoped to the workspace", async () => {
    mocks.findFirst.mockResolvedValue({
      leadgenId: "lead-9",
      formId: "form-3",
      formName: null,
      adgroupId: null,
    })

    const lead = await facebookLeadAdsLeadService.findLatestByContact({
      workspaceId: "ws-1",
      contactId: "contact-1",
    })

    expect(lead).toEqual({
      leadgenId: "lead-9",
      formId: "form-3",
      formName: null,
      adgroupId: null,
    })
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: {
        contactId: "contact-1",
        network: "meta",
        OR: [
          { workspaceId: "ws-1" },
          {
            workspaceId: { isNull: true },
            automation: { workspaceId: "ws-1" },
          },
        ],
      },
      orderBy: { createdAt: "desc" },
      columns: {
        leadgenId: true,
        formId: true,
        formName: true,
        adgroupId: true,
        adId: true,
        adName: true,
        adsetId: true,
        adsetName: true,
        campaignId: true,
        campaignName: true,
        createdAt: true,
      },
    })
  })

  test("returns undefined when the contact has no lead", async () => {
    mocks.findFirst.mockResolvedValue(undefined)

    await expect(
      facebookLeadAdsLeadService.findLatestByContact({
        workspaceId: "ws-1",
        contactId: "contact-1",
      }),
    ).resolves.toBeUndefined()
  })
})

describe("resolveLeadBinding", () => {
  const page = {
    workspaceId: "ws-1",
    integrationId: "int-1",
    auth: { clientId: "app-1" },
  }

  test("a root-tenant workspace has no tenant owner and carries the Page's app id", async () => {
    findWorkspace.mockResolvedValue({ ownerId: "owner-1", tenantId: "1" })

    await expect(
      facebookLeadAdsLeadService.resolveLeadBinding(page),
    ).resolves.toEqual({
      workspaceId: "ws-1",
      integrationId: "int-1",
      pageAppId: "app-1",
      workspaceOwnerId: "owner-1",
      tenantOwnerId: null,
    })
    expect(findTenant).not.toHaveBeenCalled()
  })

  test("a reseller tenant's workspace carries the tenant owner; a legacy Page has no app id", async () => {
    findWorkspace.mockResolvedValue({ ownerId: "sub-1", tenantId: "7" })
    findTenant.mockResolvedValue({ ownerId: "reseller-1" })

    await expect(
      facebookLeadAdsLeadService.resolveLeadBinding({ ...page, auth: {} }),
    ).resolves.toMatchObject({
      pageAppId: null,
      workspaceOwnerId: "sub-1",
      tenantOwnerId: "reseller-1",
    })
  })

  test("a workspace that is gone has no binding", async () => {
    findWorkspace.mockResolvedValue(undefined)

    await expect(
      facebookLeadAdsLeadService.resolveLeadBinding(page),
    ).resolves.toBeNull()
  })
})
