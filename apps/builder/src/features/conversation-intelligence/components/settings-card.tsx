"use client"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import { Card, CardContent } from "@chatbotx.io/ui/components/ui/card"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { SettingRow } from "@/components/setting-row"
import { useIntelligenceSettings } from "../hooks/use-intelligence"

export function IntelligenceSettingsCard({
  workspaceId,
}: {
  workspaceId: string
}) {
  const t = useTranslations("conversationIntelligence")
  const query = useIntelligenceSettings(workspaceId)
  return (
    <Card>
      <CardContent>
        <SettingRow
          description={
            query.isError
              ? t("error")
              : t(query.data?.enabled ? "enabled" : "disabled")
          }
          label={t("title")}
        >
          <Link
            href={`/space/${workspaceId}/settings/conversation-intelligence`}
          >
            <Button variant="outline">{t("manage")}</Button>
          </Link>
        </SettingRow>
      </CardContent>
    </Card>
  )
}
