CREATE TABLE "ChannelAudienceMetricDaily" (
	"workspaceId" bigint,
	"day" date,
	"inboxId" bigint,
	"channel" text NOT NULL,
	"followersCount" bigint,
	"fansCount" bigint,
	"followsCount" bigint,
	"mediaCount" bigint,
	"followerGainCount" bigint,
	"reachCount" bigint,
	"profileViewCount" bigint,
	"engagementCount" bigint,
	"impressionCount" bigint,
	"observedAt" timestamp(6) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ChannelAudienceMetricDaily_pkey" PRIMARY KEY("workspaceId","day","inboxId")
);
--> statement-breakpoint
CREATE INDEX "ChannelAudienceMetricDaily_workspaceId_inboxId_day_idx" ON "ChannelAudienceMetricDaily" ("workspaceId","inboxId","day");--> statement-breakpoint
CREATE INDEX "ChannelAudienceMetricDaily_inboxId_idx" ON "ChannelAudienceMetricDaily" ("inboxId");--> statement-breakpoint
ALTER TABLE "ChannelAudienceMetricDaily" ADD CONSTRAINT "ChannelAudienceMetricDaily_inboxId_Inbox_id_fkey" FOREIGN KEY ("inboxId") REFERENCES "Inbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;