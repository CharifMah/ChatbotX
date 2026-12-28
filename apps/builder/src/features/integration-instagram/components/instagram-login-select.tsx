"use client"

import type { InstagramLoginType } from "@chatbotx.io/integration-instagram/apis/login-type"
import { useRouter } from "next/navigation"
import { AddInstagramDialog } from "./add-instagram-dialog"

type InstagramLoginSelectProps = {
  workspaceId?: string | null
  forceOAuth?: boolean
  loginTypes: readonly InstagramLoginType[]
}

export function InstagramLoginSelect({
  workspaceId,
  forceOAuth,
  loginTypes,
}: InstagramLoginSelectProps) {
  const router = useRouter()

  return (
    <AddInstagramDialog
      forceOAuth={forceOAuth}
      loginTypes={loginTypes}
      onOpenChange={(open) => {
        if (!open) {
          router.back()
        }
      }}
      open={true}
      workspaceId={workspaceId}
    />
  )
}
