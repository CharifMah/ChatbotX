"use client"

import { Button } from "@chatbotx.io/ui/components/ui/button"
import {
  type UseMutationOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import {
  CopyIcon,
  Loader2Icon,
  type LucideIcon,
  PowerOffIcon,
  RefreshCwIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"
import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { useClipboard } from "@/hooks/use-clipboard"
import { orpc } from "@/lib/orpc/query"
import {
  useInvalidateConnectLinks,
  useReportConnectLinkError,
} from "../lib/use-connect-link-feedback"
import type { ConnectLinkBundleResource } from "../schema/bundle-resource"

/** What an action needs to name and address a link: `revision` makes a stale tab fail instead of overwrite. */
type ConnectLinkTarget = Pick<
  ConnectLinkBundleResource,
  "id" | "name" | "revision"
>

type ConnectLinkActionProps = {
  workspaceId: string
  link: ConnectLinkTarget
  /** In a list every row repeats the same words, so a screen reader also hears whose link it is. */
  nameInLabel?: boolean
  /** A save is still running: the revision on screen is about to change. */
  disabled?: boolean
}

const useActionLabel = ({ link, nameInLabel }: ConnectLinkActionProps) => {
  const t = useTranslations("connectLinkDialog")
  return (action: string) =>
    nameInLabel ? t("actionFor", { action, name: link.name }) : undefined
}

/** The URL is a credential, so a list never holds it: it is read when Copy is pressed. */
export function CopyLinkButton(props: ConnectLinkActionProps) {
  const { workspaceId, link } = props
  const t = useTranslations("connectLinkDialog")
  const tCommon = useTranslations()
  const queryClient = useQueryClient()
  const { handleCopyLater } = useClipboard()
  const invalidate = useInvalidateConnectLinks()
  const reportError = useReportConnectLinkError()
  const ariaLabel = useActionLabel(props)
  const [isPending, setIsPending] = useState(false)

  const copy = async () => {
    setIsPending(true)
    try {
      // Started inside the click: Safari needs the clipboard write to begin here, not after the fetch.
      const detail = queryClient.fetchQuery(
        orpc.connectLinkBundlesAPI.get.queryOptions({
          input: { workspaceId, id: link.id },
          staleTime: 0,
        }),
      )
      const settled = detail.then(
        (found) => ({ found }),
        (error: unknown) => ({ error }),
      )
      const copied = await handleCopyLater(detail.then((found) => found.url))
      if (copied) {
        return
      }
      const result = await settled
      if ("error" in result) {
        await reportError(result.error)
      } else if (result.found.url) {
        toast.error(t("copyFailed"))
      } else {
        // Turned off or expired meanwhile: this row is out of date.
        toast.error(t("errorUnavailable"))
        await invalidate()
      }
    } finally {
      setIsPending(false)
    }
  }

  return (
    <Button
      aria-label={ariaLabel(tCommon("actions.copy"))}
      disabled={isPending}
      onClick={copy}
      size="sm"
      type="button"
      variant="outline"
    >
      {isPending ? (
        <Loader2Icon aria-hidden className="animate-spin" />
      ) : (
        <CopyIcon aria-hidden />
      )}
      {tCommon("actions.copy")}
    </Button>
  )
}

/** A button that opens a confirm dialog and, once confirmed, runs one mutation on the link. */
function ConfirmedLinkAction<TData, TVariables>({
  Icon,
  label,
  buttonVariant,
  buttonClassName,
  disabled,
  ariaLabel,
  dialog,
  mutationOptions,
  variables,
  doneMessage,
  onDone,
}: {
  Icon: LucideIcon
  label: string
  buttonVariant: "outline" | "ghost"
  buttonClassName?: string
  disabled?: boolean
  ariaLabel?: string
  dialog: { title: string; description: string; confirmLabel: string }
  mutationOptions: UseMutationOptions<TData, Error, TVariables>
  variables: TVariables
  doneMessage: string
  onDone?: () => void
}) {
  const [open, setOpen] = useState(false)
  const invalidate = useInvalidateConnectLinks()
  const reportError = useReportConnectLinkError()

  const mutation = useMutation({
    ...mutationOptions,
    onSuccess: async () => {
      setOpen(false)
      toast.success(doneMessage)
      onDone?.()
      await invalidate()
    },
    onError: async (error) => {
      setOpen(false)
      await reportError(error)
    },
  })

  return (
    <>
      <Button
        aria-label={ariaLabel}
        className={buttonClassName}
        disabled={disabled}
        onClick={() => setOpen(true)}
        size="sm"
        type="button"
        variant={buttonVariant}
      >
        <Icon aria-hidden />
        {label}
      </Button>
      <ConfirmDialog
        confirmLabel={dialog.confirmLabel}
        description={dialog.description}
        destructive
        isPending={mutation.isPending}
        onConfirm={() => mutation.mutate(variables)}
        onOpenChange={setOpen}
        open={open}
        title={dialog.title}
      />
    </>
  )
}

export function NewLinkButton(props: ConnectLinkActionProps) {
  const { workspaceId, link } = props
  const t = useTranslations("connectLinkDialog")
  const ariaLabel = useActionLabel(props)

  return (
    <ConfirmedLinkAction
      ariaLabel={ariaLabel(t("newLink"))}
      buttonVariant="outline"
      dialog={{
        title: t("newLinkTitle", { name: link.name }),
        description: t("newLinkDescription"),
        confirmLabel: t("newLinkConfirm"),
      }}
      disabled={props.disabled}
      doneMessage={t("newLinkDone")}
      Icon={RefreshCwIcon}
      label={t("newLink")}
      mutationOptions={orpc.connectLinkBundlesAPI.rotate.mutationOptions()}
      variables={{
        workspaceId,
        id: link.id,
        expectedRevision: link.revision,
      }}
    />
  )
}

export function TurnOffLinkButton({
  onTurnedOff,
  ...props
}: ConnectLinkActionProps & { onTurnedOff?: () => void }) {
  const { workspaceId, link } = props
  const t = useTranslations("connectLinkDialog")
  const ariaLabel = useActionLabel(props)

  return (
    <ConfirmedLinkAction
      ariaLabel={ariaLabel(t("turnOff"))}
      buttonClassName="text-destructive hover:text-destructive"
      buttonVariant="ghost"
      dialog={{
        title: t("turnOffTitle", { name: link.name }),
        description: t("turnOffDescription"),
        confirmLabel: t("turnOffConfirm"),
      }}
      disabled={props.disabled}
      doneMessage={t("turnedOff")}
      Icon={PowerOffIcon}
      label={t("turnOff")}
      mutationOptions={orpc.connectLinkBundlesAPI.revoke.mutationOptions()}
      onDone={onTurnedOff}
      variables={{ workspaceId, id: link.id }}
    />
  )
}
