import { HTTPError } from "ky"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { MessengerAPIException } from "../src/exception"
import { MESSENGER_REUSE_REQUIRED_SCOPES } from "../src/scopes"

const mockGet = vi.hoisted(() => vi.fn())

vi.mock("../src/lib/http-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/http-client")>()
  return { ...actual, facebookGraphClient: { get: mockGet } }
})

const { integration } = await import("../src/integration")

const reuse = integration.connection?.reuseAuthorization
if (!reuse) {
  throw new Error("Messenger must declare reuseAuthorization")
}

const credential = {
  clientId: "app-1",
  clientSecret: "secret-1",
  version: "v23.0",
  stateParams: { workspaceId: "ws-1" },
}

const FAR_FUTURE = Math.floor(Date.now() / 1000) + 3600
const debugData = (override: Record<string, unknown> = {}) => ({
  data: {
    is_valid: true,
    app_id: "app-1",
    type: "USER",
    scopes: [...MESSENGER_REUSE_REQUIRED_SCOPES],
    expires_at: FAR_FUTURE,
    data_access_expires_at: FAR_FUTURE,
    ...override,
  },
})

const check = () => reuse.checkAccessToken({ accessToken: "token", credential })

/** A Graph error body on a 400, as the http client reports it. */
const graphFailure = (graphCode: number) =>
  new MessengerAPIException(
    "failed",
    400,
    graphCode,
    undefined,
    undefined,
    Object.assign(
      new HTTPError(
        new Response(null, { status: 400 }),
        new Request("https://graph.facebook.com/v23.0/debug_token"),
        {} as never,
      ),
      { data: { error: { code: graphCode, message: "graph" } } },
    ),
  )

// The decision table is tested once, in `@chatbotx.io/sdk`; this covers what
// this integration wires into it.
describe("Messenger reuseAuthorization wiring", () => {
  beforeEach(() => {
    mockGet.mockReset()
  })

  test("inspects the token with this app's credentials against the integration's own scopes", async () => {
    mockGet.mockResolvedValue(debugData())

    await expect(check()).resolves.toBe("reusable")
    expect(mockGet).toHaveBeenCalledTimes(1)
    expect(mockGet).toHaveBeenCalledWith("v23.0/debug_token", {
      searchParams: { input_token: "token" },
      headers: { Authorization: "Bearer app-1|secret-1" },
      retry: 0,
    })

    mockGet.mockResolvedValue(debugData({ scopes: ["pages_show_list"] }))
    await expect(check()).resolves.toBe("invalid")
  })

  test("reads a Graph rate limit as unavailable and a rejected token (190) as invalid", async () => {
    mockGet.mockRejectedValueOnce(graphFailure(4))
    await expect(check()).resolves.toBe("unavailable")

    mockGet.mockRejectedValueOnce(graphFailure(190))
    await expect(check()).resolves.toBe("invalid")
  })

  test("builds the user-level auth the picker lists accounts from", () => {
    expect(
      reuse.buildAuth({
        accessToken: "token",
        credential,
        callbackUrl: "https://app.example/cb",
      }),
    ).toEqual({
      authType: "oauth2",
      clientId: "app-1",
      clientSecret: "secret-1",
      redirectUrl: "https://app.example/cb",
      version: "v23.0",
      tokens: { accessToken: "token" },
    })
  })

  test("also tries the Facebook sign-in login", () => {
    expect(reuse.signInProviderId).toBe("facebook")
  })
})
