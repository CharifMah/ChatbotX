import type { AudiencePoint } from "@chatbotx.io/analytics"
import { describe, expect, test } from "vitest"
import {
  audienceMetricPoints,
  hasAudienceSeriesData,
} from "../src/utils/audience-series"
import { formatNumber, formatSignedNumber } from "../src/utils/format-number"

const point = (
  day: string,
  overrides: Partial<Omit<AudiencePoint, "day">> = {},
): AudiencePoint => ({
  day,
  followersCount: null,
  followerGainCount: null,
  reachCount: null,
  profileViewCount: null,
  engagementCount: null,
  impressionCount: null,
  postEngagementCount: null,
  ...overrides,
})

describe("hasAudienceSeriesData", () => {
  test("is false on an empty series and on a series where every day is null", () => {
    expect(hasAudienceSeriesData([])).toBe(false)
    expect(
      hasAudienceSeriesData([point("2026-10-01"), point("2026-10-02")]),
    ).toBe(false)
  })

  test("is true as soon as one day reported a metric", () => {
    expect(
      hasAudienceSeriesData([
        point("2026-10-01"),
        point("2026-10-02", { reachCount: 0 }),
      ]),
    ).toBe(true)
  })
})

describe("audienceMetricPoints", () => {
  test("drops null days instead of turning them into zeros", () => {
    const series = [
      point("2026-10-01", { followersCount: 120, followerGainCount: 4 }),
      point("2026-10-02", { followersCount: 124 }),
      point("2026-10-03", { followersCount: 130, followerGainCount: 6 }),
    ]

    expect(audienceMetricPoints(series, "followersCount")).toEqual([
      { day: "2026-10-01", value: 120 },
      { day: "2026-10-02", value: 124 },
      { day: "2026-10-03", value: 130 },
    ])
    expect(audienceMetricPoints(series, "followerGainCount")).toEqual([
      { day: "2026-10-01", value: 4 },
      { day: "2026-10-03", value: 6 },
    ])
  })

  test("keeps genuine zeros", () => {
    const series = [point("2026-10-01", { profileViewCount: 0 })]

    expect(audienceMetricPoints(series, "profileViewCount")).toEqual([
      { day: "2026-10-01", value: 0 },
    ])
  })
})

describe("formatNumber / formatSignedNumber", () => {
  test("formats integers for the requested locale", () => {
    expect(formatNumber(1234, "en-US")).toBe("1,234")
    expect(formatNumber(1_234_567, "en-US")).toBe("1,234,567")
  })

  test("keeps the sign on deltas and prints a plain zero", () => {
    expect(formatSignedNumber(12, "en-US")).toBe("+12")
    expect(formatSignedNumber(-3, "en-US")).toBe("-3")
    expect(formatSignedNumber(0, "en-US")).toBe("0")
  })
})
