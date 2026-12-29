/**
 * Audience of a connected channel account: its profile counts and the daily
 * series of audience metrics. Every number is optional: a channel that cannot
 * read a metric (missing permission, unsupported insight, failed sub-read)
 * reports `null`, never a fake zero.
 */
export type ChannelAudienceAccount = {
  followersCount: number | null
  fansCount: number | null
  followsCount: number | null
  mediaCount: number | null
}

/** One local day of the series; `day` is a YYYY-MM-DD date. */
export type ChannelAudienceDay = {
  day: string
  followersCount: number | null
  followerGainCount: number | null
  reachCount: number | null
  profileViewCount: number | null
  engagementCount: number | null
  impressionCount: number | null
}

export type ChannelAudienceSnapshot = {
  account: ChannelAudienceAccount
  daily: ChannelAudienceDay[]
}
