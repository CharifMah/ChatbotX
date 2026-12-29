import { beforeEach, describe, expect, test, vi } from "vitest"

const listInboxes = vi.fn()
const workspaceTimezone = vi.fn()
const syncChannelAudience = vi.fn()
const runExclusive = vi.fn(async ({ fn }: { fn: () => Promise<unknown> }) =>
  fn(),
)
const lockExists = vi.fn()
const info = vi.fn()
const warn = vi.fn()

vi.mock("@chatbotx.io/business", () => ({
  channelAudienceService: { listInboxes, workspaceTimezone },
}))
vi.mock("@chatbotx.io/channel-registry", () => ({ syncChannelAudience }))
vi.mock("@chatbotx.io/redis", async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    distributedLock: { runExclusive },
    distributedStore: { exists: lockExists },
  }
})
vi.mock("@chatbotx.io/logger", () => ({
  getChildLogger: () => ({ info, warn }),
}))

const { runSyncChannelAudience } = await import(
  "../src/schedule/handlers/sync-channel-audience"
)

const LOCK_KEY = "schedule:syncChannelAudience"

beforeEach(() => {
  runExclusive.mockClear()
  listInboxes.mockReset()
  listInboxes.mockResolvedValue([])
  workspaceTimezone.mockReset()
  workspaceTimezone.mockResolvedValue("UTC")
  syncChannelAudience.mockReset()
  syncChannelAudience.mockResolvedValue(true)
  lockExists.mockReset()
  lockExists.mockResolvedValue(false)
  info.mockReset()
  warn.mockReset()
})

describe("runSyncChannelAudience", () => {
  test("runs under the distributed lock", async () => {
    await runSyncChannelAudience()
    expect(runExclusive).toHaveBeenCalledWith(
      expect.objectContaining({
        key: LOCK_KEY,
        retryTimeoutInSeconds: 5,
        timeoutInSeconds: 3600,
      }),
    )
  })

  test("syncs each inbox over a 30-day backfill ending on the workspace's local day", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-03-15T12:00:00.000Z"))
    listInboxes.mockResolvedValue([
      {
        id: "inbox-1",
        workspaceId: "ws-1",
        channel: "instagram",
        name: "IG",
      },
      {
        id: "inbox-2",
        workspaceId: "ws-2",
        channel: "messenger",
        name: "FB",
      },
    ])
    workspaceTimezone.mockImplementation(async (workspaceId: string) =>
      workspaceId === "ws-1" ? "UTC" : "Pacific/Kiritimati",
    )

    await runSyncChannelAudience()

    expect(syncChannelAudience).toHaveBeenCalledWith({
      channel: "instagram",
      inboxId: "inbox-1",
      since: "2026-02-13",
      until: "2026-03-15",
      workspaceId: "ws-1",
    })
    expect(syncChannelAudience).toHaveBeenCalledWith({
      channel: "messenger",
      inboxId: "inbox-2",
      since: "2026-02-14",
      until: "2026-03-16",
      workspaceId: "ws-2",
    })
    vi.useRealTimers()
  })

  test("keeps going when one inbox fails", async () => {
    listInboxes.mockResolvedValue([
      { id: "inbox-1", workspaceId: "ws-1", channel: "instagram", name: "IG" },
      { id: "inbox-2", workspaceId: "ws-1", channel: "messenger", name: "FB" },
    ])
    syncChannelAudience
      .mockRejectedValueOnce(new Error("graph down"))
      .mockResolvedValueOnce(true)

    await expect(runSyncChannelAudience()).resolves.toBeUndefined()

    expect(syncChannelAudience).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith(
      { inboxes: 2, synced: 1 },
      "syncChannelAudience: done",
    )
  })

  test("counts only inboxes that wrote something", async () => {
    listInboxes.mockResolvedValue([
      { id: "inbox-1", workspaceId: "ws-1", channel: "instagram", name: "IG" },
    ])
    syncChannelAudience.mockResolvedValue(false)

    await runSyncChannelAudience()

    expect(info).toHaveBeenCalledWith(
      { inboxes: 1, synced: 0 },
      "syncChannelAudience: done",
    )
  })

  test("skips when another run still holds the lock", async () => {
    const err = Object.assign(new Error("lock held"), {
      name: "LockAcquisitionError",
      code: "LOCK_ACQUISITION_FAILED",
      key: LOCK_KEY,
    })
    runExclusive.mockRejectedValueOnce(err)
    lockExists.mockResolvedValueOnce(true)

    await expect(runSyncChannelAudience()).resolves.toBeUndefined()

    expect(listInboxes).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  test("rethrows a lock error when the lock is gone", async () => {
    const err = Object.assign(new Error("lock held"), {
      name: "LockAcquisitionError",
      code: "LOCK_ACQUISITION_FAILED",
      key: LOCK_KEY,
    })
    runExclusive.mockRejectedValueOnce(err)

    await expect(runSyncChannelAudience()).rejects.toThrow("lock held")
  })
})
