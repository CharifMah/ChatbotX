// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from "vitest"

type RouteConfig = { method: string; path: string }
type Context = {
  workspace: { id: string }
  user: { id: string }
  resHeaders: Headers
}
type Handler = (args: { context: Context; input: object }) => Promise<unknown>
type Gate = { name: string; key?: string }

const { captured, gates, permissionMiddleware } = vi.hoisted(() => {
  const gates = new Map<string, Gate[]>()
  const captured = new Map<string, { route: RouteConfig; handler: Handler }>()
  const permissionMiddleware = vi.fn((key: string) => ({
    name: "permission",
    key,
  }))
  return { captured, gates, permissionMiddleware }
})

const service = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
  update: vi.fn(),
  rotate: vi.fn(),
  revoke: vi.fn(),
  revealToken: vi.fn(),
}))
const connectable = vi.hoisted(() => ({
  resolve: vi.fn(),
  candidates: vi.fn(),
}))

vi.mock("@/orpc", () => ({
  authorizedAPI: {
    route: (route: RouteConfig) => {
      const used: Gate[] = []
      const chain = {
        input: () => chain,
        output: () => chain,
        use: (middleware: Gate) => {
          used.push(middleware)
          return chain
        },
        handler: (handler: Handler) => {
          const key = `${route.method} ${route.path}`
          captured.set(key, { route, handler })
          gates.set(key, used)
          return { handler }
        },
      }
      return chain
    },
  },
}))
vi.mock("@/middlewares/auth", () => ({
  workspaceAuthorizedMidddleware: { name: "workspace" },
  workspacePermissionMiddleware: permissionMiddleware,
}))
vi.mock("@chatbotx.io/business/connect-link-bundle", () => ({
  connectLinkBundleService: service,
}))
vi.mock("@/lib/platform-credential-owner", () => ({
  resolveOwnerForWorkspace: vi.fn(async () => "owner-1"),
}))
const origin = vi.hoisted(() => ({ resolve: vi.fn() }))
vi.mock("../src/features/connect-links/lib/connect-link-url", () => ({
  resolveConnectLinkOrigin: origin.resolve,
}))
vi.mock("../src/features/connect-links/lib/connectable-link-providers", () => ({
  resolveConnectableLinkProviders: connectable.resolve,
  resolveLinkProviderCandidates: connectable.candidates,
}))

await import("../src/features/connect-links/api/bundle-private")

const NOW = new Date("2026-12-28T10:00:00Z")
const view = (overrides: Record<string, unknown> = {}) => ({
  bundle: {
    id: "b1",
    workspaceId: "ws-1",
    name: "Spring",
    providers: ["messenger", "tiktok"],
    revision: 3,
    lastOpenedAt: null,
    expiresAt: null,
    createdAt: NOW,
    // Must never reach a response.
    issuerUserId: "u1",
    ...overrides,
  },
  status: "active",
  connectedAccountCount: 2,
})

const context = (): Context => ({
  workspace: { id: "ws-1" },
  user: { id: "user-1" },
  resHeaders: new Headers(),
})

const call = (key: string, input: object, ctx: Context = context()) => {
  const procedure = captured.get(key)
  if (!procedure) {
    throw new Error(`No procedure for ${key}`)
  }
  return procedure.handler({ context: ctx, input })
}

const BASE = "/workspaces/{workspaceId}/connect-link-bundles"
const LIST = `GET ${BASE}`
const GET = `GET ${BASE}/{id}`
const CREATE = `POST ${BASE}`
const UPDATE = `PUT ${BASE}/{id}`
const ROTATE = `POST ${BASE}/{id}/rotate`
const REVOKE = `DELETE ${BASE}/{id}`

beforeEach(() => {
  vi.clearAllMocks()
  origin.resolve.mockResolvedValue("https://app.test")
  connectable.resolve.mockResolvedValue(["messenger", "instagram"])
  connectable.candidates.mockResolvedValue({
    connectable: ["messenger", "instagram"],
    notSetUp: ["tiktok"],
  })
  service.get.mockResolvedValue(view())
})

test("every procedure needs workspace membership and the super-admin permission", () => {
  expect([...gates.keys()].sort()).toEqual(
    [LIST, GET, CREATE, UPDATE, ROTATE, REVOKE].sort(),
  )
  for (const used of gates.values()) {
    expect(used).toEqual([
      { name: "workspace" },
      { name: "permission", key: "superAdmin" },
    ])
  }
})

describe("create", () => {
  beforeEach(() => {
    service.create.mockResolvedValue({ view: view(), token: "cbx_clb_secret" })
  })

  test("starts with every connectable channel, records the signed-in user and returns the url once", async () => {
    const ctx = context()
    const result = await call(
      CREATE,
      { workspaceId: "ws-1", name: "Spring" },
      ctx,
    )

    expect(service.create).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      name: "Spring",
      providers: ["messenger", "instagram"],
      eligibleProviders: ["messenger", "instagram"],
      expiresInDays: null,
      issuerUserId: "user-1",
    })
    expect(result).toMatchObject({
      id: "b1",
      url: "https://app.test/connect-link/cbx_clb_secret",
      connectableProviders: ["messenger", "instagram"],
      notSetUpProviders: ["tiktok"],
    })
    expect(JSON.stringify(result)).not.toContain("issuer")
    expect(ctx.resHeaders.get("Cache-Control")).toBe("no-store")
  })

  test("a workspace with nothing connectable gets the typed error and no link", async () => {
    connectable.candidates.mockResolvedValue({
      connectable: [],
      notSetUp: ["tiktok"],
    })
    await expect(call(CREATE, { workspaceId: "ws-1" })).rejects.toMatchObject({
      code: "connectLinkNoChannelAvailable",
    })
    expect(service.create).not.toHaveBeenCalled()
  })
})

describe("get", () => {
  test("returns the url and the channels that can be ticked", async () => {
    service.revealToken.mockResolvedValue("cbx_clb_secret")
    const ctx = context()
    const result = await call(GET, { workspaceId: "ws-1", id: "b1" }, ctx)

    expect(service.get).toHaveBeenCalledWith({ id: "b1", workspaceId: "ws-1" })
    expect(result).toMatchObject({
      url: "https://app.test/connect-link/cbx_clb_secret",
      connectableProviders: ["messenger", "instagram"],
      notSetUpProviders: ["tiktok"],
      unavailableProviders: ["tiktok"],
    })
    expect(ctx.resHeaders.get("Cache-Control")).toBe("no-store")
  })

  test("a link that is off or expired has no url", async () => {
    service.revealToken.mockResolvedValue(null)
    expect(await call(GET, { workspaceId: "ws-1", id: "b1" })).toMatchObject({
      url: null,
    })
  })
})

describe("list", () => {
  test("passes the cursor and returns no url", async () => {
    service.list.mockResolvedValue({ data: [view()], nextCursor: "c2" })
    const result = await call(LIST, {
      workspaceId: "ws-1",
      limit: 10,
      cursor: "c1",
    })

    expect(service.list).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      cursor: "c1",
      limit: 10,
    })
    expect(result).toMatchObject({ nextCursor: "c2" })
    expect(JSON.stringify(result)).not.toContain("url")
  })
})

describe("update, rotate and turn off", () => {
  test("update sends the revision the person saw and the channels the workspace offers now", async () => {
    service.update.mockResolvedValue(view())
    await call(UPDATE, {
      workspaceId: "ws-1",
      id: "b1",
      providers: ["messenger"],
      expectedRevision: 3,
    })
    expect(service.update).toHaveBeenCalledWith({
      id: "b1",
      workspaceId: "ws-1",
      expectedRevision: 3,
      name: undefined,
      providers: ["messenger"],
      eligibleProviders: ["messenger", "instagram"],
    })
  })

  test("a stale revision surfaces as the service's typed conflict", async () => {
    service.update.mockRejectedValue(
      Object.assign(new Error("stale"), { code: "connectLinkBundleStale" }),
    )
    await expect(
      call(UPDATE, {
        workspaceId: "ws-1",
        id: "b1",
        name: "x",
        expectedRevision: 1,
      }),
    ).rejects.toMatchObject({ code: "connectLinkBundleStale" })
  })

  test("rotate returns the new url once, no-store", async () => {
    service.rotate.mockResolvedValue({ view: view(), token: "cbx_clb_new" })
    const ctx = context()
    const result = await call(
      ROTATE,
      { workspaceId: "ws-1", id: "b1", expectedRevision: 3 },
      ctx,
    )
    expect(service.rotate).toHaveBeenCalledWith({
      id: "b1",
      workspaceId: "ws-1",
      expectedRevision: 3,
    })
    expect(result).toMatchObject({
      url: "https://app.test/connect-link/cbx_clb_new",
    })
    expect(ctx.resHeaders.get("Cache-Control")).toBe("no-store")
  })

  test.each([
    ["rotate", ROTATE, "rotate", { expectedRevision: 3 }],
    ["turn off", REVOKE, "revoke", {}],
  ])("%s reads what its response needs before it mutates: a failed lookup changes nothing", async (_name, key, method, extra) => {
    connectable.candidates.mockRejectedValue(new Error("redis down"))
    connectable.resolve.mockRejectedValue(new Error("redis down"))

    await expect(
      call(key, { workspaceId: "ws-1", id: "b1", ...extra }),
    ).rejects.toThrow("redis down")

    expect(service[method as "rotate" | "revoke"]).not.toHaveBeenCalled()
  })

  test("a failing owner or origin lookup stops create and rotate before anything changes", async () => {
    origin.resolve.mockRejectedValue(new Error("tenant lookup failed"))

    await expect(call(CREATE, { workspaceId: "ws-1" })).rejects.toThrow(
      "tenant lookup failed",
    )
    await expect(
      call(ROTATE, { workspaceId: "ws-1", id: "b1", expectedRevision: 3 }),
    ).rejects.toThrow("tenant lookup failed")
    expect(service.create).not.toHaveBeenCalled()
    expect(service.rotate).not.toHaveBeenCalled()
  })

  test("turn off revokes through the service", async () => {
    service.revoke.mockResolvedValue({ ...view(), status: "turned_off" })
    expect(await call(REVOKE, { workspaceId: "ws-1", id: "b1" })).toMatchObject(
      { status: "turned_off" },
    )
    expect(service.revoke).toHaveBeenCalledWith({
      id: "b1",
      workspaceId: "ws-1",
    })
  })
})
