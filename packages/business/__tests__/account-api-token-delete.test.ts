import { beforeEach, describe, expect, test, vi } from "vitest"

const mocks = vi.hoisted(() => {
  const tx = { tag: "tx" }
  return {
    tx,
    transaction: vi.fn(
      async (fn: (t: unknown) => Promise<unknown>) => await fn(tx),
    ),
    deleteByIdForUser: vi.fn(),
    revokeByIssuerCredential: vi.fn(async () => 1),
    revokeBundlesByIssuerCredential: vi.fn(async () => 1),
    invalidateCacheTags: vi.fn(async () => undefined),
    audit: vi.fn(async () => undefined),
  }
})

vi.mock("@chatbotx.io/database/client", () => ({
  db: { transaction: mocks.transaction },
}))
vi.mock("@chatbotx.io/database/partials", () => ({
  MAX_ACCOUNT_API_TOKENS: 10,
}))
vi.mock("@chatbotx.io/database/repositories", () => ({
  accountApiTokenRepository: { deleteByIdForUser: mocks.deleteByIdForUser },
  connectLinkRepository: {
    revokeByIssuerCredential: mocks.revokeByIssuerCredential,
  },
  connectLinkBundleRepository: {
    revokeByIssuerCredential: mocks.revokeBundlesByIssuerCredential,
  },
}))
vi.mock("@chatbotx.io/redis", () => ({
  withCache: vi.fn(),
  invalidateCacheTags: mocks.invalidateCacheTags,
}))
vi.mock("../src/audit/dispatcher", () => ({
  dispatchAuditRecord: mocks.audit,
}))
vi.mock("../src/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

const { accountCredentialId } = await import(
  "../src/account-api-token/credential-id"
)
const { accountApiTokenService } = await import(
  "../src/account-api-token/service"
)

describe("accountApiTokenService.deleteToken", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.revokeByIssuerCredential.mockResolvedValue(1)
  })

  test("revokes the token's links with the account:<id> credential, in the delete transaction", async () => {
    mocks.deleteByIdForUser.mockResolvedValue(true)
    await expect(
      accountApiTokenService.deleteToken({ userId: "u1", id: "42" }),
    ).resolves.toBe(true)
    expect(mocks.deleteByIdForUser).toHaveBeenCalledWith(
      { userId: "u1", id: "42" },
      mocks.tx,
    )
    expect(mocks.revokeByIssuerCredential).toHaveBeenCalledWith(
      { issuerCredentialId: accountCredentialId("42") },
      mocks.tx,
    )
    // Standing multi-channel links die with the token in the same transaction.
    expect(mocks.revokeBundlesByIssuerCredential).toHaveBeenCalledWith(
      { issuerCredentialId: accountCredentialId("42") },
      mocks.tx,
    )
    // Bundle, then attempts: the lock order of every other writer.
    expect(
      mocks.revokeBundlesByIssuerCredential.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.revokeByIssuerCredential.mock.invocationCallOrder[0])
    // The id stored on a link at issue time is the same shared helper's output.
    expect(accountCredentialId("42")).toBe("account:42")
  })

  test("a failed link revoke fails the delete (rolled back) and leaves the cache alone", async () => {
    mocks.deleteByIdForUser.mockResolvedValue(true)
    mocks.revokeByIssuerCredential.mockRejectedValue(new Error("db down"))
    await expect(
      accountApiTokenService.deleteToken({ userId: "u1", id: "42" }),
    ).rejects.toThrow("db down")
    expect(mocks.invalidateCacheTags).not.toHaveBeenCalled()
  })

  test("a token that does not exist revokes nothing", async () => {
    mocks.deleteByIdForUser.mockResolvedValue(false)
    await expect(
      accountApiTokenService.deleteToken({ userId: "u1", id: "42" }),
    ).resolves.toBe(false)
    expect(mocks.revokeByIssuerCredential).not.toHaveBeenCalled()
    expect(mocks.revokeBundlesByIssuerCredential).not.toHaveBeenCalled()
  })
})
