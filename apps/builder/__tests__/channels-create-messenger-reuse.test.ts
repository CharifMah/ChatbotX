// @vitest-environment node

import type * as ChatbotxUtilsModule from "@chatbotx.io/utils"
import { beforeEach, describe, expect, test, vi } from "vitest"

const {
  mockConnectSessionCancel,
  mockConnectSessionFind,
  mockLoggerError,
  mockLoggerWarn,
  mockFailSession,
  mockFindWorkspaceById,
  mockGetCurrentUserId,
  mockRedirect,
  mockRequireWorkspacePermission,
  mockResolveOAuthCredential,
  mockStartSession,
  mockTryReuseAuthorization,
  mockUpdateReturnUrl,
  mockWorkspaceCreate,
  mockEnsureConnectTargetForOwner,
} = vi.hoisted(() => ({
  mockConnectSessionCancel: vi.fn(),
  mockConnectSessionFind: vi.fn(),
  mockLoggerError: vi.fn(),
  mockLoggerWarn: vi.fn(),
  mockFailSession: vi.fn(),
  mockFindWorkspaceById: vi.fn(async () => ({
    id: "ws-1",
    ownerId: "owner-1",
  })),
  mockGetCurrentUserId: vi.fn(async () => "user-1"),
  mockRedirect: vi.fn((path: string) => {
    const error = new Error(`redirect:${path}`)
    Object.assign(error, { digest: `NEXT_REDIRECT;replace;${path};307;` })
    throw error
  }),
  mockRequireWorkspacePermission: vi.fn(async () => undefined),
  mockResolveOAuthCredential: vi.fn(),
  mockStartSession: vi.fn(),
  mockTryReuseAuthorization: vi.fn(),
  mockUpdateReturnUrl: vi.fn(),
  mockWorkspaceCreate: vi.fn(async (_args?: unknown) => ({
    id: "ws-new",
    ownerId: "user-1",
  })),
  mockEnsureConnectTargetForOwner: vi.fn(),
}))

vi.mock("@/lib/tenant/request-tenant", () => ({
  resolveRequestTenantId: vi.fn(async () => "1"),
}))

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found")
  }),
  redirect: mockRedirect,
  unstable_rethrow: (error: unknown) => {
    if (
      error instanceof Error &&
      "digest" in error &&
      typeof error.digest === "string" &&
      error.digest.startsWith("NEXT_REDIRECT")
    ) {
      throw error
    }
  },
}))

// The mock request objects below only carry `nextUrl`, not the real
// `url`/`headers` a NextRequest would have — resolve the public URL (used
// to pin the connect session's `originHost`) straight from `nextUrl`.
vi.mock("@chatbotx.io/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof ChatbotxUtilsModule>()
  return {
    ...actual,
    getPublicUrlFromRequest: (request: { nextUrl: URL }) => request.nextUrl,
  }
})

vi.mock("@chatbotx.io/business", () => ({
  workspaceService: {
    findById: mockFindWorkspaceById,
    create: mockWorkspaceCreate,
    ensureConnectTargetForOwner: mockEnsureConnectTargetForOwner,
  },
}))

vi.mock("@chatbotx.io/business/connect-session", () => ({
  connectSessionService: {
    cancel: mockConnectSessionCancel,
    findByIdForWorkspace: mockConnectSessionFind,
    updateReturnUrl: mockUpdateReturnUrl,
  },
}))

const reuseCapability = {
  signInProviderId: "facebook",
  checkAccessToken: vi.fn(),
  buildAuth: vi.fn(),
}

vi.mock("@chatbotx.io/connections", () => ({
  // Messenger declares the capability, Instagram-via-Facebook does not in this fixture.
  CONNECTION_REGISTRY: {
    messenger: { provider: { reuseAuthorization: reuseCapability } },
    instagram: { provider: {} },
  },
  connectionService: {
    startSession: mockStartSession,
  },
  // `startChannelConnect`'s error paths call `failSession` — unused by these
  // happy/plan-limit-only tests, but the module must export it.
  failSession: mockFailSession,
}))

vi.mock("@/features/connections/lib/resolve-connect-credential", () => ({
  resolveOAuthCredential: mockResolveOAuthCredential,
}))

vi.mock("@/lib/platform-credential-owner", () => ({
  resolvePlatformOwnerId: vi.fn(async () => "owner-1"),
}))

vi.mock("@/lib/auth/require-workspace-permission", () => ({
  requireWorkspacePermission: mockRequireWorkspacePermission,
}))

vi.mock("@/lib/auth/utils", () => ({
  getCurrentUserId: mockGetCurrentUserId,
}))

vi.mock("@/features/channel-connect/lib/reuse-authorization", () => ({
  tryReuseAuthorization: mockTryReuseAuthorization,
}))

vi.mock("@/lib/log", () => ({
  logger: { warn: mockLoggerWarn, error: mockLoggerError, info: vi.fn() },
}))

const { GET } = await import(
  "../src/app/(no-sidebar)/channels/create/messenger/route"
)

const messengerCredential = {
  clientId: "app-id",
  clientSecret: "app-secret",
  version: "v23.0",
}

function requestWith(params: Record<string, string>) {
  const url = new URL("http://localhost/channels/create/messenger")
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value)
  }
  return { nextUrl: url } as unknown as Parameters<typeof GET>[0]
}
const requestWithWorkspaceId = (workspaceId: string | null) =>
  requestWith(workspaceId ? { workspaceId } : {})

const SELECT_PATH = "/channels/messenger/select?session=session-1"

describe("GET /channels/create/messenger — authorization reuse", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCurrentUserId.mockResolvedValue("user-1")
    mockEnsureConnectTargetForOwner.mockImplementation(
      async (props: {
        ownerId: string
        name: string
        quotaConsumption?: unknown
        tx?: unknown
      }) =>
        await mockWorkspaceCreate({
          data: { name: props.name, ownerId: props.ownerId },
          createdBy: props.ownerId,
          quotaConsumption: props.quotaConsumption,
          tx: props.tx,
        }),
    )
    mockFailSession.mockResolvedValue(undefined)
    mockConnectSessionCancel.mockResolvedValue({ id: "old-session" })
    mockConnectSessionFind.mockResolvedValue(undefined)
    mockTryReuseAuthorization.mockResolvedValue({ type: "continue" })
    mockResolveOAuthCredential.mockResolvedValue({
      credential: messengerCredential,
      callbackUrl: "https://app.example.com/integrations/messenger/callback",
    })
    mockStartSession.mockResolvedValue({
      session: { id: "session-2" },
      nextAction: {
        type: "open_url",
        url: "https://facebook.com/oauth-dialog",
      },
    })
    mockUpdateReturnUrl.mockResolvedValue({ id: "session-2" })
  })

  test("redirects to the picker session the reuse minted, without starting OAuth", async () => {
    mockTryReuseAuthorization.mockResolvedValue({
      type: "redirect",
      url: SELECT_PATH,
    })

    await expect(GET(requestWithWorkspaceId("ws-1"))).rejects.toThrow(
      `redirect:${SELECT_PATH}`,
    )

    expect(mockRequireWorkspacePermission).toHaveBeenCalledWith(
      "ws-1",
      "superAdmin",
    )
    expect(mockTryReuseAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "messenger",
        userId: "user-1",
        platformOwnerId: "owner-1",
        credential: messengerCredential,
        callbackUrl: "https://app.example.com/integrations/messenger/callback",
        reuseAuthorization: expect.objectContaining({
          signInProviderId: "facebook",
        }),
      }),
    )
    expect(mockStartSession).not.toHaveBeenCalled()
  })

  test("hands reuse the session's own select path", async () => {
    await expect(GET(requestWithWorkspaceId("ws-1"))).rejects.toThrow(
      "redirect:https://facebook.com/oauth-dialog",
    )

    const reuseInput: { selectPath: (sessionId: string) => string } =
      mockTryReuseAuthorization.mock.calls[0]?.[0]
    expect(reuseInput.selectPath("abc")).toBe(
      "/channels/messenger/select?session=abc",
    )
  })

  test("starts a full OAuth session when there is nothing to reuse", async () => {
    await expect(GET(requestWithWorkspaceId("ws-1"))).rejects.toThrow(
      "redirect:https://facebook.com/oauth-dialog",
    )

    expect(mockResolveOAuthCredential).toHaveBeenCalledWith({
      provider: "messenger",
      ownerId: "owner-1",
    })
    expect(mockFindWorkspaceById).toHaveBeenCalledTimes(1)
    expect(mockStartSession).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      provider: "messenger",
      purpose: "connect",
      credential: messengerCredential,
      callbackUrl: "https://app.example.com/integrations/messenger/callback",
      actorUserId: "user-1",
      platformOwnerId: "owner-1",
      originHost: "localhost",
    })
    // Relative — `connectSessionService.updateReturnUrl`'s real
    // `validateReturnUrl` rejects an absolute value outright.
    expect(mockUpdateReturnUrl).toHaveBeenCalledWith({
      id: "session-2",
      returnUrl: "/channels/messenger/select?session=session-2",
    })
  })

  test("forceOAuth=1 skips reuse and opens the consent dialog", async () => {
    await expect(
      GET(requestWith({ workspaceId: "ws-1", forceOAuth: "1" })),
    ).rejects.toThrow("redirect:https://facebook.com/oauth-dialog")

    expect(mockTryReuseAuthorization).not.toHaveBeenCalled()
    expect(mockStartSession).toHaveBeenCalled()
  })

  test("a provider that does not declare the capability never reaches reuse", async () => {
    const { startChannelConnect } = await import(
      "@/features/channel-connect/lib/start-channel-connect"
    )

    await expect(
      startChannelConnect(requestWithWorkspaceId("ws-1"), {
        provider: "instagram",
        selectPath: (sessionId) => `/x?session=${sessionId}`,
      }),
    ).rejects.toThrow("redirect:https://facebook.com/oauth-dialog")

    expect(mockTryReuseAuthorization).not.toHaveBeenCalled()
  })

  test("does not create the first workspace for reuse: it is created inside startSession", async () => {
    await expect(GET(requestWithWorkspaceId(null))).rejects.toThrow(
      "redirect:https://facebook.com/oauth-dialog",
    )

    expect(mockWorkspaceCreate).not.toHaveBeenCalled()
    const startInput = mockStartSession.mock.calls[0]?.[0]
    expect(startInput).not.toHaveProperty("workspaceId")
    expect(startInput?.createWorkspace).toBeTypeOf("function")
  })

  test("starts the OAuth session in the workspace reuse already created", async () => {
    const connectTarget = { id: "ws-new", ownerId: "user-1" }
    mockEnsureConnectTargetForOwner.mockResolvedValueOnce(connectTarget)
    mockTryReuseAuthorization.mockImplementation(
      async (input: { resolveTargetWorkspace: () => Promise<unknown> }) => {
        await input.resolveTargetWorkspace()
        return { type: "continue" }
      },
    )

    await expect(GET(requestWithWorkspaceId(null))).rejects.toThrow(
      "redirect:https://facebook.com/oauth-dialog",
    )

    expect(mockEnsureConnectTargetForOwner).toHaveBeenCalledTimes(1)
    expect(mockStartSession.mock.calls[0]?.[0]?.workspaceId).toBe("ws-new")
  })

  test("redirects to /channels/create?error=… instead of 500 when reuse hits the first-workspace plan limit", async () => {
    const { workspaceLimitReachedException } = await import(
      "@chatbotx.io/business/errors"
    )
    mockWorkspaceCreate.mockRejectedValueOnce(workspaceLimitReachedException())
    mockTryReuseAuthorization.mockImplementation(
      async (input: { resolveTargetWorkspace: () => Promise<unknown> }) => {
        await input.resolveTargetWorkspace()
        return { type: "continue" }
      },
    )

    await expect(GET(requestWithWorkspaceId(null))).rejects.toThrow(
      "redirect:/channels/create?error=workspaceLimitReached",
    )

    expect(mockStartSession).not.toHaveBeenCalled()
  })

  test("a reuse failure is logged and sent to a retry page whose next start skips reuse, never falling back to OAuth", async () => {
    mockTryReuseAuthorization.mockRejectedValue(new Error("attach failed"))

    await expect(GET(requestWithWorkspaceId("ws-1"))).rejects.toThrow(
      "redirect:/channels/create?workspaceId=ws-1&forceOAuth=1&error=",
    )

    expect(mockLoggerError).toHaveBeenCalled()
    expect(mockStartSession).not.toHaveBeenCalled()
  })

  describe("replacesSession", () => {
    const ownSession = {
      id: "old-session",
      workspaceId: "ws-1",
      actorUserId: "user-1",
      provider: "messenger",
      connectLinkId: null,
    }
    const replacing = () =>
      GET(
        requestWith({
          workspaceId: "ws-1",
          forceOAuth: "1",
          replacesSession: "old-session",
        }),
      )

    test("cancels the caller's own session of this provider, then opens the dialog", async () => {
      mockConnectSessionFind.mockResolvedValue(ownSession)

      await expect(replacing()).rejects.toThrow(
        "redirect:https://facebook.com/oauth-dialog",
      )

      expect(mockConnectSessionFind).toHaveBeenCalledWith({
        id: "old-session",
        workspaceId: "ws-1",
      })
      expect(mockConnectSessionCancel).toHaveBeenCalledWith({
        id: "old-session",
        workspaceId: "ws-1",
      })
    })

    test.each([
      ["another user's session", { actorUserId: "user-2" }],
      ["another provider's session", { provider: "instagram" }],
      ["a connect-link session", { connectLinkId: "link-1" }],
      ["a session that does not exist", undefined],
    ])("leaves %s alone", async (_name, override) => {
      mockConnectSessionFind.mockResolvedValue(
        override === undefined ? undefined : { ...ownSession, ...override },
      )

      await expect(replacing()).rejects.toThrow(
        "redirect:https://facebook.com/oauth-dialog",
      )

      expect(mockConnectSessionCancel).not.toHaveBeenCalled()
    })

    test("a start that 404s on a missing credential cancels nothing", async () => {
      mockConnectSessionFind.mockResolvedValue(ownSession)
      mockResolveOAuthCredential.mockResolvedValue(null)

      await expect(replacing()).rejects.toThrow("not found")

      expect(mockConnectSessionFind).not.toHaveBeenCalled()
      expect(mockConnectSessionCancel).not.toHaveBeenCalled()
    })

    test("ignores the param without a workspace, so a session of another workspace is never read", async () => {
      await expect(
        GET(requestWith({ forceOAuth: "1", replacesSession: "old-session" })),
      ).rejects.toThrow("redirect:https://facebook.com/oauth-dialog")

      expect(mockConnectSessionFind).not.toHaveBeenCalled()
    })

    test("a failing cancel only warns and the dialog still opens", async () => {
      mockConnectSessionFind.mockResolvedValue(ownSession)
      const cancelError = new Error("cancel failed")
      mockConnectSessionCancel.mockRejectedValue(cancelError)

      await expect(replacing()).rejects.toThrow(
        "redirect:https://facebook.com/oauth-dialog",
      )

      expect(mockLoggerWarn).toHaveBeenCalledWith(
        expect.objectContaining({ err: cancelError, sessionId: "old-session" }),
        expect.any(String),
      )
    })
  })

  // The route must store a *relative* returnUrl — `connectSessionService
  // .updateReturnUrl`'s real `validateReturnUrl` rejects an absolute value
  // outright, so every non-reuse connect start would 400 otherwise. The
  // OAuth callback resolves the relative path against its own public origin
  // before handing it to `sanitizeReferer` (real, unmocked here), which
  // only accepts absolute URLs.
  test("stores a relative returnUrl that the callback can resolve to an absolute, allowed URL instead of an absolute value the service would reject", async () => {
    const { sanitizeReferer, FALLBACK_REDIRECT } = await import(
      "@/lib/oauth-referer"
    )

    // Origin matches the test env's NEXT_PUBLIC_BUILDER_URL
    // (packages/vitest-config/src/setup-env.ts) exactly, so
    // `isAllowedOrigin` accepts it without needing `customDomainService`.
    const req = {
      nextUrl: new URL(
        "http://localhost:3123/channels/create/messenger?workspaceId=ws-1",
      ),
    } as unknown as Parameters<typeof GET>[0]

    await expect(GET(req)).rejects.toThrow(
      "redirect:https://facebook.com/oauth-dialog",
    )

    const storedReturnUrl = mockUpdateReturnUrl.mock.calls.at(0)?.[0]
      .returnUrl as string
    expect(storedReturnUrl).toBe("/channels/messenger/select?session=session-2")
    expect(storedReturnUrl.startsWith("/")).toBe(true)

    const resolved = new URL(
      storedReturnUrl,
      "http://localhost:3123",
    ).toString()
    await expect(sanitizeReferer(resolved)).resolves.toBe(resolved)
    await expect(sanitizeReferer(resolved)).resolves.not.toBe(FALLBACK_REDIRECT)
  })

  test("404s when the workspace has no messenger credential configured", async () => {
    mockResolveOAuthCredential.mockResolvedValue(null)

    await expect(GET(requestWithWorkspaceId("ws-1"))).rejects.toThrow(
      "not found",
    )

    expect(mockTryReuseAuthorization).not.toHaveBeenCalled()
  })
})
