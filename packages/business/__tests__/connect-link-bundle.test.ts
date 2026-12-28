import { beforeEach, describe, expect, test, vi } from "vitest"

const HEX_64_PATTERN = /^[0-9a-f]{64}$/
const DEFAULT_NAME_PATTERN = /^Link \d{4}-\d{2}-\d{2}$/

const mocks = vi.hoisted(() => {
  const tx = { tag: "tx", execute: vi.fn(async () => undefined) }
  return {
    tx,
    transaction: vi.fn(
      async (fn: (t: unknown) => Promise<unknown>) => await fn(tx),
    ),
    insert: vi.fn(),
    countActive: vi.fn(),
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    lockByTokenHash: vi.fn(),
    lockChild: vi.fn(),
    revokeLockedChild: vi.fn(),
    clearBrowserNonces: vi.fn(),
    findChildBundleId: vi.fn(),
    lockIssuersForKeyShare: vi.fn(),
    summarizeAccounts: vi.fn(),
    findTokenEncrypted: vi.fn(),
    lockById: vi.fn(),
    update: vi.fn(),
    revoke: vi.fn(),
    touchOpened: vi.fn(),
    countConnectedAccounts: vi.fn(),
    countLiveChildren: vi.fn(),
    findChildByAttemptHash: vi.fn(),
    revokeUnfinishedChildren: vi.fn(),
    list: vi.fn(),
    databaseNow: vi.fn(),
    listAccounts: vi.fn(),
    upsertAccount: vi.fn(),
    clearExpiredTokens: vi.fn(),
    purgeFinishedStep: vi.fn(),
    createBundleChild: vi.fn(),
    consumeOrThrow: vi.fn(),
    parseBrowserCookie: vi.fn(),
    findAttemptByBrowserCookie: vi.fn(),
    finishFailedChild: vi.fn(),
    cancelActiveByIds: vi.fn(),
    audit: vi.fn(async () => undefined),
  }
})

vi.mock("@chatbotx.io/database/client", () => ({
  db: { transaction: mocks.transaction },
}))
vi.mock("@chatbotx.io/database/repositories", () => ({
  connectLinkBundleRepository: {
    insert: mocks.insert,
    countActive: mocks.countActive,
    findById: mocks.findById,
    findByTokenHash: mocks.findByTokenHash,
    lockByTokenHash: mocks.lockByTokenHash,
    lockChild: mocks.lockChild,
    revokeLockedChild: mocks.revokeLockedChild,
    clearBrowserNonces: mocks.clearBrowserNonces,
    findChildBundleId: mocks.findChildBundleId,
    lockIssuersForKeyShare: mocks.lockIssuersForKeyShare,
    summarizeAccounts: mocks.summarizeAccounts,
    findTokenEncrypted: mocks.findTokenEncrypted,
    lockById: mocks.lockById,
    update: mocks.update,
    revoke: mocks.revoke,
    touchOpened: mocks.touchOpened,
    countConnectedAccounts: mocks.countConnectedAccounts,
    countLiveChildren: mocks.countLiveChildren,
    findChildByAttemptHash: mocks.findChildByAttemptHash,
    revokeUnfinishedChildren: mocks.revokeUnfinishedChildren,
    list: mocks.list,
    databaseNow: mocks.databaseNow,
    listAccounts: mocks.listAccounts,
    upsertAccount: mocks.upsertAccount,
    clearExpiredTokens: mocks.clearExpiredTokens,
    purgeFinishedStep: mocks.purgeFinishedStep,
    findAttemptByBrowserCookie: mocks.findAttemptByBrowserCookie,
    finishFailedChild: mocks.finishFailedChild,
  },
}))
vi.mock("@chatbotx.io/encryption", () => ({
  encryptUtils: {
    encryptObject: vi.fn(async (value: unknown) => ({ sealed: value })),
    decryptObject: vi.fn(async (data: { sealed: unknown }) => data.sealed),
  },
}))
vi.mock("../src/connect-link", () => ({
  connectLinkService: {
    createBundleChild: mocks.createBundleChild,
    consumeOrThrow: mocks.consumeOrThrow,
    parseBrowserCookie: mocks.parseBrowserCookie,
  },
}))
vi.mock("../src/connect-session", () => ({
  connectSessionService: { cancelActiveByIds: mocks.cancelActiveByIds },
}))
vi.mock("../src/audit/dispatcher", () => ({
  dispatchAuditRecord: mocks.audit,
}))
vi.mock("../src/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

const {
  CONNECT_LINK_BUNDLE_TOKEN_PREFIX,
  connectLinkBundleService,
  deriveConnectLinkBundleStatus,
} = await import("../src/connect-link-bundle/service")
const { hashToken } = await import("../src/workspace-api-token/credentials")

const HOUR = 60 * 60 * 1000
const NOW = Date.now()
const future = new Date(NOW + 24 * HOUR)
const past = new Date(NOW - HOUR)

const bundleRow = (overrides: Record<string, unknown> = {}) => ({
  id: "b1",
  workspaceId: "ws1",
  name: "Link",
  providers: ["messenger", "instagram"],
  expiresAt: future,
  revokedAt: null,
  lastOpenedAt: null,
  revision: 3,
  issuerUserId: "u1",
  issuerTokenId: null,
  issuerCredentialId: null,
  createdAt: new Date(NOW),
  updatedAt: new Date(NOW),
  ...overrides,
})

const TOKEN = `${CONNECT_LINK_BUNDLE_TOKEN_PREFIX}abc`

beforeEach(() => {
  vi.clearAllMocks()
  mocks.databaseNow.mockResolvedValue(new Date(NOW))
  mocks.countConnectedAccounts.mockResolvedValue(new Map())
  mocks.countActive.mockResolvedValue(0)
  mocks.revokeUnfinishedChildren.mockResolvedValue({
    linkIds: [],
    sessionIds: [],
  })
  mocks.cancelActiveByIds.mockResolvedValue(0)
  mocks.insert.mockImplementation(async (values: Record<string, unknown>) =>
    bundleRow(values),
  )
  mocks.update.mockImplementation(
    async (input: { values: Record<string, unknown> }) =>
      bundleRow({ ...input.values, revision: 4 }),
  )
})

describe("deriveConnectLinkBundleStatus", () => {
  test.each([
    ["active", { revokedAt: null, expiresAt: future }],
    ["active until turned off", { revokedAt: null, expiresAt: null }],
    ["expired", { revokedAt: null, expiresAt: past }],
    ["turned_off", { revokedAt: past, expiresAt: future }],
  ])("%s", (name, row) => {
    expect(deriveConnectLinkBundleStatus(row)).toBe(
      name.startsWith("active") ? "active" : (name as "expired" | "turned_off"),
    )
  })

  test("turned off wins over expired", () => {
    expect(
      deriveConnectLinkBundleStatus({ revokedAt: past, expiresAt: past }),
    ).toBe("turned_off")
  })
})

describe("create", () => {
  const base = {
    workspaceId: "ws1",
    providers: ["messenger", "instagram"] as const,
    eligibleProviders: ["messenger", "instagram", "threads"] as const,
    issuerUserId: "u1",
  }

  test("trims the name, deduplicates channels and seals the token under an AAD bound to workspace and id", async () => {
    const { token } = await connectLinkBundleService.create({
      ...base,
      name: "  Agency link  ",
      providers: ["messenger", "messenger", "instagram"],
    })

    const inserted = mocks.insert.mock.calls[0][0]
    expect(inserted).toMatchObject({
      workspaceId: "ws1",
      name: "Agency link",
      providers: ["messenger", "instagram"],
      issuerUserId: "u1",
    })
    expect(token.startsWith(CONNECT_LINK_BUNDLE_TOKEN_PREFIX)).toBe(true)
    expect(inserted.tokenHash).not.toContain(token)
    expect(inserted.tokenEncrypted).toEqual({ sealed: { token } })
    const { encryptUtils } = await import("@chatbotx.io/encryption")
    expect(encryptUtils.encryptObject).toHaveBeenCalledWith(
      { token },
      `connect-link-bundle:ws1:${inserted.id}`,
    )
  })

  test("the 100th active link is allowed, the 101st is a 409, and the count runs under the workspace lock", async () => {
    mocks.countActive.mockResolvedValue(99)
    await connectLinkBundleService.create(base)
    expect(mocks.insert).toHaveBeenCalledTimes(1)
    expect(mocks.countActive).toHaveBeenCalledWith(
      { workspaceId: "ws1" },
      mocks.tx,
    )
    expect(mocks.tx.execute.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.countActive.mock.invocationCallOrder[0],
    )

    mocks.insert.mockClear()
    mocks.countActive.mockResolvedValue(100)
    await expect(connectLinkBundleService.create(base)).rejects.toMatchObject({
      code: "connectLinkBundleLimitReached",
      httpStatusCode: 409,
    })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  test("a blank name falls back to 'Link <date>'", async () => {
    await connectLinkBundleService.create({ ...base, name: "   " })
    expect(mocks.insert.mock.calls[0][0].name).toMatch(DEFAULT_NAME_PATTERN)
  })

  test("rejects a name over 80 characters", async () => {
    await expect(
      connectLinkBundleService.create({ ...base, name: "x".repeat(81) }),
    ).rejects.toMatchObject({ field: "name" })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  test("defaults to seven days; null means until turned off", async () => {
    await connectLinkBundleService.create(base)
    const days =
      (mocks.insert.mock.calls[0][0].expiresAt.getTime() - Date.now()) /
      (24 * HOUR)
    expect(Math.round(days)).toBe(7)

    await connectLinkBundleService.create({ ...base, expiresInDays: null })
    expect(mocks.insert.mock.calls[1][0].expiresAt).toBeNull()
  })

  test.each([0, 31, 1.5])("rejects a lifetime of %s days", async (days) => {
    await expect(
      connectLinkBundleService.create({ ...base, expiresInDays: days }),
    ).rejects.toMatchObject({ field: "expiresInDays" })
  })

  test("rejects an empty channel list and a channel that cannot be offered", async () => {
    await expect(
      connectLinkBundleService.create({ ...base, providers: [] }),
    ).rejects.toMatchObject({ field: "providers" })
    await expect(
      connectLinkBundleService.create({ ...base, providers: ["zalo"] }),
    ).rejects.toMatchObject({
      field: "providers",
      code: "connectLinkProviderNotConnectable",
      httpStatusCode: 422,
    })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  test("names every rejected channel so the caller knows which to drop", async () => {
    await expect(
      connectLinkBundleService.create({
        ...base,
        providers: ["messenger", "zalo", "tiktok"],
      }),
    ).rejects.toMatchObject({
      field: "providers",
      message: expect.stringContaining("zalo, tiktok"),
    })
  })
})

describe("update", () => {
  const input = { id: "b1", workspaceId: "ws1", expectedRevision: 3 }

  test("a stale revision is a 409 and writes nothing", async () => {
    mocks.lockById.mockResolvedValue(bundleRow({ revision: 4 }))

    await expect(
      connectLinkBundleService.update({ ...input, name: "x" }),
    ).rejects.toMatchObject({
      code: "connectLinkBundleStale",
      httpStatusCode: 409,
    })
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.revokeUnfinishedChildren).not.toHaveBeenCalled()
  })

  test("an update the compare-and-set loses is also a 409", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    mocks.update.mockResolvedValue(undefined)

    await expect(
      connectLinkBundleService.update({ ...input, name: "x" }),
    ).rejects.toMatchObject({ httpStatusCode: 409 })
  })

  test.each([
    ["turned off", { revokedAt: past }],
    ["expired", { expiresAt: past }],
  ])("a %s link is a 410", async (_name, overrides) => {
    mocks.lockById.mockResolvedValue(bundleRow(overrides))
    await expect(
      connectLinkBundleService.update({ ...input, name: "x" }),
    ).rejects.toMatchObject({
      code: "connectLinkUnavailable",
      httpStatusCode: 410,
    })
  })

  test("an unknown link is a 404", async () => {
    mocks.lockById.mockResolvedValue(undefined)
    await expect(
      connectLinkBundleService.update({ ...input, name: "x" }),
    ).rejects.toMatchObject({ httpStatusCode: 404 })
  })

  test("unticking a channel revokes only that channel's attempts and cancels their sessions in one batch, under the lock", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    mocks.revokeUnfinishedChildren.mockResolvedValue({
      linkIds: ["c1"],
      sessionIds: ["s1", "s2"],
    })

    await connectLinkBundleService.update({
      ...input,
      providers: ["messenger"],
      eligibleProviders: ["messenger"],
    })

    expect(mocks.revokeUnfinishedChildren).toHaveBeenCalledWith(
      {
        workspaceId: "ws1",
        bundleId: "b1",
        providers: ["instagram"],
        // The address is unchanged, so the browser mid-attempt keeps its cookie to be told why.
        keepBrowserNonce: true,
      },
      mocks.tx,
    )
    expect(mocks.cancelActiveByIds).toHaveBeenCalledWith(
      { workspaceId: "ws1", ids: ["s1", "s2"] },
      mocks.tx,
    )
    expect(mocks.update.mock.calls[0][0].values.providers).toEqual([
      "messenger",
    ])
  })

  test("records what the edit changed in the audit log, never the token", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    mocks.update.mockResolvedValue(
      bundleRow({ name: "Renamed", providers: ["messenger", "tiktok"] }),
    )

    await connectLinkBundleService.update({
      ...input,
      name: "Renamed",
      providers: ["messenger", "tiktok"],
      eligibleProviders: ["messenger", "tiktok"],
    })

    expect(mocks.audit).toHaveBeenCalledTimes(1)
    expect(mocks.audit).toHaveBeenCalledWith({
      action: "update",
      detail:
        'updated connect link bundle "b1": renamed to "Renamed"; added tiktok; removed instagram',
    })
  })

  test("renaming alone cancels nothing", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    await connectLinkBundleService.update({ ...input, name: "New" })
    expect(mocks.revokeUnfinishedChildren).not.toHaveBeenCalled()
  })

  test("the last channel cannot be unticked", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    await expect(
      connectLinkBundleService.update({
        ...input,
        providers: [],
        eligibleProviders: [],
      }),
    ).rejects.toMatchObject({ field: "providers" })
    expect(mocks.revokeUnfinishedChildren).not.toHaveBeenCalled()
  })

  test("a channel no longer offered may stay ticked, but cannot be added", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    // `instagram` stays although it is no longer eligible.
    await connectLinkBundleService.update({
      ...input,
      providers: ["messenger", "instagram"],
      eligibleProviders: ["messenger"],
    })
    expect(mocks.update).toHaveBeenCalledTimes(1)

    await expect(
      connectLinkBundleService.update({
        ...input,
        providers: ["messenger", "instagram", "threads"],
        eligibleProviders: ["messenger"],
      }),
    ).rejects.toMatchObject({ field: "providers" })
  })
})

describe("rotate", () => {
  const input = { id: "b1", workspaceId: "ws1", expectedRevision: 3 }

  test("replaces the token on the same row and cancels every unfinished attempt of the old one", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    mocks.revokeUnfinishedChildren.mockResolvedValue({
      linkIds: ["c1"],
      sessionIds: ["s1"],
    })

    const { token } = await connectLinkBundleService.rotate(input)

    expect(mocks.revokeUnfinishedChildren).toHaveBeenCalledWith(
      { workspaceId: "ws1", bundleId: "b1" },
      mocks.tx,
    )
    expect(mocks.cancelActiveByIds).toHaveBeenCalledWith(
      { workspaceId: "ws1", ids: ["s1"] },
      mocks.tx,
    )
    // Finished attempts lose their cookie too, so the old browser is not handed the new address.
    expect(mocks.clearBrowserNonces).toHaveBeenCalledWith(
      { workspaceId: "ws1", bundleId: "b1" },
      mocks.tx,
    )
    const { values } = mocks.update.mock.calls[0][0]
    expect(values.tokenEncrypted).toEqual({ sealed: { token } })
    expect(values).not.toHaveProperty("providers")
  })

  test("a stale revision is a 409 and keeps the old token and attempts", async () => {
    mocks.lockById.mockResolvedValue(bundleRow({ revision: 9 }))
    await expect(connectLinkBundleService.rotate(input)).rejects.toMatchObject({
      httpStatusCode: 409,
    })
    expect(mocks.revokeUnfinishedChildren).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  test("an expired or turned-off link cannot be re-keyed (410)", async () => {
    mocks.lockById.mockResolvedValue(bundleRow({ revokedAt: past }))
    await expect(connectLinkBundleService.rotate(input)).rejects.toMatchObject({
      httpStatusCode: 410,
    })
  })
})

describe("revoke (turn off)", () => {
  const input = { id: "b1", workspaceId: "ws1" }

  test("revokes every unfinished attempt, cancels their sessions and turns the link off, in one transaction", async () => {
    mocks.lockById.mockResolvedValue(bundleRow())
    mocks.revokeUnfinishedChildren.mockResolvedValue({
      linkIds: ["c1"],
      sessionIds: ["s1"],
    })
    mocks.revoke.mockResolvedValue(bundleRow({ revokedAt: new Date() }))

    const view = await connectLinkBundleService.revoke(input)

    expect(mocks.transaction).toHaveBeenCalledTimes(1)
    expect(mocks.revokeUnfinishedChildren).toHaveBeenCalledWith(
      { workspaceId: "ws1", bundleId: "b1", keepBrowserNonce: true },
      mocks.tx,
    )
    expect(mocks.cancelActiveByIds).toHaveBeenCalled()
    // The cookies stay so a browser coming back from a provider is told the link is off.
    expect(mocks.clearBrowserNonces).not.toHaveBeenCalled()
    expect(view.status).toBe("turned_off")
    expect(mocks.audit).toHaveBeenCalledTimes(1)
  })

  test("is idempotent for a link that is already off", async () => {
    mocks.lockById.mockResolvedValue(bundleRow({ revokedAt: past }))

    const view = await connectLinkBundleService.revoke(input)

    expect(view.status).toBe("turned_off")
    expect(mocks.revoke).not.toHaveBeenCalled()
    expect(mocks.audit).not.toHaveBeenCalled()
  })

  test("an expired link is read-only (410)", async () => {
    mocks.lockById.mockResolvedValue(bundleRow({ expiresAt: past }))
    await expect(connectLinkBundleService.revoke(input)).rejects.toMatchObject({
      httpStatusCode: 410,
    })
  })
})

describe("createAttempt", () => {
  const found = bundleRow()
  const issuerless = bundleRow({ issuerUserId: null })

  beforeEach(() => {
    mocks.findByTokenHash.mockResolvedValue(found)
    mocks.lockIssuersForKeyShare.mockResolvedValue(true)
    mocks.lockByTokenHash.mockResolvedValue(found)
    mocks.countLiveChildren.mockResolvedValue(0)
    mocks.findChildByAttemptHash.mockResolvedValue(undefined)
    mocks.createBundleChild.mockImplementation(async (values) => ({
      link: { id: "c1", ...values },
      token: "cbx_cl_child",
    }))
  })

  test("mints a one-hour single-use child for a ticked channel, under the bundle lock, copying the issuer", async () => {
    const attempt = await connectLinkBundleService.createAttempt({
      token: TOKEN,
      provider: "messenger",
    })

    expect(attempt).toMatchObject({ kind: "created", token: "cbx_cl_child" })
    // Locked by the token's hash, not by an id resolved earlier.
    expect(mocks.lockByTokenHash).toHaveBeenCalledWith(
      { tokenHash: expect.stringMatching(HEX_64_PATTERN) },
      mocks.tx,
    )
    // The issuer is locked first, then the bundle, by the token itself.
    expect(mocks.lockIssuersForKeyShare).toHaveBeenCalledWith(
      { issuerUserId: "u1", issuerTokenId: null },
      mocks.tx,
    )
    expect(
      mocks.lockIssuersForKeyShare.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.lockByTokenHash.mock.invocationCallOrder[0])
    expect(mocks.countConnectedAccounts).not.toHaveBeenCalled()
    const [child, tx] = mocks.createBundleChild.mock.calls[0]
    expect(tx).toBe(mocks.tx)
    expect(child).toMatchObject({
      workspaceId: "ws1",
      bundleId: "b1",
      provider: "messenger",
      issuerUserId: "u1",
    })
    const ttl = child.expiresAt.getTime() - Date.now()
    expect(ttl).toBeGreaterThan(HOUR - 5000)
    expect(ttl).toBeLessThanOrEqual(HOUR)
  })

  test.each([
    [
      "the issuer row is gone",
      () => mocks.lockIssuersForKeyShare.mockResolvedValue(false),
    ],
    [
      "the link's issuer changed between the read and the lock",
      () =>
        mocks.lockByTokenHash.mockResolvedValue(
          bundleRow({ issuerUserId: null }),
        ),
    ],
    [
      "a New link replaced the address before the lock",
      () => mocks.lockByTokenHash.mockResolvedValue(undefined),
    ],
    [
      "the link is not known",
      () => mocks.findByTokenHash.mockResolvedValue(undefined),
    ],
  ])("starts no attempt when %s", async (_name, arrange) => {
    arrange()
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
      }),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
    expect(mocks.createBundleChild).not.toHaveBeenCalled()
  })

  test("a child never outlives a link that expires sooner", async () => {
    const soon = new Date(NOW + 5 * 60 * 1000)
    mocks.lockByTokenHash.mockResolvedValue(bundleRow({ expiresAt: soon }))

    await connectLinkBundleService.createAttempt({
      token: TOKEN,
      provider: "messenger",
    })

    expect(mocks.createBundleChild.mock.calls[0][0].expiresAt).toEqual(soon)
  })

  test("the tenth live attempt is allowed, the eleventh is a 429", async () => {
    mocks.countLiveChildren.mockResolvedValue(9)
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
      }),
    ).resolves.toMatchObject({ kind: "created" })

    mocks.countLiveChildren.mockResolvedValue(10)
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
      }),
    ).rejects.toMatchObject({
      code: "connectLinkBundleBusy",
      httpStatusCode: 429,
    })
  })

  test("a channel unticked since the page loaded is a 409, not a child", async () => {
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "threads",
      }),
    ).rejects.toMatchObject({ code: "connectLinkBundleProviderUnavailable" })
    expect(mocks.createBundleChild).not.toHaveBeenCalled()
  })

  test.each([
    ["an unknown token", undefined],
    ["a turned-off link", bundleRow({ revokedAt: past })],
    ["an expired link", bundleRow({ expiresAt: past })],
  ])("%s is a 410", async (_name, row) => {
    mocks.lockByTokenHash.mockResolvedValue(row)
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
      }),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
    expect(mocks.createBundleChild).not.toHaveBeenCalled()
  })

  test("an old token whose bundle was re-keyed while waiting for the lock finds no row (410, no child)", async () => {
    // What Postgres returns to a waiter once "New link" committed.
    mocks.lockByTokenHash.mockResolvedValue(undefined)
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
      }),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
    expect(mocks.createBundleChild).not.toHaveBeenCalled()
  })

  test("a link whose issuer was deleted is not usable", async () => {
    mocks.lockByTokenHash.mockResolvedValue(issuerless)
    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
      }),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
  })

  test("a token without the bundle prefix never reaches the database", async () => {
    await expect(
      connectLinkBundleService.createAttempt({
        token: "cbx_cl_legacy",
        provider: "messenger",
      }),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
    expect(mocks.lockByTokenHash).not.toHaveBeenCalled()
  })

  test("replaying an attempt token returns the same child without minting or counting", async () => {
    const existing = { id: "c1", provider: "messenger" }
    mocks.findChildByAttemptHash.mockResolvedValue(existing)

    const attempt = await connectLinkBundleService.createAttempt({
      token: TOKEN,
      provider: "messenger",
      attemptToken: "card-1",
    })

    expect(attempt).toEqual({ kind: "replayed", link: existing })
    expect(mocks.createBundleChild).not.toHaveBeenCalled()
    expect(mocks.countLiveChildren).not.toHaveBeenCalled()
  })

  test("an attempt token replayed for another channel is rejected, never handed the first child", async () => {
    mocks.findChildByAttemptHash.mockResolvedValue({
      id: "c1",
      provider: "instagram",
    })

    await expect(
      connectLinkBundleService.createAttempt({
        token: TOKEN,
        provider: "messenger",
        attemptToken: "card-1",
      }),
    ).rejects.toMatchObject({ code: "validation" })
  })

  test("stores only a hash of the attempt token", async () => {
    await connectLinkBundleService.createAttempt({
      token: TOKEN,
      provider: "messenger",
      attemptToken: "card-1",
    })
    const hash = mocks.createBundleChild.mock.calls[0][0].attemptTokenHash
    expect(hash).toMatch(HEX_64_PATTERN)
    expect(hash).not.toContain("card-1")
  })
})

describe("releaseAttempt", () => {
  const CHILD_TOKEN = "cbx_cl_child-token"

  test("revokes an attempt that has no session yet", async () => {
    mocks.lockChild.mockResolvedValue({
      id: "c1",
      tokenHash: await hashToken(CHILD_TOKEN),
      activeSessionId: null,
    })

    const heldByAnother = await connectLinkBundleService.releaseAttempt({
      linkId: "c1",
      workspaceId: "ws1",
      childToken: CHILD_TOKEN,
    })

    expect(heldByAnother).toBe(false)
    expect(mocks.lockChild).toHaveBeenCalledWith(
      { id: "c1", workspaceId: "ws1" },
      mocks.tx,
    )
    expect(mocks.revokeLockedChild).toHaveBeenCalledWith({ id: "c1" }, mocks.tx)
  })

  test("never revokes or cancels an attempt whose session another request already bound", async () => {
    mocks.lockChild.mockResolvedValue({
      id: "c1",
      tokenHash: await hashToken(CHILD_TOKEN),
      activeSessionId: "s1",
    })

    const heldByAnother = await connectLinkBundleService.releaseAttempt({
      linkId: "c1",
      workspaceId: "ws1",
      childToken: CHILD_TOKEN,
    })

    // Reported, so the caller can tell "another request owns it" from "gone".
    expect(heldByAnother).toBe(true)
    expect(mocks.revokeLockedChild).not.toHaveBeenCalled()
    expect(mocks.cancelActiveByIds).not.toHaveBeenCalled()
  })

  test("a legacy link, a finished attempt or another workspace's child is left alone", async () => {
    mocks.lockChild.mockResolvedValue(undefined)
    await connectLinkBundleService.releaseAttempt({
      linkId: "c1",
      workspaceId: "ws1",
      childToken: CHILD_TOKEN,
    })
    expect(mocks.revokeLockedChild).not.toHaveBeenCalled()
  })

  test("a caller without the attempt's own token cannot release someone else's attempt", async () => {
    mocks.lockChild.mockResolvedValue({
      id: "c1",
      tokenHash: await hashToken(CHILD_TOKEN),
      activeSessionId: null,
    })

    const heldByAnother = await connectLinkBundleService.releaseAttempt({
      linkId: "c1",
      workspaceId: "ws1",
      childToken: "cbx_cl_a-stranger-guess",
    })

    // A stranger learns nothing about whether a session is bound.
    expect(heldByAnother).toBe(false)
    expect(mocks.revokeLockedChild).not.toHaveBeenCalled()
  })
})

describe("findByToken", () => {
  test("returns the row and its status without counting connected accounts", async () => {
    mocks.findByTokenHash.mockResolvedValue(bundleRow({ revokedAt: past }))

    const found = await connectLinkBundleService.findByToken(TOKEN)

    expect(found?.status).toBe("turned_off")
    expect(mocks.countConnectedAccounts).not.toHaveBeenCalled()
  })

  test("a foreign token is not looked up", async () => {
    expect(
      await connectLinkBundleService.findByToken("cbx_cl_x"),
    ).toBeUndefined()
    expect(mocks.findByTokenHash).not.toHaveBeenCalled()
  })
})

describe("isAttemptOfBundle", () => {
  test("compares the attempt's bundle and reveals nothing else", async () => {
    mocks.findChildBundleId.mockResolvedValue("b1")
    expect(
      await connectLinkBundleService.isAttemptOfBundle({
        linkId: "42",
        bundleId: "b1",
      }),
    ).toBe(true)
    expect(
      await connectLinkBundleService.isAttemptOfBundle({
        linkId: "42",
        bundleId: "b2",
      }),
    ).toBe(false)
  })

  test.each([
    "1 or 1=1",
    "99999999999999999999",
    "9223372036854775808",
  ])("an id that is not a 64-bit id (%s) is never queried", async (linkId) => {
    expect(
      await connectLinkBundleService.isAttemptOfBundle({
        linkId,
        bundleId: "b1",
      }),
    ).toBe(false)
    expect(mocks.findChildBundleId).not.toHaveBeenCalled()
  })
})

describe("findAttemptByBrowserCookie", () => {
  const found = (overrides: Record<string, unknown> = {}) => ({
    child: { id: "42", bundleId: "b1" },
    bundle: bundleRow(),
    tokenEncrypted: { sealed: { token: "t-now" } },
    ...overrides,
  })

  beforeEach(() => {
    mocks.parseBrowserCookie.mockResolvedValue({
      linkId: "42",
      nonceHash: "h",
    })
  })

  test("reads the attempt, its link and the address in one repository call, with the AAD bound to the link", async () => {
    mocks.findAttemptByBrowserCookie.mockResolvedValue(found())

    const result =
      await connectLinkBundleService.findAttemptByBrowserCookie("42.n")

    expect(result).toMatchObject({ status: "active", linkToken: "t-now" })
    expect(mocks.findAttemptByBrowserCookie).toHaveBeenCalledTimes(1)
    expect(mocks.findAttemptByBrowserCookie).toHaveBeenCalledWith({
      linkId: "42",
      nonceHash: "h",
    })
    expect(mocks.findTokenEncrypted).not.toHaveBeenCalled()
    expect(mocks.findById).not.toHaveBeenCalled()
    const { encryptUtils } = await import("@chatbotx.io/encryption")
    expect(encryptUtils.decryptObject).toHaveBeenCalledWith(
      { sealed: { token: "t-now" } },
      expect.anything(),
      "connect-link-bundle:ws1:b1",
    )
  })

  test.each([
    ["turned off", bundleRow({ revokedAt: past })],
    ["expired", bundleRow({ expiresAt: past })],
  ])("a %s link gives no address", async (_name, bundle) => {
    mocks.findAttemptByBrowserCookie.mockResolvedValue(found({ bundle }))
    const { encryptUtils } = await import("@chatbotx.io/encryption")
    vi.mocked(encryptUtils.decryptObject).mockClear()

    const result =
      await connectLinkBundleService.findAttemptByBrowserCookie("42.n")

    expect(result?.linkToken).toBeNull()
    expect(encryptUtils.decryptObject).not.toHaveBeenCalled()
  })

  test("a cookie that matches nothing (the nonce was cleared, or it is past the window) has no address", async () => {
    mocks.findAttemptByBrowserCookie.mockResolvedValue(undefined)
    await expect(
      connectLinkBundleService.findAttemptByBrowserCookie("42.n"),
    ).resolves.toBeUndefined()
  })

  test("a malformed cookie reaches no query", async () => {
    mocks.parseBrowserCookie.mockResolvedValue(undefined)
    await expect(
      connectLinkBundleService.findAttemptByBrowserCookie("junk"),
    ).resolves.toBeUndefined()
    expect(mocks.findAttemptByBrowserCookie).not.toHaveBeenCalled()
  })
})

describe("finishFailedAttempt", () => {
  test("ends the attempt that is bound to the failed session", async () => {
    await connectLinkBundleService.finishFailedAttempt({
      linkId: "42",
      sessionId: "s1",
    })
    expect(mocks.finishFailedChild).toHaveBeenCalledWith({
      id: "42",
      sessionId: "s1",
    })
  })
})

describe("recordOpened (beacon)", () => {
  test("records when the throttle window allows", async () => {
    mocks.touchOpened.mockResolvedValue(true)
    await expect(connectLinkBundleService.recordOpened(TOKEN)).resolves.toBe(
      "recorded",
    )
    expect(mocks.findByTokenHash).not.toHaveBeenCalled()
  })

  test("is throttled, not rejected, for an active link opened within the window", async () => {
    mocks.touchOpened.mockResolvedValue(false)
    mocks.findByTokenHash.mockResolvedValue(bundleRow())
    await expect(connectLinkBundleService.recordOpened(TOKEN)).resolves.toBe(
      "throttled",
    )
  })

  test.each([
    ["unknown", undefined],
    ["turned off", bundleRow({ revokedAt: past })],
    ["expired", bundleRow({ expiresAt: past })],
  ])("rejects a %s link with 410", async (_name, row) => {
    mocks.touchOpened.mockResolvedValue(false)
    mocks.findByTokenHash.mockResolvedValue(row)
    await expect(
      connectLinkBundleService.recordOpened(TOKEN),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
  })

  test("a foreign token is rejected before any query", async () => {
    await expect(
      connectLinkBundleService.recordOpened("cbx_cl_x"),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
    expect(mocks.touchOpened).not.toHaveBeenCalled()
  })
})

describe("revealToken", () => {
  test("decrypts with the AAD bound to workspace and id, without re-reading the link", async () => {
    mocks.findTokenEncrypted.mockResolvedValue({ sealed: { token: "t" } })
    await expect(
      connectLinkBundleService.revealToken(bundleRow()),
    ).resolves.toBe("t")
    expect(mocks.findById).not.toHaveBeenCalled()
    const { encryptUtils } = await import("@chatbotx.io/encryption")
    expect(encryptUtils.decryptObject).toHaveBeenCalledWith(
      { sealed: { token: "t" } },
      expect.anything(),
      "connect-link-bundle:ws1:b1",
    )
  })

  test.each([
    ["turned off", bundleRow({ revokedAt: past })],
    ["expired", bundleRow({ expiresAt: past })],
  ])("never reveals the token of a %s link", async (_name, row) => {
    await expect(connectLinkBundleService.revealToken(row)).resolves.toBeNull()
    expect(mocks.findTokenEncrypted).not.toHaveBeenCalled()
  })

  test("returns null once the ciphertext was cleared", async () => {
    mocks.findTokenEncrypted.mockResolvedValue(null)
    await expect(
      connectLinkBundleService.revealToken(bundleRow()),
    ).resolves.toBeNull()
  })
})

describe("list", () => {
  test("passes the provider allow-list and cursor to SQL and returns a next cursor from the last row of the page", async () => {
    mocks.list.mockResolvedValue([
      { ...bundleRow({ id: "b3" }), rank: 0 },
      { ...bundleRow({ id: "b2", expiresAt: past }), rank: 1 },
      { ...bundleRow({ id: "b1", expiresAt: past }), rank: 1 },
    ])
    mocks.countConnectedAccounts.mockResolvedValue(new Map([["b3", 2]]))

    const asOf = new Date(NOW - 5000)
    const page = await connectLinkBundleService.list({
      workspaceId: "ws1",
      limit: 2,
      cursor: `${asOf.getTime()}:0:99`,
      allowedProviders: ["messenger", "instagram"],
    })

    expect(mocks.list).toHaveBeenCalledWith({
      workspaceId: "ws1",
      asOf,
      after: { rank: 0, id: "99" },
      limit: 3,
      allowedProviders: ["messenger", "instagram"],
      status: undefined,
    })
    expect(
      page.data.map((row) => [
        row.bundle.id,
        row.status,
        row.connectedAccountCount,
      ]),
    ).toEqual([
      ["b3", "active", 2],
      ["b2", "expired", 0],
    ])
    // The walk keeps the first page's instant, so a link expiring mid-walk keeps its rank.
    expect(page.nextCursor).toBe(`${asOf.getTime()}:1:b2`)
    expect(page.data[0].bundle).not.toHaveProperty("rank")
  })

  test("the status is judged now, not at the cursor's instant", async () => {
    const asOf = new Date(NOW - 3 * HOUR)
    // Active when the walk started, expired since.
    mocks.list.mockResolvedValue([
      { ...bundleRow({ expiresAt: past }), rank: 0 },
    ])

    const page = await connectLinkBundleService.list({
      workspaceId: "ws1",
      cursor: `${asOf.getTime()}:0:99`,
    })

    expect(page.data[0].status).toBe("expired")
  })

  test.each([
    "garbage",
    "9999999999999999:0:1",
    "1:2:3",
    "1:0:9223372036854775808",
    "1:0:99999999999999999999",
  ])("a tampered cursor %s is a validation error, not a crash", async (cursor) => {
    await expect(
      connectLinkBundleService.list({ workspaceId: "ws1", cursor }),
    ).rejects.toMatchObject({ field: "cursor" })
    expect(mocks.list).not.toHaveBeenCalled()
  })

  test("a first page takes asOf from the database clock", async () => {
    mocks.list.mockResolvedValue([])
    await connectLinkBundleService.list({ workspaceId: "ws1" })
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ asOf: new Date(NOW) }),
    )
  })

  test("the last page has no cursor", async () => {
    mocks.list.mockResolvedValue([{ ...bundleRow(), rank: 0 }])
    const page = await connectLinkBundleService.list({ workspaceId: "ws1" })
    expect(page.nextCursor).toBeNull()
  })

  test("a malformed cursor is a validation error before any query", async () => {
    await expect(
      connectLinkBundleService.list({ workspaceId: "ws1", cursor: "garbage" }),
    ).rejects.toMatchObject({ field: "cursor" })
    expect(mocks.list).not.toHaveBeenCalled()
  })
})

describe("getBundle", () => {
  test("reads the row alone: no connected-account count", async () => {
    mocks.findById.mockResolvedValue(bundleRow())
    await expect(
      connectLinkBundleService.getBundle({ id: "b1", workspaceId: "ws1" }),
    ).resolves.toMatchObject({ id: "b1" })
    expect(mocks.countConnectedAccounts).not.toHaveBeenCalled()
  })

  test("a link of another workspace is a 404", async () => {
    mocks.findById.mockResolvedValue(undefined)
    await expect(
      connectLinkBundleService.getBundle({ id: "b1", workspaceId: "ws2" }),
    ).rejects.toMatchObject({ httpStatusCode: 404 })
  })
})

describe("listAccounts", () => {
  test("pages the live accounts of a link the caller already read, with no second read of it", async () => {
    mocks.listAccounts.mockResolvedValue([
      { id: "a3" },
      { id: "a2" },
      { id: "a1" },
    ])

    const page = await connectLinkBundleService.listAccounts({
      bundle: bundleRow(),
      limit: 2,
    })

    expect(page.data).toHaveLength(2)
    expect(page.nextCursor).toBe("a2")
    expect(mocks.findById).not.toHaveBeenCalled()
    expect(mocks.listAccounts).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "ws1", bundleId: "b1" }),
    )
  })
})

describe("completeConnect", () => {
  const input = {
    linkId: "l1",
    sessionId: "s1",
    resultConnectionId: "conn1",
    resultInboxId: "inbox1",
    resultExternalAccountId: "page1",
  }

  test("consumes an attempt and writes its account through the caller's transaction", async () => {
    mocks.consumeOrThrow.mockResolvedValue({
      workspaceId: "ws1",
      provider: "messenger",
      bundleId: "b1",
    })

    await connectLinkBundleService.completeConnect({
      ...input,
      tx: mocks.tx as never,
    })

    expect(mocks.consumeOrThrow).toHaveBeenCalledWith({
      id: "l1",
      sessionId: "s1",
      resultConnectionId: "conn1",
      resultInboxId: "inbox1",
      resultExternalAccountId: "page1",
      tx: mocks.tx,
    })
    expect(mocks.upsertAccount).toHaveBeenCalledWith(
      {
        workspaceId: "ws1",
        bundleId: "b1",
        provider: "messenger",
        connectionId: "conn1",
      },
      mocks.tx,
    )
  })

  test("a legacy single-channel link writes no account", async () => {
    mocks.consumeOrThrow.mockResolvedValue({ bundleId: null })

    await connectLinkBundleService.completeConnect({
      ...input,
      tx: mocks.tx as never,
    })

    expect(mocks.upsertAccount).not.toHaveBeenCalled()
  })

  test("a link that cannot be consumed writes no account and rolls the connect back", async () => {
    mocks.consumeOrThrow.mockRejectedValue(new Error("link revoked"))

    await expect(
      connectLinkBundleService.completeConnect({
        ...input,
        tx: mocks.tx as never,
      }),
    ).rejects.toThrow("link revoked")
    expect(mocks.upsertAccount).not.toHaveBeenCalled()
  })
})

describe("sweep", () => {
  test("clears expired tokens, then purges in bounded steps until nothing is left", async () => {
    mocks.clearExpiredTokens.mockResolvedValue(2)
    mocks.purgeFinishedStep
      .mockResolvedValueOnce({ accounts: 5, links: 5, bundles: 0 })
      .mockResolvedValueOnce({ accounts: 0, links: 0, bundles: 3 })
      .mockResolvedValueOnce({ accounts: 0, links: 0, bundles: 0 })

    await expect(connectLinkBundleService.sweep()).resolves.toEqual({
      tokensCleared: 2,
      purged: 3,
    })
    expect(mocks.purgeFinishedStep).toHaveBeenCalledTimes(3)
  })

  test("never loops more than the step cap", async () => {
    mocks.clearExpiredTokens.mockResolvedValue(0)
    mocks.purgeFinishedStep.mockResolvedValue({
      accounts: 1,
      links: 0,
      bundles: 0,
    })
    await connectLinkBundleService.sweep()
    expect(mocks.purgeFinishedStep).toHaveBeenCalledTimes(5)
  })
})
