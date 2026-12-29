import { call } from "@orpc/server"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { z } from "zod"

const getOverview = vi.fn()

vi.mock("@chatbotx.io/analytics", () => ({
  audienceOverviewQuerySchema: z.object({
    workspaceId: z.string(),
    from: z.coerce.date(),
    to: z.coerce.date(),
    timezone: z.string(),
    channels: z.array(z.string()).optional(),
    inboxIds: z.array(z.string()).optional(),
  }),
  audienceOverviewResponseSchema: z.object({
    accounts: z.array(z.unknown()),
  }),
  channelAudienceAnalyticsService: { getOverview },
}))
vi.mock("../src/lib/log", () => ({
  logger: { error: vi.fn() },
}))

const { analyticsAudienceRoutes } = await import("../src/routes/audience")

const input = {
  workspaceId: "1",
  from: "2026-10-01T00:00:00.000Z",
  to: "2026-10-07T23:59:59.999Z",
  timezone: "UTC",
  channels: ["facebook"],
  inboxIds: ["inbox-1"],
}

const overview = {
  accounts: [
    {
      inboxId: "inbox-1",
      channel: "facebook",
      name: "Kruel page",
      followersCount: 120,
      followersDelta: 4,
      fansCount: 118,
      followsCount: 2,
      mediaCount: 30,
      followerGainCount: 4,
      reachCount: 900,
      profileViewCount: 40,
      engagementCount: 55,
      impressionCount: 1200,
      postEngagementCount: 20,
      series: [
        {
          day: "2026-10-01",
          followersCount: 116,
          followerGainCount: 2,
          reachCount: 400,
          profileViewCount: null,
          engagementCount: 20,
          impressionCount: 500,
          postEngagementCount: null,
        },
      ],
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("audienceOverviewAnalyticsAPI", () => {
  test("returns the service overview and forwards the query", async () => {
    getOverview.mockResolvedValue(overview)

    const result = await call(
      analyticsAudienceRoutes.audienceOverviewAnalyticsAPI,
      input,
    )

    expect(getOverview).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "1",
        timezone: "UTC",
        channels: ["facebook"],
        inboxIds: ["inbox-1"],
      }),
    )
    expect(result).toEqual({ data: overview })
  })

  test("rethrows service errors", async () => {
    getOverview.mockRejectedValue(new Error("boom"))

    await expect(
      call(analyticsAudienceRoutes.audienceOverviewAnalyticsAPI, input),
    ).rejects.toThrow("boom")
  })
})
