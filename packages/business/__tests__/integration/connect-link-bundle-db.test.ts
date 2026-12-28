// @vitest-environment node

/**
 * The standing multi-channel connect link against a real database: the
 * live-attempt cap under concurrent Connect clicks, edit / rotate
 * compare-and-set, the beacon, and an untick or turn-off racing a connect
 * that is committing. Commits for real, so each test deletes its workspace
 * afterwards. Scratch database only.
 */

import { and, db, eq, sql } from "@chatbotx.io/database/client"
import {
  CONNECT_LINK_BUNDLE_COOKIE_WINDOW_SECONDS,
  CONNECT_LINK_BUNDLE_MAX_LIVE_ATTEMPTS,
} from "@chatbotx.io/database/partials"
import {
  connectLinkBundleRepository,
  connectLinkRepository,
  workspaceApiTokenRepository,
} from "@chatbotx.io/database/repositories"
import {
  connectionModel,
  connectLinkBundleAccountModel,
  connectLinkBundleModel,
  connectLinkModel,
  connectSessionModel,
  integrationModel,
  userModel,
  workspaceApiTokenModel,
  workspaceModel,
} from "@chatbotx.io/database/schema"
import { createId } from "@chatbotx.io/utils"
import { afterEach, describe, expect, test, vi } from "vitest"

/** The shared Vitest preset uses a non-routable port so DB suites self-skip. */
const realDatabaseUrl = (): string | null => {
  const url = process.env.DATABASE_URL
  if (!url) {
    return null
  }
  try {
    return new URL(url).port === "1" ? null : url
  } catch {
    return null
  }
}

vi.mock("@chatbotx.io/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@chatbotx.io/redis")>()),
  withCache: (_key: string, fn: () => Promise<unknown>) => fn(),
  invalidateCacheByTags: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("../../src/audit/dispatcher", () => ({
  dispatchAuditRecord: vi.fn(async () => undefined),
  dispatchAuditRecordSafely: vi.fn(async () => undefined),
}))

const {
  CONNECT_LINK_BUNDLE_TOKEN_PREFIX,
  connectLinkBundleService,
  deriveConnectLinkBundleStatus,
} = await import("../../src/connect-link-bundle/service")
const { hashToken } = await import("../../src/workspace-api-token/credentials")
const { connectLinkService } = await import("../../src/connect-link/service")
const { userService } = await import("../../src/user/service")
const { workspaceApiTokenService } = await import(
  "../../src/workspace-api-token/service"
)

const databaseUrl = realDatabaseUrl()

const deferred = <T>() => {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const backendPid = async (tx: { execute: typeof db.execute }) => {
  const result = await tx.execute<{ pid: number }>(
    sql`SELECT pg_backend_pid() AS pid`,
  )
  return Number(result.rows[0].pid)
}

/**
 * Resolves once some backend is blocked behind `holderPid` (Postgres says so:
 * `pg_blocking_pids`), so waits of other suites on the same database never
 * release a test early.
 */
const waitForBlockedBy = async (holderPid: number) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const result = await db.execute<{ waiting: number }>(
      sql`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND ${holderPid} = ANY(pg_blocking_pids(pid))`,
    )
    if (Number(result.rows[0]?.waiting) > 0) {
      return
    }
    await new Promise((wake) => setTimeout(wake, 25))
  }
  throw new Error(`no backend ever blocked behind backend ${holderPid}`)
}

describe.skipIf(!databaseUrl)("connect link bundles (database)", () => {
  const created: { workspaceId: string; userId: string }[] = []

  afterEach(async () => {
    for (const { workspaceId, userId } of created.splice(0)) {
      await db.delete(workspaceModel).where(eq(workspaceModel.id, workspaceId))
      await db.delete(userModel).where(eq(userModel.id, userId))
    }
  })

  const seedWorkspace = async () => {
    const suffix = createId()
    const [owner] = await db
      .insert(userModel)
      .values({ email: `connect-bundle-${suffix}@example.test` })
      .returning({ id: userModel.id })
    const [workspace] = await db
      .insert(workspaceModel)
      .values({ name: `connect-bundle-${suffix}`, ownerId: owner.id })
      .returning({ id: workspaceModel.id })
    created.push({ workspaceId: workspace.id, userId: owner.id })
    return { workspaceId: workspace.id, ownerId: owner.id }
  }

  const seedBundle = async (
    providers: ("messenger" | "instagram")[] = ["messenger", "instagram"],
  ) => {
    const { workspaceId, ownerId } = await seedWorkspace()
    const { view, token } = await connectLinkBundleService.create({
      workspaceId,
      providers,
      eligibleProviders: providers,
      issuerUserId: ownerId,
    })
    return { workspaceId, ownerId, bundle: view.bundle, token }
  }

  const liveChildren = async (bundleId: string) =>
    (
      await db
        .select({ id: connectLinkModel.id })
        .from(connectLinkModel)
        .where(
          and(
            eq(connectLinkModel.bundleId, bundleId),
            sql`${connectLinkModel.revokedAt} IS NULL AND ${connectLinkModel.consumedAt} IS NULL`,
          ),
        )
    ).length

  test("more than ten concurrent Connect clicks never exceed the live-attempt cap", async () => {
    const { bundle, token } = await seedBundle()

    const results = await Promise.allSettled(
      Array.from({ length: 25 }, (_, index) =>
        connectLinkBundleService.createAttempt({
          token,
          provider: index % 2 === 0 ? "messenger" : "instagram",
        }),
      ),
    )

    const created = results.filter((result) => result.status === "fulfilled")
    const busy = results.filter(
      (result) =>
        result.status === "rejected" &&
        (result.reason as { httpStatusCode?: number }).httpStatusCode === 429,
    )
    expect(created).toHaveLength(10)
    expect(busy).toHaveLength(15)
    expect(await liveChildren(bundle.id)).toBe(10)
  })

  test("concurrent creates around the workspace cap never overshoot it, and finished links free a slot", async () => {
    const { workspaceId, ownerId } = await seedWorkspace()
    const create = () =>
      connectLinkBundleService.create({
        workspaceId,
        providers: ["messenger"],
        eligibleProviders: ["messenger"],
        issuerUserId: ownerId,
      })
    const now = new Date()
    const filler = (index: number, overrides: object = {}) => ({
      id: createId(),
      workspaceId,
      name: `filler-${index}`,
      providers: ["messenger" as const],
      tokenHash: `filler-hash-${workspaceId}-${index}`,
      tokenEncrypted: null,
      expiresAt: new Date(now.getTime() + 60_000),
      issuerUserId: ownerId,
      ...overrides,
    })
    // 90 active, plus one turned off and one expired that must not count.
    await db
      .insert(connectLinkBundleModel)
      .values([
        ...Array.from({ length: 90 }, (_, index) => filler(index)),
        filler(90, { revokedAt: now }),
        filler(91, { expiresAt: new Date(now.getTime() - 60_000) }),
      ])

    const results = await Promise.allSettled(
      Array.from({ length: 25 }, () => create()),
    )

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10)
    const rejected = results.filter((r) => r.status === "rejected")
    expect(rejected).toHaveLength(15)
    for (const result of rejected) {
      expect(result.reason).toMatchObject({
        code: "connectLinkBundleLimitReached",
        httpStatusCode: 409,
      })
    }
    expect(await connectLinkBundleRepository.countActive({ workspaceId })).toBe(
      100,
    )
  })

  test("a double submit with the same attempt token mints one child", async () => {
    const { bundle, token } = await seedBundle()

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        connectLinkBundleService.createAttempt({
          token,
          provider: "messenger",
          attemptToken: "card-1",
        }),
      ),
    )

    expect(results.filter((result) => result.kind === "created")).toHaveLength(
      1,
    )
    expect(new Set(results.map((result) => result.link.id)).size).toBe(1)
    expect(await liveChildren(bundle.id)).toBe(1)
  })

  test("two edits with the same revision: one wins, the other is a 409, and revision moves once", async () => {
    const { workspaceId, bundle } = await seedBundle()

    const results = await Promise.allSettled([
      connectLinkBundleService.update({
        id: bundle.id,
        workspaceId,
        expectedRevision: bundle.revision,
        name: "first",
      }),
      connectLinkBundleService.update({
        id: bundle.id,
        workspaceId,
        expectedRevision: bundle.revision,
        name: "second",
      }),
    ])

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1)
    const failed = results.find((result) => result.status === "rejected")
    expect((failed as PromiseRejectedResult).reason).toMatchObject({
      code: "connectLinkBundleStale",
      httpStatusCode: 409,
    })
    const after = await connectLinkBundleService.get({
      id: bundle.id,
      workspaceId,
    })
    expect(after.bundle.revision).toBe(bundle.revision + 1)
  })

  test("a stale 'New link' keeps the old token and attempts", async () => {
    const { workspaceId, bundle, token } = await seedBundle()
    await connectLinkBundleService.update({
      id: bundle.id,
      workspaceId,
      expectedRevision: bundle.revision,
      name: "renamed",
    })
    await connectLinkBundleService.createAttempt({
      token,
      provider: "messenger",
    })

    await expect(
      connectLinkBundleService.rotate({
        id: bundle.id,
        workspaceId,
        expectedRevision: bundle.revision,
      }),
    ).rejects.toMatchObject({ httpStatusCode: 409 })

    expect(await liveChildren(bundle.id)).toBe(1)
    await expect(connectLinkBundleService.revealToken(bundle)).resolves.toBe(
      token,
    )
  })

  test("rotating replaces the token, cancels attempts, and the old URL stops working", async () => {
    const { workspaceId, bundle, token } = await seedBundle()
    await connectLinkBundleService.createAttempt({
      token,
      provider: "messenger",
    })

    const rotated = await connectLinkBundleService.rotate({
      id: bundle.id,
      workspaceId,
      expectedRevision: bundle.revision,
    })

    expect(rotated.token).not.toBe(token)
    expect(await liveChildren(bundle.id)).toBe(0)
    await expect(
      connectLinkBundleService.createAttempt({ token, provider: "messenger" }),
    ).rejects.toMatchObject({ httpStatusCode: 410 })
    await expect(connectLinkBundleService.revealToken(bundle)).resolves.toBe(
      rotated.token,
    )
  })

  test("a failing connected-accounts count rolls a rotate back instead of answering an error for a change that committed", async () => {
    const { workspaceId, bundle, token } = await seedBundle()
    const spy = vi
      .spyOn(connectLinkBundleRepository, "countConnectedAccounts")
      .mockRejectedValueOnce(new Error("db hiccup"))

    await expect(
      connectLinkBundleService.rotate({
        id: bundle.id,
        workspaceId,
        expectedRevision: bundle.revision,
      }),
    ).rejects.toThrow("db hiccup")
    spy.mockRestore()

    // Nothing changed: same revision, same address, so the caller can retry as is.
    const after = await connectLinkBundleService.getBundle({
      id: bundle.id,
      workspaceId,
    })
    expect(after.revision).toBe(bundle.revision)
    await expect(connectLinkBundleService.revealToken(after)).resolves.toBe(
      token,
    )
  })

  test("a failing connected-accounts count leaves a link on when turning it off, and when editing it", async () => {
    const { workspaceId, bundle } = await seedBundle()
    const spy = vi
      .spyOn(connectLinkBundleRepository, "countConnectedAccounts")
      .mockRejectedValue(new Error("db hiccup"))

    await expect(
      connectLinkBundleService.revoke({ id: bundle.id, workspaceId }),
    ).rejects.toThrow("db hiccup")
    await expect(
      connectLinkBundleService.update({
        id: bundle.id,
        workspaceId,
        expectedRevision: bundle.revision,
        name: "renamed",
      }),
    ).rejects.toThrow("db hiccup")
    spy.mockRestore()

    const after = await connectLinkBundleService.getBundle({
      id: bundle.id,
      workspaceId,
    })
    expect(deriveConnectLinkBundleStatus(after)).toBe("active")
    expect(after.revision).toBe(bundle.revision)
    expect(after.name).toBe(bundle.name)
  })

  test("a beacon burst records once, keeps revision and updatedAt, and a turned-off link is rejected", async () => {
    const { workspaceId, bundle, token } = await seedBundle()
    await db.execute(
      sql`UPDATE "ConnectLinkBundle" SET "updatedAt" = now() - interval '1 day' WHERE "id" = ${bundle.id}`,
    )
    const before = await connectLinkBundleService.get({
      id: bundle.id,
      workspaceId,
    })

    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () =>
        connectLinkBundleService.recordOpened(token),
      ),
    )

    expect(outcomes.filter((outcome) => outcome === "recorded")).toHaveLength(1)
    const after = await connectLinkBundleService.get({
      id: bundle.id,
      workspaceId,
    })
    expect(after.bundle.lastOpenedAt).toBeTruthy()
    expect(after.bundle.revision).toBe(before.bundle.revision)
    expect(after.bundle.updatedAt).toEqual(before.bundle.updatedAt)

    // The edit that follows a burst is not spuriously stale.
    await expect(
      connectLinkBundleService.update({
        id: bundle.id,
        workspaceId,
        expectedRevision: after.bundle.revision,
        name: "still editable",
      }),
    ).resolves.toBeDefined()

    await connectLinkBundleService.revoke({ id: bundle.id, workspaceId })
    await expect(
      connectLinkBundleService.recordOpened(token),
    ).rejects.toMatchObject({
      httpStatusCode: 410,
    })
  })

  describe("untick / turn off versus a connect that is committing", () => {
    const seedAttemptWithSession = async (input: {
      workspaceId: string
      ownerId: string
      token: string
      provider: "messenger" | "instagram"
      /** The browser cookie's secret half, when the test follows the cookie. */
      browserNonce?: string
    }) => {
      const attempt = await connectLinkBundleService.createAttempt({
        token: input.token,
        provider: input.provider,
      })
      if (attempt.kind !== "created") {
        throw new Error("a fresh click must mint a new attempt")
      }
      const sessionId = createId()
      await db.insert(connectSessionModel).values({
        id: sessionId,
        workspaceId: input.workspaceId,
        provider: input.provider,
        purpose: "connect",
        connectLinkId: attempt.link.id,
        stateNonceHash: `nonce-${sessionId}`,
        status: "pending",
        nextAction: { type: "open_url", url: "https://provider.example/oauth" },
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      })
      await connectLinkService.bindSession({
        id: attempt.link.id,
        sessionId,
        browserNonce: input.browserNonce,
      })
      return { linkId: attempt.link.id, sessionId, childToken: attempt.token }
    }

    /**
     * The production commit step (`completeConnect`, the one connect-targets
     * runs in its persisting transaction) with a barrier between its two
     * writes: `consumed` resolves once the attempt row is locked by this
     * transaction; `finish` lets the account write and the commit go on.
     * Only the account insert is intercepted; the body is the real code.
     */
    const startCommit = (input: {
      workspaceId: string
      linkId: string
      sessionId: string
    }) => {
      const gate = deferred<void>()
      const consumed = deferred<void>()
      const holder = deferred<number>()
      const upsertAccount = connectLinkBundleRepository.upsertAccount
      const spy = vi
        .spyOn(connectLinkBundleRepository, "upsertAccount")
        .mockImplementationOnce(async (values, tx) => {
          consumed.resolve()
          await gate.promise
          await upsertAccount(values, tx)
        })
      const committed = db
        .transaction(async (tx) => {
          holder.resolve(await backendPid(tx))
          const [integration] = await tx
            .insert(integrationModel)
            .values({
              workspaceId: input.workspaceId,
              integrationType: "googleSheets",
            })
            .returning({ id: integrationModel.id })
          const [connection] = await tx
            .insert(connectionModel)
            .values({
              workspaceId: input.workspaceId,
              provider: "googleSheets",
              kind: "integration",
              sourceId: `src-${createId()}`,
              displayName: "Racing account",
              integrationId: integration.id,
            })
            .returning()
          await connectLinkBundleService.completeConnect({
            linkId: input.linkId,
            sessionId: input.sessionId,
            resultConnectionId: connection.id,
            resultInboxId: null,
            resultExternalAccountId: connection.sourceId,
            tx,
          })
          return connection.id
        })
        .finally(() => spy.mockRestore())
      // A failed commit must not leave `consumed` pending forever.
      committed.catch(() => consumed.resolve())
      return {
        consumed: consumed.promise,
        finish: gate.resolve,
        committed,
        holderPid: holder.promise,
      }
    }

    const commitConnect = async (input: {
      workspaceId: string
      linkId: string
      sessionId: string
    }) => {
      const commit = startCommit(input)
      commit.finish()
      return await commit.committed
    }

    const rows = async (workspaceId: string, linkId: string) => {
      const [link] = await db
        .select()
        .from(connectLinkModel)
        .where(eq(connectLinkModel.id, linkId))
      const connections = await db
        .select({ id: connectionModel.id })
        .from(connectionModel)
        .where(eq(connectionModel.workspaceId, workspaceId))
      const accounts = await db
        .select({ id: connectLinkBundleAccountModel.id })
        .from(connectLinkBundleAccountModel)
        .where(eq(connectLinkBundleAccountModel.workspaceId, workspaceId))
      return { link, connections, accounts }
    }

    test("an untick that commits first leaves no Connection or account, and wipes the session", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "instagram",
      })
      await db
        .update(connectSessionModel)
        .set({ encryptedAuth: { sealed: "x" } as never })
        .where(eq(connectSessionModel.id, attempt.sessionId))

      await connectLinkBundleService.update({
        id: seeded.bundle.id,
        workspaceId: seeded.workspaceId,
        expectedRevision: seeded.bundle.revision,
        providers: ["messenger"],
        eligibleProviders: ["messenger"],
      })
      await expect(
        commitConnect({ workspaceId: seeded.workspaceId, ...attempt }),
      ).rejects.toMatchObject({ code: "connectLinkUnavailable" })

      const after = await rows(seeded.workspaceId, attempt.linkId)
      expect(after.connections).toEqual([])
      expect(after.accounts).toEqual([])
      expect(after.link.revokedAt).toBeTruthy()
      const [session] = await db
        .select()
        .from(connectSessionModel)
        .where(eq(connectSessionModel.id, attempt.sessionId))
      expect(session).toMatchObject({
        status: "cancelled",
        encryptedAuth: null,
        nextAction: null,
      })
    })

    /**
     * Holds the attempt's row lock in transaction A, starts `operation` on
     * another connection, waits until Postgres shows it blocked on a lock, then
     * lets A write its account and commit. Neither side may fail with a
     * deadlock: that is the forced interleaving, not a lucky one.
     */
    const operationBlockedBehindCommit = async <T>(
      seeded: { workspaceId: string },
      attempt: { linkId: string; sessionId: string },
      operation: () => Promise<T>,
    ) => {
      const commit = startCommit({
        workspaceId: seeded.workspaceId,
        ...attempt,
      })
      await commit.consumed
      const blocked = operation()
      blocked.catch(() => undefined)
      await waitForBlockedBy(await commit.holderPid)
      commit.finish()
      const [connectionId, result] = await Promise.all([
        commit.committed,
        blocked,
      ])
      return { connectionId, result }
    }

    test("an untick that is blocked behind a committing connect lets it finish: connected, one account, session untouched", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "instagram",
      })

      const { connectionId } = await operationBlockedBehindCommit(
        seeded,
        attempt,
        () =>
          connectLinkBundleService.update({
            id: seeded.bundle.id,
            workspaceId: seeded.workspaceId,
            expectedRevision: seeded.bundle.revision,
            providers: ["messenger"],
            eligibleProviders: ["messenger"],
          }),
      )

      const after = await rows(seeded.workspaceId, attempt.linkId)
      expect(after.link.consumedAt).toBeTruthy()
      expect(after.link.revokedAt).toBeNull()
      expect(after.connections.map((row) => row.id)).toEqual([connectionId])
      expect(after.accounts).toHaveLength(1)
      const view = await connectLinkBundleService.get({
        id: seeded.bundle.id,
        workspaceId: seeded.workspaceId,
      })
      expect(view.bundle.providers).toEqual(["messenger"])
    })

    test("a turn-off blocked behind a committing connect lets it finish and still turns the link off", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "messenger",
      })

      await operationBlockedBehindCommit(seeded, attempt, () =>
        connectLinkBundleService.revoke({
          id: seeded.bundle.id,
          workspaceId: seeded.workspaceId,
        }),
      )

      const after = await rows(seeded.workspaceId, attempt.linkId)
      expect(after.link.consumedAt).toBeTruthy()
      expect(after.accounts).toHaveLength(1)
      const [bundle] = await db
        .select({
          revokedAt: connectLinkBundleModel.revokedAt,
          tokenEncrypted: connectLinkBundleModel.tokenEncrypted,
        })
        .from(connectLinkBundleModel)
        .where(eq(connectLinkBundleModel.id, seeded.bundle.id))
      expect(bundle.revokedAt).toBeTruthy()
      expect(bundle.tokenEncrypted).toBeNull()
    })

    test("a rotate blocked behind a committing connect (the key-update lock path) completes without a deadlock", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "messenger",
      })

      const { result } = await operationBlockedBehindCommit(
        seeded,
        attempt,
        () =>
          connectLinkBundleService.rotate({
            id: seeded.bundle.id,
            workspaceId: seeded.workspaceId,
            expectedRevision: seeded.bundle.revision,
          }),
      )

      const after = await rows(seeded.workspaceId, attempt.linkId)
      expect(after.accounts).toHaveLength(1)
      await expect(
        connectLinkBundleService.revealToken(seeded.bundle),
      ).resolves.toBe(result.token)
    })

    test("an issuer deletion blocked behind a committing connect lets it finish, in bundle-then-attempt order", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "messenger",
      })

      await operationBlockedBehindCommit(seeded, attempt, () =>
        db.transaction(async (tx) => {
          await connectLinkBundleRepository.revokeByIssuerUser(
            { issuerUserId: seeded.ownerId },
            tx,
          )
          await connectLinkRepository.revokeByIssuerUser(
            { issuerUserId: seeded.ownerId },
            tx,
          )
        }),
      )

      const after = await rows(seeded.workspaceId, attempt.linkId)
      expect(after.link.consumedAt).toBeTruthy()
      expect(after.accounts).toHaveLength(1)
    })

    test("an issuer deletion holding the bundle makes an untick wait, then the untick finds the link off (410), never a deadlock", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "instagram",
      })
      const gate = deferred<void>()
      const holding = deferred<void>()
      const holderPid = deferred<number>()
      const issuerDeletion = db.transaction(async (tx) => {
        holderPid.resolve(await backendPid(tx))
        await connectLinkBundleRepository.revokeByIssuerUser(
          { issuerUserId: seeded.ownerId },
          tx,
        )
        holding.resolve()
        await gate.promise
        await connectLinkRepository.revokeByIssuerUser(
          { issuerUserId: seeded.ownerId },
          tx,
        )
      })
      await holding.promise
      const untick = connectLinkBundleService.update({
        id: seeded.bundle.id,
        workspaceId: seeded.workspaceId,
        expectedRevision: seeded.bundle.revision,
        providers: ["messenger"],
        eligibleProviders: ["messenger"],
      })
      untick.catch(() => undefined)
      await waitForBlockedBy(await holderPid.promise)
      gate.resolve()
      await issuerDeletion

      await expect(untick).rejects.toMatchObject({ httpStatusCode: 410 })
      const [session] = await db
        .select()
        .from(connectSessionModel)
        .where(eq(connectSessionModel.id, attempt.sessionId))
      // The issuer deletion wiped what the attempt's session carried.
      expect(session).toMatchObject({
        status: "cancelled",
        encryptedAuth: null,
        nextAction: null,
      })
      const after = await rows(seeded.workspaceId, attempt.linkId)
      expect(after.link.revokedAt).toBeTruthy()
    })

    test("a Connect click on the old URL that waits behind a 'New link' is refused (410) and mints no attempt", async () => {
      const seeded = await seedBundle()
      const gate = deferred<void>()
      const holding = deferred<void>()
      const holderPid = deferred<number>()
      const rotation = db.transaction(async (tx) => {
        holderPid.resolve(await backendPid(tx))
        await connectLinkBundleRepository.lockById(
          { id: seeded.bundle.id, workspaceId: seeded.workspaceId },
          tx,
        )
        holding.resolve()
        await gate.promise
        const next = `${CONNECT_LINK_BUNDLE_TOKEN_PREFIX}rotated-${createId()}`
        await connectLinkBundleRepository.update(
          {
            id: seeded.bundle.id,
            workspaceId: seeded.workspaceId,
            expectedRevision: seeded.bundle.revision,
            values: { tokenHash: await hashToken(next) },
          },
          tx,
        )
      })
      await holding.promise
      const click = connectLinkBundleService.createAttempt({
        token: seeded.token,
        provider: "messenger",
      })
      click.catch(() => undefined)
      await waitForBlockedBy(await holderPid.promise)
      gate.resolve()
      await rotation

      await expect(click).rejects.toMatchObject({ httpStatusCode: 410 })
      expect(await liveChildren(seeded.bundle.id)).toBe(0)
    })

    test("a legacy by-id revoke of an attempt does nothing, and the attempt can still be released through its bundle", async () => {
      const seeded = await seedBundle()
      const attempt = await seedAttemptWithSession({
        ...seeded,
        provider: "messenger",
      })

      await expect(
        connectLinkService.requireForWorkspace({
          id: attempt.linkId,
          workspaceId: seeded.workspaceId,
        }),
      ).rejects.toMatchObject({ httpStatusCode: 404 })
      expect(await liveChildren(seeded.bundle.id)).toBe(1)

      await connectLinkBundleService.releaseAttempt({
        linkId: attempt.linkId,
        workspaceId: seeded.workspaceId,
        childToken: "cbx_cl_not-the-attempts-token",
      })
      expect(await liveChildren(seeded.bundle.id)).toBe(1)

      // A session is bound: another request won the race for this attempt, so it is left running.
      expect(
        await connectLinkBundleService.releaseAttempt({
          linkId: attempt.linkId,
          workspaceId: seeded.workspaceId,
          childToken: attempt.childToken,
        }),
      ).toBe(true)
      expect(await liveChildren(seeded.bundle.id)).toBe(1)
      const [running] = await db
        .select()
        .from(connectSessionModel)
        .where(eq(connectSessionModel.id, attempt.sessionId))
      expect(running.status).toBe("pending")

      // Without a session the creator can give the attempt up.
      const unstarted = await connectLinkBundleService.createAttempt({
        token: seeded.token,
        provider: "instagram",
      })
      if (unstarted.kind !== "created") {
        throw new Error("a fresh click must mint a new attempt")
      }
      expect(
        await connectLinkBundleService.releaseAttempt({
          linkId: unstarted.link.id,
          workspaceId: seeded.workspaceId,
          childToken: unstarted.token,
        }),
      ).toBe(false)
      expect(await liveChildren(seeded.bundle.id)).toBe(1)
    })

    describe("the browser cookie after the link changes", () => {
      const cookieOf = (linkId: string, nonce: string) => `${linkId}.${nonce}`

      test("a browser that finished an attempt loses its cookie when the link gets a new address (New link)", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
          browserNonce: "nonce-finished",
        })
        await commitConnect({ workspaceId: seeded.workspaceId, ...attempt })
        const cookie = cookieOf(attempt.linkId, "nonce-finished")
        expect((await connectLinkService.findByBrowserCookie(cookie))?.id).toBe(
          attempt.linkId,
        )

        await connectLinkBundleService.rotate({
          id: seeded.bundle.id,
          workspaceId: seeded.workspaceId,
          expectedRevision: seeded.bundle.revision,
        })

        // The continue page derives the link's address from this lookup: no match, no address.
        expect(await connectLinkService.findByBrowserCookie(cookie)).toBe(
          undefined,
        )
      })

      test("a browser that finished an attempt keeps its cookie when the link is turned off, and learns no address", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
          browserNonce: "nonce-finished",
        })
        await commitConnect({ workspaceId: seeded.workspaceId, ...attempt })
        const cookie = cookieOf(attempt.linkId, "nonce-finished")

        await connectLinkBundleService.revoke({
          id: seeded.bundle.id,
          workspaceId: seeded.workspaceId,
        })

        // The continue page uses the match to tell the browser the link is off...
        const child = await connectLinkService.findByBrowserCookie(cookie)
        expect(child?.id).toBe(attempt.linkId)
        const bundle = await connectLinkBundleService.getBundle({
          id: seeded.bundle.id,
          workspaceId: seeded.workspaceId,
        })
        expect(deriveConnectLinkBundleStatus(bundle)).toBe("turned_off")
        // ...and no address can be derived from it.
        await expect(
          connectLinkBundleService.revealToken(bundle),
        ).resolves.toBeNull()
      })

      test("unticking a channel keeps the cookie of the attempt it cancelled, and a later New link clears it", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "instagram",
          browserNonce: "nonce-mid-attempt",
        })
        const cookie = cookieOf(attempt.linkId, "nonce-mid-attempt")

        const edited = await connectLinkBundleService.update({
          id: seeded.bundle.id,
          workspaceId: seeded.workspaceId,
          expectedRevision: seeded.bundle.revision,
          providers: ["messenger"],
          eligibleProviders: ["messenger"],
        })

        const cancelled = await connectLinkService.findByBrowserCookie(cookie)
        expect(cancelled?.id).toBe(attempt.linkId)
        expect(cancelled?.revokedAt).toBeTruthy()

        await connectLinkBundleService.rotate({
          id: seeded.bundle.id,
          workspaceId: seeded.workspaceId,
          expectedRevision: edited.bundle.revision,
        })
        expect(await connectLinkService.findByBrowserCookie(cookie)).toBe(
          undefined,
        )
      })
    })

    describe("an account's deletion versus a Connect click", () => {
      const requestDeletion = (userId: string) =>
        userService.requestAccountDeletion({ actor: { userId }, userId })

      test("deletion first (it holds the user, then asks for the link): the click waits for the user, then finds the link off, never a deadlock", async () => {
        const seeded = await seedBundle()
        const holding = deferred<number>()
        const release = deferred<void>()
        const revokeByIssuerUser =
          connectLinkBundleRepository.revokeByIssuerUser
        const spy = vi
          .spyOn(connectLinkBundleRepository, "revokeByIssuerUser")
          .mockImplementationOnce(async (input, tx) => {
            holding.resolve(await backendPid(tx))
            await release.promise
            return await revokeByIssuerUser(input, tx)
          })
        const deleting = requestDeletion(seeded.ownerId).finally(() =>
          spy.mockRestore(),
        )
        const deletionPid = await holding.promise

        const clicking = connectLinkBundleService.createAttempt({
          token: seeded.token,
          provider: "messenger",
        })
        // Not holding the link while it waits, so releasing the deletion cannot close a cycle.
        await waitForBlockedBy(deletionPid)
        release.resolve()

        await expect(deleting).resolves.toMatchObject({})
        await expect(clicking).rejects.toMatchObject({ httpStatusCode: 410 })
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })

      test("click first (it holds the link and the user's key-share): the deletion waits for it, then revokes the new attempt too", async () => {
        const seeded = await seedBundle()
        const inserted = deferred<number>()
        const release = deferred<void>()
        const createBundleChild =
          connectLinkService.createBundleChild.bind(connectLinkService)
        const spy = vi
          .spyOn(connectLinkService, "createBundleChild")
          .mockImplementationOnce(async (input, tx) => {
            const created = await createBundleChild(input, tx)
            inserted.resolve(await backendPid(tx))
            await release.promise
            return created
          })
        const clicking = connectLinkBundleService
          .createAttempt({ token: seeded.token, provider: "messenger" })
          .finally(() => spy.mockRestore())
        const clickPid = await inserted.promise

        const deleting = requestDeletion(seeded.ownerId)
        await waitForBlockedBy(clickPid)
        release.resolve()

        await expect(clicking).resolves.toMatchObject({ kind: "created" })
        await expect(deleting).resolves.toMatchObject({})
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })
    })

    describe("a workspace token's deletion", () => {
      const seedToken = async (workspaceId: string) => {
        const suffix = createId()
        const [token] = await db
          .insert(workspaceApiTokenModel)
          .values({
            workspaceId,
            tokenHash: `wat-${suffix}`,
            name: "issuer",
            permission: "full",
            tokenPrefix: "cbx_ws_test",
          })
          .returning({ id: workspaceApiTokenModel.id })
        return token.id
      }
      const seedTokenBundle = async () => {
        const { workspaceId } = await seedWorkspace()
        const issuerTokenId = await seedToken(workspaceId)
        const { view, token } = await connectLinkBundleService.create({
          workspaceId,
          providers: ["messenger"],
          eligibleProviders: ["messenger"],
          issuerTokenId,
        })
        return { workspaceId, issuerTokenId, bundle: view.bundle, token }
      }
      const isActive = async (workspaceId: string, id: string) =>
        deriveConnectLinkBundleStatus(
          await connectLinkBundleService.getBundle({ id, workspaceId }),
        ) === "active"

      test("revokes the links the token issued and deletes it", async () => {
        const seeded = await seedTokenBundle()
        await connectLinkBundleService.createAttempt({
          token: seeded.token,
          provider: "messenger",
        })

        await expect(
          workspaceApiTokenService.deleteToken({
            workspaceId: seeded.workspaceId,
            id: seeded.issuerTokenId,
          }),
        ).resolves.toBe(true)

        expect(await isActive(seeded.workspaceId, seeded.bundle.id)).toBe(false)
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })

      test("a token id of ANOTHER workspace revokes nothing there and deletes nothing", async () => {
        const mine = await seedWorkspace()
        const theirs = await seedTokenBundle()
        await connectLinkBundleService.createAttempt({
          token: theirs.token,
          provider: "messenger",
        })

        await expect(
          workspaceApiTokenService.deleteToken({
            workspaceId: mine.workspaceId,
            id: theirs.issuerTokenId,
          }),
        ).resolves.toBe(false)

        expect(await isActive(theirs.workspaceId, theirs.bundle.id)).toBe(true)
        expect(await liveChildren(theirs.bundle.id)).toBe(1)
        const [stillThere] = await db
          .select({ id: workspaceApiTokenModel.id })
          .from(workspaceApiTokenModel)
          .where(eq(workspaceApiTokenModel.id, theirs.issuerTokenId))
        expect(stillThere).toBeDefined()
      })

      test("a session insert holding its issuer token and the deletion revoking its attempt never deadlock, in either order", async () => {
        const seeded = await seedTokenBundle()
        const attempt = await connectLinkBundleService.createAttempt({
          token: seeded.token,
          provider: "messenger",
        })
        if (attempt.kind !== "created") {
          throw new Error("a fresh click must mint a new attempt")
        }
        const sessionInserted = deferred<number>()
        const releaseInsert = deferred<void>()
        // The session insert: FOR KEY SHARE on its issuer token, then on its
        // attempt. It stays open (uncommitted) while the deletion runs.
        const inserting = db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '5s'`)
          await tx.insert(connectSessionModel).values({
            workspaceId: seeded.workspaceId,
            provider: "messenger",
            purpose: "connect",
            connectLinkId: attempt.link.id,
            actorTokenId: seeded.issuerTokenId,
            stateNonceHash: `nonce-${createId()}`,
            status: "pending",
            nextAction: { type: "open_url", url: "https://p.example/oauth" },
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          })
          sessionInserted.resolve(await backendPid(tx))
          await releaseInsert.promise
        })
        const insertPid = await sessionInserted.promise

        const deleting = workspaceApiTokenService.deleteToken({
          workspaceId: seeded.workspaceId,
          id: seeded.issuerTokenId,
        })
        // The deletion waits for the insert (it needs the token's row lock) ...
        await waitForBlockedBy(insertPid)
        releaseInsert.resolve()
        // ... and both finish: Postgres would abort one with 40P01 on a cycle.
        await expect(inserting).resolves.toBeUndefined()
        await expect(deleting).resolves.toBe(true)
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })

      test("Connect click holding the link versus the token's deletion, link first: the deletion waits for it, never a deadlock", async () => {
        const seeded = await seedTokenBundle()
        const inserted = deferred<number>()
        const release = deferred<void>()
        const createBundleChild =
          connectLinkService.createBundleChild.bind(connectLinkService)
        const spy = vi
          .spyOn(connectLinkService, "createBundleChild")
          .mockImplementationOnce(async (input, tx) => {
            const created = await createBundleChild(input, tx)
            inserted.resolve(await backendPid(tx))
            await release.promise
            return created
          })
        // Holds the link (FOR NO KEY UPDATE) and the child's key-share on the token.
        const clicking = connectLinkBundleService
          .createAttempt({ token: seeded.token, provider: "messenger" })
          .finally(() => spy.mockRestore())
        const holderPid = await inserted.promise

        const deleting = workspaceApiTokenService.deleteToken({
          workspaceId: seeded.workspaceId,
          id: seeded.issuerTokenId,
        })
        await waitForBlockedBy(holderPid)
        release.resolve()

        await expect(clicking).resolves.toMatchObject({ kind: "created" })
        await expect(deleting).resolves.toBe(true)
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })

      test("Connect click versus the token's deletion, deletion first: the click waits for the token holding nothing, then finds the link off", async () => {
        const seeded = await seedTokenBundle()
        const locked = deferred<number>()
        const release = deferred<void>()
        const lock = workspaceApiTokenRepository.lockByIdForWorkspace.bind(
          workspaceApiTokenRepository,
        )
        const spy = vi
          .spyOn(workspaceApiTokenRepository, "lockByIdForWorkspace")
          .mockImplementationOnce(async (input, tx) => {
            const found = await lock(input, tx)
            locked.resolve(await backendPid(tx))
            await release.promise
            return found
          })
        // The deletion holds the token and has not yet asked for the link.
        const deleting = workspaceApiTokenService
          .deleteToken({
            workspaceId: seeded.workspaceId,
            id: seeded.issuerTokenId,
          })
          .finally(() => spy.mockRestore())
        const deletionPid = await locked.promise

        // The click takes the issuer first: it waits here without the link.
        const clicking = connectLinkBundleService.createAttempt({
          token: seeded.token,
          provider: "messenger",
        })
        await waitForBlockedBy(deletionPid)
        release.resolve()

        await expect(deleting).resolves.toBe(true)
        await expect(clicking).rejects.toMatchObject({ httpStatusCode: 410 })
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })

      test("Connect click paused between its issuer lock and its link lock, versus the token's deletion: both finish, never a deadlock", async () => {
        const seeded = await seedTokenBundle()
        const issuerLocked = deferred<void>()
        const release = deferred<void>()
        const lockIssuers =
          connectLinkBundleRepository.lockIssuersForKeyShare.bind(
            connectLinkBundleRepository,
          )
        const spy = vi
          .spyOn(connectLinkBundleRepository, "lockIssuersForKeyShare")
          .mockImplementationOnce(async (input, tx) => {
            const exist = await lockIssuers(input, tx)
            issuerLocked.resolve()
            await release.promise
            return exist
          })
        // The click holds the token's key-share and not yet the link.
        const clicking = connectLinkBundleService
          .createAttempt({ token: seeded.token, provider: "messenger" })
          .finally(() => spy.mockRestore())
        await issuerLocked.promise

        const deleting = workspaceApiTokenService.deleteToken({
          workspaceId: seeded.workspaceId,
          id: seeded.issuerTokenId,
        })
        // The deletion needs the token exclusively, so it must wait for the click
        // before taking the link: were it to take the link first, the click would
        // wait for it while it waits for the click's key-share (a cycle).
        await new Promise((wake) => setTimeout(wake, 300))
        release.resolve()

        await expect(clicking).resolves.toMatchObject({ kind: "created" })
        await expect(deleting).resolves.toBe(true)
        expect(await liveChildren(seeded.bundle.id)).toBe(0)
      })

      test("a one-off link's session insert versus the token's deletion revoking that link: the insert waits for the deletion, then fails on the deleted token, never a deadlock", async () => {
        const { workspaceId } = await seedWorkspace()
        const issuerTokenId = await seedToken(workspaceId)
        const link = await connectLinkRepository.insert({
          workspaceId,
          provider: "messenger",
          tokenHash: `legacy-${createId()}`,
          tokenPrefix: "cbx_cl_test",
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          issuerTokenId,
        })
        const revoked = deferred<number>()
        const release = deferred<void>()
        const revokeByIssuerToken = connectLinkRepository.revokeByIssuerToken
        const spy = vi
          .spyOn(connectLinkRepository, "revokeByIssuerToken")
          .mockImplementationOnce(async (input, tx) => {
            const count = await revokeByIssuerToken(input, tx)
            revoked.resolve(await backendPid(tx))
            await release.promise
            return count
          })
        // The deletion holds the token and has revoked the link (child row locked).
        const deleting = workspaceApiTokenService
          .deleteToken({ workspaceId, id: issuerTokenId })
          .finally(() => spy.mockRestore())
        const deletionPid = await revoked.promise

        // A session insert references both rows: it waits on the token, holding nothing.
        const inserting = db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '10s'`)
          await tx.insert(connectSessionModel).values({
            workspaceId,
            provider: "messenger",
            purpose: "connect",
            connectLinkId: link.id,
            actorTokenId: issuerTokenId,
            stateNonceHash: `nonce-${createId()}`,
            status: "pending",
            nextAction: { type: "open_url", url: "https://p.example/oauth" },
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          })
        })
        const insertOutcome = inserting.then(
          () => "inserted",
          (err: { cause?: { code?: string } }) => err.cause?.code ?? "failed",
        )
        await waitForBlockedBy(deletionPid)
        release.resolve()

        await expect(deleting).resolves.toBe(true)
        // A foreign-key violation (the token is gone), not 40P01 (deadlock).
        expect(await insertOutcome).toBe("23503")
      })

      test("an attempt being revoked does not hold up a session insert that references it", async () => {
        const seeded = await seedTokenBundle()
        const attempt = await connectLinkBundleService.createAttempt({
          token: seeded.token,
          provider: "messenger",
        })
        if (attempt.kind !== "created") {
          throw new Error("a fresh click must mint a new attempt")
        }
        const revoking = deferred<void>()
        const releaseRevoke = deferred<void>()
        const revoked = db.transaction(async (tx) => {
          await connectLinkBundleRepository.lockById(
            { id: seeded.bundle.id, workspaceId: seeded.workspaceId },
            tx,
          )
          await connectLinkBundleRepository.revokeUnfinishedChildren(
            { workspaceId: seeded.workspaceId, bundleId: seeded.bundle.id },
            tx,
          )
          revoking.resolve()
          await releaseRevoke.promise
        })
        await revoking.promise

        // With the attempt row locked FOR UPDATE this would wait for the
        // revoke, holding the token's key-share lock; deleting the token
        // behind it is the deadlock. It must not wait at all.
        await db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '1s'`)
          await tx.insert(connectSessionModel).values({
            workspaceId: seeded.workspaceId,
            provider: "messenger",
            purpose: "connect",
            connectLinkId: attempt.link.id,
            actorTokenId: seeded.issuerTokenId,
            stateNonceHash: `nonce-${createId()}`,
            status: "pending",
            nextAction: { type: "open_url", url: "https://p.example/oauth" },
            expiresAt: new Date(Date.now() + 10 * 60 * 1000),
          })
        })
        releaseRevoke.resolve()
        await revoked
      })
    })

    describe("a failed attempt of a standing link", () => {
      test("never fills the live-attempt cap: failure after failure, a fresh attempt can always start", async () => {
        const seeded = await seedBundle()
        const rounds = CONNECT_LINK_BUNDLE_MAX_LIVE_ATTEMPTS + 2

        for (let round = 0; round < rounds; round += 1) {
          const attempt = await seedAttemptWithSession({
            ...seeded,
            provider: "messenger",
            browserNonce: `nonce-${round}`,
          })
          // What a denied or failed callback does (connections' failSession).
          await connectLinkBundleService.finishFailedAttempt({
            linkId: attempt.linkId,
            sessionId: attempt.sessionId,
          })
          await connectLinkService.releaseSession({
            id: attempt.linkId,
            sessionId: attempt.sessionId,
          })
        }

        expect(await liveChildren(seeded.bundle.id)).toBe(0)
        await expect(
          connectLinkBundleService.createAttempt({
            token: seeded.token,
            provider: "messenger",
          }),
        ).resolves.toMatchObject({ kind: "created" })
      })

      test("the browser still resolves its failed attempt (the cookie is kept), but the attempt is ended", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
          browserNonce: "nonce-failed",
        })

        await connectLinkBundleService.finishFailedAttempt({
          linkId: attempt.linkId,
          sessionId: attempt.sessionId,
        })

        const found = await connectLinkBundleService.findAttemptByBrowserCookie(
          `${attempt.linkId}.nonce-failed`,
        )
        expect(found?.child.revokedAt).toBeTruthy()
        expect(found?.linkToken).toBe(seeded.token)
      })

      test("a session that is no longer the bound one ends nothing", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
        })

        await connectLinkBundleService.finishFailedAttempt({
          linkId: attempt.linkId,
          sessionId: "1",
        })

        expect(await liveChildren(seeded.bundle.id)).toBe(1)
      })

      test("a one-off link is left retryable", async () => {
        const { workspaceId, ownerId } = await seedWorkspace()
        const { link } = await connectLinkService.create({
          workspaceId,
          provider: "messenger",
          issuerUserId: ownerId,
        })

        await connectLinkBundleService.finishFailedAttempt({
          linkId: link.id,
          sessionId: "1",
        })

        const [after] = await db
          .select({ revokedAt: connectLinkModel.revokedAt })
          .from(connectLinkModel)
          .where(eq(connectLinkModel.id, link.id))
        expect(after.revokedAt).toBeNull()
      })
    })

    describe("the address a browser cookie can read", () => {
      test("returns the link's address together with the attempt while the link is unchanged", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
          browserNonce: "nonce-now",
        })

        const found = await connectLinkBundleService.findAttemptByBrowserCookie(
          `${attempt.linkId}.nonce-now`,
        )

        expect(found).toMatchObject({
          status: "active",
          linkToken: seeded.token,
        })
        expect(found?.child.id).toBe(attempt.linkId)
      })

      test("a nonce saved on an attempt older than the cookie window never matches, even if a clear missed it", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
          browserNonce: "nonce-old",
        })
        await db.execute(
          sql`UPDATE "ConnectLink" SET "createdAt" = now() - make_interval(secs => ${CONNECT_LINK_BUNDLE_COOKIE_WINDOW_SECONDS + 60}) WHERE "id" = ${attempt.linkId}`,
        )

        await expect(
          connectLinkBundleService.findAttemptByBrowserCookie(
            `${attempt.linkId}.nonce-old`,
          ),
        ).resolves.toBeUndefined()
      })

      test("a New link in flight never gives an old cookie the new address: the old pair before it commits, nothing after", async () => {
        const seeded = await seedBundle()
        const attempt = await seedAttemptWithSession({
          ...seeded,
          provider: "messenger",
          browserNonce: "nonce-race",
        })
        const cookie = `${attempt.linkId}.nonce-race`
        const rotateWritten = deferred<void>()
        const commitRotate = deferred<void>()
        const update = connectLinkBundleRepository.update
        const spy = vi
          .spyOn(connectLinkBundleRepository, "update")
          .mockImplementationOnce(async (input, tx) => {
            const row = await update(input, tx)
            rotateWritten.resolve()
            await commitRotate.promise
            return row
          })
        const rotating = connectLinkBundleService
          .rotate({
            id: seeded.bundle.id,
            workspaceId: seeded.workspaceId,
            expectedRevision: seeded.bundle.revision,
          })
          .finally(() => spy.mockRestore())
        await rotateWritten.promise

        // The new token and the cleared nonce are written but not committed: one snapshot sees neither.
        const during =
          await connectLinkBundleService.findAttemptByBrowserCookie(cookie)
        commitRotate.resolve()
        const rotated = await rotating
        const after =
          await connectLinkBundleService.findAttemptByBrowserCookie(cookie)

        expect(during?.linkToken).toBe(seeded.token)
        expect(JSON.stringify(during)).not.toContain(rotated.token)
        expect(after).toBeUndefined()
      })
    })
  })
})
