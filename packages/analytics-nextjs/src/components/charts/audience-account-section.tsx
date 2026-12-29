"use client"

import type { AudienceAccount } from "@chatbotx.io/analytics"
import { useLocale, useTranslations } from "next-intl"
import {
  audienceMetricPoints,
  hasAudienceSeriesData,
} from "../../utils/audience-series"
import { formatNumber, formatSignedNumber } from "../../utils/format-number"
import { AudienceDailyBarsChart } from "./audience-daily-bars-chart"
import { AudienceFollowersChart } from "./audience-followers-chart"

type Translator = ReturnType<typeof useTranslations>

const EMPTY_VALUE = "—"

const channelLabel = (t: Translator, channel: string): string => {
  if (channel === "messenger") {
    return t("analytics.audience.channels.facebook")
  }
  if (channel === "instagram") {
    return t("analytics.audience.channels.instagram")
  }
  return channel
}

const formatMetric = (value: number | null, locale: string): string =>
  value === null ? EMPTY_VALUE : formatNumber(value, locale)

type AudienceStat = {
  key: string
  label: string
  value: string
  delta?: string
}

export function AudienceAccountSection({
  account,
}: {
  account: AudienceAccount
}) {
  const t = useTranslations()
  const locale = useLocale()

  const hasSeriesData = hasAudienceSeriesData(account.series)
  const followersPoints = audienceMetricPoints(account.series, "followersCount")
  const followerGainPoints = audienceMetricPoints(
    account.series,
    "followerGainCount",
  )
  const postEngagementPoints = audienceMetricPoints(
    account.series,
    "postEngagementCount",
  )
  const engagementCount = account.engagementCount ?? account.postEngagementCount

  const stats: AudienceStat[] = [
    {
      key: "followers",
      label: t("analytics.audience.followers"),
      value: formatMetric(account.followersCount, locale),
      delta:
        account.followersDelta === null
          ? undefined
          : formatSignedNumber(account.followersDelta, locale),
    },
  ]
  if (account.fansCount !== null) {
    stats.push({
      key: "likes",
      label: t("analytics.audience.likes"),
      value: formatNumber(account.fansCount, locale),
    })
  }
  if (account.followsCount !== null) {
    stats.push({
      key: "follows",
      label: t("analytics.audience.follows"),
      value: formatNumber(account.followsCount, locale),
    })
  }
  if (account.mediaCount !== null) {
    stats.push({
      key: "media",
      label: t("analytics.audience.media"),
      value: formatNumber(account.mediaCount, locale),
    })
  }
  if (account.followerGainCount !== null) {
    stats.push({
      key: "followerGain",
      label: t("analytics.audience.newFollowers"),
      value: formatNumber(account.followerGainCount, locale),
    })
  }
  stats.push({
    key: "reach",
    label: t("analytics.audience.reach"),
    value: formatMetric(account.reachCount, locale),
  })
  stats.push({
    key: "profileViews",
    label: t("analytics.audience.profileViews"),
    value: formatMetric(account.profileViewCount, locale),
  })
  if (engagementCount !== null) {
    stats.push({
      key: "engagement",
      label: t("analytics.audience.engagement"),
      value: formatNumber(engagementCount, locale),
    })
  }
  if (account.impressionCount !== null) {
    stats.push({
      key: "impressions",
      label: t("analytics.audience.impressions"),
      value: formatNumber(account.impressionCount, locale),
    })
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-base">{account.name}</h3>
        <span className="rounded-md border px-2 py-0.5 text-muted-foreground text-xs">
          {channelLabel(t, account.channel)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((stat) => (
          <div
            className="flex flex-col gap-1 rounded-md border bg-card p-3"
            key={stat.key}
          >
            <span className="text-muted-foreground text-xs">{stat.label}</span>
            <span className="flex flex-wrap items-baseline gap-2 font-semibold text-base tabular-nums">
              {stat.value}
              {stat.delta === undefined ? null : (
                <span className="font-normal text-muted-foreground text-xs">
                  {stat.delta}
                </span>
              )}
            </span>
          </div>
        ))}
      </div>

      {hasSeriesData ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {followersPoints.length >= 2 ? (
            <AudienceFollowersChart points={followersPoints} />
          ) : null}
          {followerGainPoints.length > 0 ? (
            <AudienceDailyBarsChart
              metricLabel={t("analytics.audience.newFollowers")}
              points={followerGainPoints}
              title={t("analytics.audience.newFollowers")}
            />
          ) : null}
          {postEngagementPoints.length > 0 ? (
            <AudienceDailyBarsChart
              metricLabel={t("analytics.audience.postEngagement")}
              points={postEngagementPoints}
              title={t("analytics.audience.postEngagement")}
            />
          ) : null}
        </div>
      ) : (
        <p
          className="flex min-h-24 items-center justify-center text-muted-foreground text-sm"
          role="status"
        >
          {t("analytics.audience.noData")}
        </p>
      )}
    </section>
  )
}
