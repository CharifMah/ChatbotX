"use client"
import { Button } from "@chatbotx.io/ui/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@chatbotx.io/ui/components/ui/dialog"
import { Skeleton } from "@chatbotx.io/ui/components/ui/skeleton"
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import { useFormatter, useTranslations } from "next-intl"
import { useState } from "react"
import { client } from "@/lib/orpc/orpc"
import { orpc } from "@/lib/orpc/query"
import { useInvalidateIntelligence } from "../hooks/use-intelligence"
import { intelligenceErrorKey } from "../lib/error-key"
import type { IntelligenceResource } from "../schema/resource"

const stateKeys = {
  pending: "pending",
  running: "running",
  completed: "completed",
  failed: "failed",
  disabled: "disabled",
  invalidated: "sourceUnavailable",
} as const
const outcomeKeys = {
  RESOLVED: "resolved",
  PARTIALLY_RESOLVED: "partiallyResolved",
  UNRESOLVED: "unresolved",
  WAITING_CUSTOMER: "waitingCustomer",
  WAITING_BUSINESS: "waitingBusiness",
  ABANDONED: "abandoned",
  UNKNOWN: "unknown",
} as const
const priorityKeys = {
  URGENT: "urgent",
  HIGH: "high",
  MEDIUM: "medium",
  LOW: "low",
  NONE: "none",
} as const

export function InsightsPanel({
  workspaceId,
  conversationId,
}: {
  workspaceId: string
  conversationId: string
}) {
  const t = useTranslations("conversationIntelligence")
  const format = useFormatter()
  const query = useQuery(
    orpc.conversationIntelligenceAPI.get.queryOptions({
      input: { workspaceId, id: conversationId },
      refetchInterval: 5000,
      refetchOnWindowFocus: "always",
    }),
  )
  const [confirm, setConfirm] = useState(false)
  const [previewState, setPreviewState] = useState<IntelligenceResource | null>(
    null,
  )
  if (query.isError) {
    return (
      <div className="space-y-2 p-3 text-sm" role="alert">
        <p>{t("readError")}</p>
        <Button onClick={() => query.refetch()} variant="outline">
          {t("reload")}
        </Button>
      </div>
    )
  }
  if (!query.data) {
    return <Skeleton className="m-3 h-40" />
  }
  const state = query.data
  const analysis = state.analysis
  let statusKey: (typeof stateKeys)[keyof typeof stateKeys] | "empty" =
    "disabled"
  if (state.enabled) {
    statusKey = state.episode ? stateKeys[state.episode.jobState] : "empty"
  }
  return (
    <div className="space-y-4 p-3 text-sm leading-relaxed">
      <div className="text-muted-foreground" role="status">
        {t(statusKey)}
        {state.episode?.errorCode && (
          <p>
            {t(
              intelligenceErrorKey({
                data: { reason: state.episode.errorCode },
              }),
            )}
          </p>
        )}
        {state.stale && <p>{t("stale")}</p>}
        {state.sourceUnavailable && <p>{t("sourceUnavailable")}</p>}
      </div>
      {!state.enabled && state.canAnalyze && (
        <Link
          className="text-primary underline"
          href={`/space/${workspaceId}/settings/conversation-intelligence`}
        >
          {t("manage")}
        </Link>
      )}
      {state.episode && state.enabled && (
        <p className="text-muted-foreground text-xs">
          {t("due", {
            date: format.dateTime(state.episode.dueAt, {
              dateStyle: "short",
              timeStyle: "short",
            }),
          })}
        </p>
      )}
      {state.canAnalyze && (
        <Button
          className="w-full"
          disabled={
            !(state.enabled && state.episode) || state.sourceUnavailable
          }
          onClick={() => {
            setPreviewState(state)
            setConfirm(true)
          }}
          variant="outline"
        >
          {t("analyzeNow")}
        </Button>
      )}
      {analysis && (
        <>
          <h2 className="font-semibold text-base">{analysis.output.title}</h2>
          <p className="text-muted-foreground text-xs">
            {format.dateTime(analysis.analyzedAt, {
              dateStyle: "short",
              timeStyle: "short",
            })}{" "}
            · <bdi>{analysis.model}</bdi>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md border p-2">
              <p className="text-muted-foreground text-xs">{t("outcome")}</p>
              <p>{t(outcomeKeys[analysis.output.outcome])}</p>
            </div>
            <div className="rounded-md border p-2">
              <p className="text-muted-foreground text-xs">{t("priority")}</p>
              <p>{t(priorityKeys[analysis.output.priority])}</p>
            </div>
          </div>
          {analysis.output.nextAction && (
            <section>
              <h3 className="font-medium">{t("nextAction")}</h3>
              <p className="whitespace-pre-wrap break-words">
                {analysis.output.nextAction}
              </p>
            </section>
          )}
          <section>
            <h3 className="font-medium">{t("summary")}</h3>
            <p className="whitespace-pre-wrap break-words">
              {analysis.output.summary}
            </p>
            <EvidenceLinks
              analysisId={analysis.id}
              conversationId={conversationId}
              refs={analysis.output.refs}
              workspaceId={workspaceId}
            />
          </section>
          <section className="space-y-2">
            <h3 className="font-medium">{t("intents")}</h3>
            {analysis.output.intents.map((intent) => (
              <div
                className="border-s-2 ps-3"
                key={`${intent.label}-${intent.refs.join("-")}`}
              >
                <p className="font-medium">{intent.label}</p>
                <p>{intent.description}</p>
                <p className="text-muted-foreground text-xs">
                  {t(outcomeKeys[intent.outcome])}
                </p>
                <EvidenceLinks
                  analysisId={analysis.id}
                  conversationId={conversationId}
                  refs={intent.refs}
                  workspaceId={workspaceId}
                />
              </div>
            ))}
          </section>
          <p className="text-muted-foreground text-xs">
            {t("coverage", {
              included: analysis.coverage.included,
              total: analysis.coverage.eligible,
            })}
            {analysis.coverage.partial && <> {t("partial")}</>}
          </p>
        </>
      )}
      <AnalyzeNowDialog
        conversationId={conversationId}
        onOpenChange={setConfirm}
        open={confirm}
        state={previewState ?? state}
        workspaceId={workspaceId}
      />
    </div>
  )
}

function EvidenceLinks({
  workspaceId,
  conversationId,
  analysisId,
  refs,
}: {
  workspaceId: string
  conversationId: string
  analysisId: string
  refs: string[]
}) {
  const t = useTranslations("conversationIntelligence")
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const open = async (referenceId: string) => {
    setBusy(true)
    try {
      const result = await client.conversationIntelligenceAPI.getEvidence({
        workspaceId,
        id: conversationId,
        analysisId,
        referenceId,
      })
      setPreview(result.text)
      window.dispatchEvent(
        new CustomEvent("ci-evidence", {
          detail: { conversationId, messageId: result.messageId },
        }),
      )
    } catch {
      setPreview(t("sourceUnavailable"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-1">
      <div className="flex flex-wrap gap-1">
        {refs.map((ref, index) => (
          <Button
            className="h-6 px-1 text-xs"
            disabled={busy}
            key={ref}
            onClick={() => open(ref)}
            variant="link"
          >
            {t("source", { number: index + 1 })}
          </Button>
        ))}
      </div>
      {preview && (
        <blockquote className="border-s-2 ps-2 text-muted-foreground text-xs">
          {preview}
        </blockquote>
      )}
    </div>
  )
}

function AnalyzeNowDialog({
  state,
  workspaceId,
  conversationId,
  open,
  onOpenChange,
}: {
  state: IntelligenceResource
  workspaceId: string
  conversationId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations("conversationIntelligence")
  const tc = useTranslations("actions")
  const format = useFormatter()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const invalidate = useInvalidateIntelligence()
  const analyze = async () => {
    if (!state.episode) {
      return
    }
    setBusy(true)
    setResult(null)
    try {
      const response = await client.conversationIntelligenceAPI.analyze({
        workspaceId,
        id: conversationId,
        episodeId: state.episode.id,
        expectedSourceRevision: state.episode.sourceRevision,
        expectedSettingsVersion: state.settingsVersion,
      })
      const labels = {
        reused: "reused",
        queued: "queued",
        running: "running",
      } as const
      setResult(t(labels[response.disposition]))
      await invalidate()
    } catch (error) {
      setResult(t(intelligenceErrorKey(error)))
      await invalidate()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("analyzeNow")}</DialogTitle>
          <DialogDescription>{t("manualHint")}</DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          {t("messageCount", {
            count: state.episode?.eligibleMessageCount ?? 0,
          })}
        </p>
        <p className="text-sm">
          {t("coverage", {
            included: state.preview.included,
            total: state.episode?.eligibleMessageCount ?? 0,
          })}
        </p>
        {state.preview.firstMessageAt && state.preview.lastMessageAt && (
          <p className="text-muted-foreground text-xs">
            {format.dateTime(new Date(state.preview.firstMessageAt), {
              dateStyle: "short",
              timeStyle: "short",
            })}
            {" – "}
            {format.dateTime(new Date(state.preview.lastMessageAt), {
              dateStyle: "short",
              timeStyle: "short",
            })}
          </p>
        )}
        <p className="text-muted-foreground text-sm">
          {state.preview.charge === "none" ? t("reused") : t("fees")}
        </p>
        {state.preview.blockedReason && (
          <p role="alert">
            {t(
              intelligenceErrorKey({
                data: { reason: state.preview.blockedReason },
              }),
            )}
          </p>
        )}
        {result && (
          <p className="text-sm" role="status">
            {result}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={busy}
            onClick={() => onOpenChange(false)}
            variant="outline"
          >
            {tc("cancel")}
          </Button>
          <Button
            disabled={
              busy ||
              !state.episode ||
              !state.enabled ||
              !state.canAnalyze ||
              !!state.preview.blockedReason
            }
            onClick={analyze}
          >
            {busy ? t("running") : t("analyzeNow")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
