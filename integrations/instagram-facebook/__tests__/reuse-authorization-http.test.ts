import { afterEach, describe, expect, test, vi } from "vitest"
import { integration } from "../src/integration"

const reuse = integration.connection?.reuseAuthorization
if (!reuse) {
  throw new Error("Instagram via Facebook must declare reuseAuthorization")
}

const credential = {
  clientId: "app-1",
  clientSecret: "secret-1",
  version: "v25.0",
  stateParams: { workspaceId: "ws-1" },
}

// The real http client (ky, with its retry policy) against a stubbed `fetch`:
// one reuse check must be one request, whatever the status.
describe("Instagram via Facebook reuse check at the HTTP boundary", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test.each([
    408, 429, 503,
  ])("a %i reply is one request, not a retried burst", async (status) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status }))
    vi.stubGlobal("fetch", fetchMock)

    await expect(
      reuse.checkAccessToken({ accessToken: "token", credential }),
    ).resolves.toBe("unavailable")

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
