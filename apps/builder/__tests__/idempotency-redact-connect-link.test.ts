// @vitest-environment node
import { describe, expect, test } from "vitest"
import { redactOneTimeSecret } from "../src/lib/idempotency/api-idempotency"

describe("redactOneTimeSecret", () => {
  test("drops the connect link url and callback secret from a stored replay", () => {
    expect(
      redactOneTimeSecret({
        id: "l1",
        status: "pending",
        url: "https://app.example/connect-link/cbx_cl_secret",
        callbackSecret: "hmac-key",
      }),
    ).toEqual({ id: "l1", status: "pending", url: null, callbackSecret: null })
  })

  test("still redacts a channel secret and leaves other outputs alone", () => {
    expect(
      redactOneTimeSecret({ connection: {}, secret: { token: "t" } }),
    ).toEqual({ connection: {}, secret: null })
    expect(redactOneTimeSecret({ id: "w1", url: "https://x" })).toEqual({
      id: "w1",
      url: "https://x",
    })
    expect(redactOneTimeSecret(undefined)).toBeUndefined()
  })

  test("never stores the one-time key of a lead form address, and leaves its URL and hint", () => {
    const stored = redactOneTimeSecret({
      id: "e1",
      url: "https://app.example/integrations/ads-leads/google/abc",
      keyHint: "wxyz",
      key: "the-plaintext-key",
    })
    expect(stored).toEqual({
      id: "e1",
      url: "https://app.example/integrations/ads-leads/google/abc",
      keyHint: "wxyz",
      key: null,
    })
    expect(JSON.stringify(stored)).not.toContain("the-plaintext-key")
  })
})
