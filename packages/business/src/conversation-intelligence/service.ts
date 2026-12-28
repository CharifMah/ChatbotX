import type { Transaction } from "@chatbotx.io/database/client"
import {
  type IntelligenceAnalysisRequest,
  type IntelligenceLease,
  type IntelligenceOutput,
  type IntelligenceSettingsInput,
  intelligenceOutput,
  intelligenceSettingsInput,
} from "@chatbotx.io/database/partials"
import { conversationIntelligenceRepository as repository } from "@chatbotx.io/database/repositories"
import type {
  ConversationEpisodeModel,
  MessageModel,
} from "@chatbotx.io/database/types"
import { createId } from "@chatbotx.io/utils"
import { conversationKindOfSource } from "@chatbotx.io/utils/conversation"
import { BaseService } from "../base.service"
import { contactInboxService } from "../contact-inbox/service"
import {
  type ConversationMemberScope,
  conversationMemberScope,
} from "../conversation/member-scope"
import { conversationService } from "../conversation/service"
import { ChatbotXException, notFoundException } from "../errors"
import { messageService } from "../message/service"
import { resolveWorkspaceFreezeReasonById } from "../workspace-lifecycle/with-blocked-owner-guard"
import { manualIntelligenceAuthorized } from "./authorization"
import {
  acceptanceOf,
  boundedContext,
  CI_EPISODE_GAP_MS,
  CI_LEASE_MS,
  CI_MAX_ATTEMPTS,
  CI_MAX_MESSAGES,
  eligibleMessage,
  normalizeIntents,
  sourceOf,
} from "./policy"

const EVIDENCE_REFERENCE = /^m([1-9][0-9]*)$/

export const intelligenceException = (reason: string, status = 422) => {
  const error = new ChatbotXException(
    "Conversation intelligence request refused",
    (
      {
        403: "conversationIntelligenceForbidden",
        409: "conversationIntelligenceConflict",
        503: "conversationIntelligenceUnavailable",
      } as Record<number, string>
    )[status] ?? "conversationIntelligence",
    status,
  )
  error.data = { reason }
  return error
}
export type IntelligenceJob = {
  workspaceId: string
  episodeId: string
  conversationId: string
  sourceRevision: number
  settingsVersion: number
  dueAt: string
}
export type IntelligenceScope = {
  workspaceId: string
  conversationId: string
  scope?: ConversationMemberScope
}

class ConversationIntelligenceService extends BaseService {
  getSettings(workspaceId: string) {
    return repository.settings(workspaceId)
  }

  async assertWritable(workspaceId: string, allowExpired = false) {
    const { freezeReason } = await resolveWorkspaceFreezeReasonById(workspaceId)
    if (freezeReason && !(allowExpired && freezeReason === "ownerBlocked")) {
      throw intelligenceException("quotaExceeded", 403)
    }
  }

  private async activeWorkspace(workspaceId: string, tx: Transaction) {
    const workspace = await repository.workspace(workspaceId, tx)
    if (!workspace || workspace.scheduledDeletionAt) {
      throw intelligenceException("sourceUnavailable", 409)
    }
    return workspace
  }

  async updateSettings(workspaceId: string, input: IntelligenceSettingsInput) {
    const request = intelligenceSettingsInput.parse(input)
    await this.assertWritable(workspaceId)
    return repository.locked(workspaceId, async (tx) => {
      await this.activeWorkspace(workspaceId, tx)
      const current = await repository.settings(workspaceId, tx)
      if ((current?.version ?? 0) !== request.expectedVersion) {
        throw intelligenceException("conflict", 409)
      }
      const enabling = request.enabled && !current?.enabled
      return repository.saveSettings(
        {
          workspaceId,
          enabled: request.enabled,
          version: request.expectedVersion + 1,
          ...(enabling ? { recoveryCursor: null } : {}),
          enabledAt: enabling ? new Date() : (current?.enabledAt ?? null),
          activationVersion:
            (current?.activationVersion ?? 0) + Number(enabling),
          idleSeconds: request.idleSeconds,
          intents: normalizeIntents(request.intents),
          intentDefaultsVersion: 1,
          orderedModels: request.orderedModels,
          reasoning: request.reasoning,
        },
        tx,
      )
    })
  }

  async disable(workspaceId: string, expectedVersion: number) {
    await this.assertWritable(workspaceId, true)
    return repository.locked(workspaceId, async (tx) => {
      await this.activeWorkspace(workspaceId, tx)
      const setting = await repository.settings(workspaceId, tx)
      if ((setting?.version ?? 0) !== expectedVersion) {
        throw intelligenceException("conflict", 409)
      }
      if (setting) {
        await repository.disable(workspaceId, tx)
      }
      return repository.settings(workspaceId, tx)
    })
  }

  async assertAccess(input: IntelligenceScope) {
    const conversation = await conversationService.findByOrFail({
      where: { id: input.conversationId, workspaceId: input.workspaceId },
    })
    if (!conversationMemberScope.allows(input.scope, conversation)) {
      throw notFoundException("Conversation not found")
    }
    return conversation
  }

  toJob(episode: ConversationEpisodeModel): IntelligenceJob {
    return {
      workspaceId: episode.workspaceId,
      conversationId: episode.conversationId,
      episodeId: episode.id,
      sourceRevision: episode.sourceRevision,
      settingsVersion: episode.settingsVersion,
      dueAt: episode.dueAt.toISOString(),
    }
  }

  /** The accepted message is already durable on its shard. No provider calls here. */
  async accept(message: MessageModel): Promise<IntelligenceJob | null> {
    if (!eligibleMessage(message)) {
      return null
    }
    const conversation = await this.assertAccess({
      workspaceId: message.workspaceId,
      conversationId: message.conversationId,
    })
    if (conversationKindOfSource(conversation.sourceId) !== "direct") {
      return null
    }
    const contactInbox = await contactInboxService.findByIdForWorkspace({
      workspaceId: message.workspaceId,
      id: message.contactInboxId,
    })
    if (!contactInbox || contactInbox.channel === "smtp") {
      return null
    }
    return repository.locked(message.workspaceId, async (tx) => {
      await this.activeWorkspace(message.workspaceId, tx)
      const setting = await repository.settings(message.workspaceId, tx)
      if (!(setting?.enabled && setting.enabledAt)) {
        return null
      }
      const acceptance = acceptanceOf(message, setting.enabledAt)
      if (!acceptance) {
        return null
      }
      const acceptedAt = new Date(acceptance.acceptedAt)
      const source = await sourceOf(message, acceptance.acceptedAt)
      let episode: ConversationEpisodeModel | null = await repository.current(
        message.workspaceId,
        message.conversationId,
        tx,
      )
      if (
        episode &&
        !episode.closedAt &&
        (episode.activationVersion !== setting.activationVersion ||
          acceptedAt.getTime() - episode.lastEligibleAt.getTime() >=
            CI_EPISODE_GAP_MS)
      ) {
        await repository.updateEpisode(
          message.workspaceId,
          episode.id,
          {
            closedAt: acceptedAt,
            closeReason:
              episode.activationVersion === setting.activationVersion
                ? "idleGap"
                : "activationChanged",
          },
          tx,
        )
        episode = null
      }
      if (episode?.closedAt) {
        episode = null
      }
      if (episode?.sources.some((ref) => ref.id === message.id)) {
        return null
      }
      // Provenance's original acceptance time prevents old retries displaced
      // from the bounded window from incrementing the revision again.
      if (
        episode &&
        episode.sources.length >= CI_MAX_MESSAGES &&
        (acceptance.acceptedAt < (episode.sources[0]?.acceptedAt ?? "") ||
          (acceptance.acceptedAt === episode.sources[0]?.acceptedAt &&
            message.id.localeCompare(episode.sources[0].id) < 0))
      ) {
        return null
      }
      const lastEligibleAt = new Date(
        Math.max(acceptedAt.getTime(), episode?.lastEligibleAt.getTime() ?? 0),
      )
      const dueAt = new Date(
        lastEligibleAt.getTime() + setting.idleSeconds * 1000,
      )
      const sources = [...(episode?.sources ?? []), source]
        .sort(
          (a, b) =>
            a.acceptedAt.localeCompare(b.acceptedAt) ||
            a.id.localeCompare(b.id),
        )
        .slice(-CI_MAX_MESSAGES)
      const data = {
        sources,
        lastEligibleAt,
        autoDueAt: dueAt,
        dueAt,
        sourceRevision: (episode?.sourceRevision ?? 0) + 1,
        settingsVersion: setting.version,
        eligibleMessageCount: (episode?.eligibleMessageCount ?? 0) + 1,
        attempts: 0,
        manualRequest: null,
        errorCode: null,
        jobState: "pending" as const,
      }
      const saved = episode
        ? await repository.updateEpisode(
            message.workspaceId,
            episode.id,
            data,
            tx,
          )
        : await repository.insertEpisode(
            {
              ...data,
              workspaceId: message.workspaceId,
              conversationId: message.conversationId,
              contactId: conversation.contactId,
              inboxId: contactInbox.inboxId,
              activationVersion: setting.activationVersion,
              activationStartedAt: setting.enabledAt,
              startedAt: acceptedAt,
            },
            tx,
          )
      return this.toJob(saved)
    })
  }

  private async refreshSources(
    episode: ConversationEpisodeModel,
    tx: Transaction,
  ) {
    const sources: ConversationEpisodeModel["sources"] = []
    let changed = false
    for (const source of episode.sources) {
      const message = await messageService.findById({
        workspaceId: episode.workspaceId,
        id: source.id,
        createdAt: new Date(source.createdAt),
      })
      if (
        !message ||
        message.conversationId !== episode.conversationId ||
        !eligibleMessage(message)
      ) {
        changed = true
        continue
      }
      const current = await sourceOf(message, source.acceptedAt)
      if (current.hash !== source.hash) {
        changed = true
      }
      sources.push(current)
    }
    if (!changed) {
      return episode
    }
    const now = new Date()
    const setting = await repository.settings(episode.workspaceId, tx)
    const dueAt = new Date(now.getTime() + (setting?.idleSeconds ?? 600) * 1000)
    return repository.updateEpisode(
      episode.workspaceId,
      episode.id,
      {
        sources,
        sourceRevision: episode.sourceRevision + 1,
        attempts: 0,
        eligibleMessageCount: Math.max(
          sources.length,
          episode.eligibleMessageCount -
            episode.sources.length +
            sources.length,
        ),
        manualRequest: null,
        latestAnalysisId: null,
        lastEligibleAt: now,
        dueAt,
        autoDueAt: dueAt,
        jobState: sources.length ? "pending" : "invalidated",
        errorCode: sources.length ? null : "sourceUnavailable",
      },
      tx,
    )
  }

  async readSources(
    episode: ConversationEpisodeModel,
    sources = episode.sources,
  ) {
    const messages = await Promise.all(
      sources.map(async (source) => {
        const message = await messageService.findById({
          workspaceId: episode.workspaceId,
          id: source.id,
          createdAt: new Date(source.createdAt),
        })
        if (
          !message ||
          message.conversationId !== episode.conversationId ||
          !eligibleMessage(message) ||
          (await sourceOf(message, source.acceptedAt)).hash !== source.hash
        ) {
          return null
        }
        return { source, text: message.text ?? "", sender: message.senderType }
      }),
    )
    return messages.some((message) => message === null)
      ? null
      : messages.filter((message) => message !== null)
  }

  async context(episode: ConversationEpisodeModel) {
    const sources = await this.readSources(episode)
    return sources ? boundedContext(sources) : null
  }

  async get(input: IntelligenceScope) {
    await this.assertAccess(input)
    const settings = await repository.settings(input.workspaceId)
    const episode = await repository.current(
      input.workspaceId,
      input.conversationId,
    )
    const latest = episode?.latestAnalysisId
      ? await repository.latest(
          input.workspaceId,
          episode.id,
          episode.latestAnalysisId,
        )
      : null
    const valid =
      latest &&
      episode &&
      intelligenceOutput.safeParse(latest.output).success &&
      (await this.readSources(episode, latest.sources))
    const context = episode ? await this.context(episode) : null
    const reusable = !!(
      valid &&
      latest &&
      episode &&
      latest.sourceRevision === episode.sourceRevision &&
      latest.settingsVersion === settings?.version
    )
    let blockedReason: string | null = null
    if (!settings?.enabled) {
      blockedReason = "disabled"
    } else if (
      !episode ||
      episode.activationVersion !== settings.activationVersion
    ) {
      blockedReason = "empty"
    } else if (!context?.length) {
      blockedReason = "sourceUnavailable"
    } else if (!reusable && episode.attempts >= CI_MAX_ATTEMPTS) {
      blockedReason = "attemptBudgetExhausted"
    }
    return {
      preview: {
        included: context?.length ?? 0,
        characters:
          context?.reduce((total, message) => total + message.text.length, 0) ??
          0,
        firstMessageAt: context?.[0]?.source.createdAt ?? null,
        lastMessageAt: context?.at(-1)?.source.createdAt ?? null,
        charge: reusable ? ("none" as const) : ("usageBased" as const),
        blockedReason,
      },
      enabled: settings?.enabled ?? false,
      settingsVersion: settings?.version ?? 0,
      episode: episode
        ? {
            id: episode.id,
            sourceRevision: episode.sourceRevision,
            settingsVersion: episode.settingsVersion,
            eligibleMessageCount: episode.eligibleMessageCount,
            dueAt: episode.dueAt,
            autoDueAt: episode.autoDueAt,
            jobState: settings?.enabled
              ? episode.jobState
              : ("disabled" as const),
            errorCode: episode.errorCode,
            attempts: episode.attempts,
          }
        : null,
      analysis: valid ? latest : null,
      stale: !!(
        latest &&
        episode &&
        (latest.sourceRevision !== episode.sourceRevision ||
          latest.settingsVersion !== settings?.version)
      ),
      sourceUnavailable: !!latest && !valid,
    }
  }

  async request(
    input: IntelligenceScope & IntelligenceAnalysisRequest & { actor: string },
  ) {
    await this.assertAccess(input)
    await this.assertWritable(input.workspaceId)
    return repository.locked(input.workspaceId, async (tx) => {
      await this.activeWorkspace(input.workspaceId, tx)
      const settings = await repository.settings(input.workspaceId, tx)
      const episode = await repository.current(
        input.workspaceId,
        input.conversationId,
        tx,
      )
      if (!settings?.enabled) {
        throw intelligenceException("disabled")
      }
      if (
        !episode ||
        episode.activationVersion !== settings.activationVersion
      ) {
        throw intelligenceException("empty")
      }
      if (
        episode.id !== input.episodeId ||
        episode.sourceRevision !== input.expectedSourceRevision ||
        settings.version !== input.expectedSettingsVersion
      ) {
        throw intelligenceException("conflict", 409)
      }
      if (
        !(
          (await repository.sourceAvailable(
            input.workspaceId,
            episode.inboxId,
            tx,
          )) && (await this.readSources(episode))
        )
      ) {
        throw intelligenceException("sourceUnavailable")
      }
      const analysis = episode.latestAnalysisId
        ? await repository.latest(
            input.workspaceId,
            episode.id,
            episode.latestAnalysisId,
            tx,
          )
        : null
      if (
        analysis?.sourceRevision === episode.sourceRevision &&
        analysis.settingsVersion === settings.version
      ) {
        return {
          disposition: "reused" as const,
          analysisId: analysis.id,
          job: this.toJob(episode),
        }
      }
      if (
        episode.processingSnapshot &&
        new Date(episode.processingSnapshot.until) > new Date()
      ) {
        return {
          disposition: "running" as const,
          analysisId: null,
          job: this.toJob(episode),
        }
      }
      if (episode.attempts >= CI_MAX_ATTEMPTS) {
        throw intelligenceException("attemptBudgetExhausted")
      }
      const at = new Date()
      const updated = await repository.updateEpisode(
        input.workspaceId,
        episode.id,
        {
          settingsVersion: settings.version,
          dueAt: at,
          jobState: "pending",
          manualRequest: {
            at: at.toISOString(),
            actor: input.actor,
            sourceRevision: episode.sourceRevision,
            settingsVersion: settings.version,
          },
        },
        tx,
      )
      return {
        disposition: "queued" as const,
        analysisId: null,
        job: this.toJob(updated),
      }
    })
  }

  async claim(job: IntelligenceJob) {
    await this.assertWritable(job.workspaceId)
    return repository.locked(job.workspaceId, async (tx) => {
      const workspace = await this.activeWorkspace(job.workspaceId, tx)
      const setting = await repository.settings(job.workspaceId, tx)
      const episode = await repository.episode(
        job.workspaceId,
        job.episodeId,
        tx,
      )
      if (
        !(setting?.enabled && episode) ||
        episode.activationVersion !== setting.activationVersion ||
        episode.sourceRevision !== job.sourceRevision ||
        setting.version !== job.settingsVersion ||
        episode.jobState === "completed" ||
        episode.attempts >= CI_MAX_ATTEMPTS ||
        episode.dueAt > new Date()
      ) {
        return null
      }
      if (
        episode.processingSnapshot &&
        new Date(episode.processingSnapshot.until) > new Date()
      ) {
        return null
      }
      if (
        episode.manualRequest &&
        !(await manualIntelligenceAuthorized(episode))
      ) {
        await repository.updateEpisode(
          job.workspaceId,
          episode.id,
          {
            manualRequest: null,
            dueAt: episode.autoDueAt,
          },
          tx,
        )
        return null
      }
      if (await repository.hasActiveLease(job.workspaceId, tx)) {
        return null
      }
      if (
        !(await repository.sourceAvailable(
          job.workspaceId,
          episode.inboxId,
          tx,
        ))
      ) {
        await repository.updateEpisode(
          job.workspaceId,
          episode.id,
          { jobState: "invalidated", errorCode: "sourceUnavailable" },
          tx,
        )
        return null
      }
      const lease: IntelligenceLease = {
        id: createId(),
        until: new Date(Date.now() + CI_LEASE_MS).toISOString(),
        sourceRevision: episode.sourceRevision,
        settingsVersion: setting.version,
        attempt: episode.attempts + 1,
        origin: episode.manualRequest ? "manual" : "automatic",
        language: workspace.language,
      }
      const updated = await repository.updateEpisode(
        job.workspaceId,
        episode.id,
        {
          processingSnapshot: lease,
          attempts: lease.attempt,
          jobState: "running",
          errorCode: null,
        },
        tx,
      )
      return { episode: updated, setting, lease }
    })
  }

  finish(
    job: IntelligenceJob,
    lease: IntelligenceLease,
    result: {
      output: IntelligenceOutput
      model: string
      usage: { inputTokens: number; outputTokens: number }
    },
  ) {
    return repository.locked(job.workspaceId, async (tx) => {
      await this.activeWorkspace(job.workspaceId, tx)
      const setting = await repository.settings(job.workspaceId, tx)
      const episode = await repository.episode(
        job.workspaceId,
        job.episodeId,
        tx,
      )
      if (!episode || episode.processingSnapshot?.id !== lease.id) {
        return null
      }
      const sources = await this.readSources(episode)
      const authorized =
        !!(await repository.sourceAvailable(
          job.workspaceId,
          episode.inboxId,
          tx,
        )) &&
        (lease.origin !== "manual" ||
          (await manualIntelligenceAuthorized(episode)))
      if (
        !(authorized && setting?.enabled) ||
        setting.version !== lease.settingsVersion ||
        episode.sourceRevision !== lease.sourceRevision ||
        new Date(lease.until) <= new Date() ||
        !sources
      ) {
        await repository.updateEpisode(
          job.workspaceId,
          episode.id,
          {
            processingSnapshot: null,
            ...(sources
              ? {}
              : {
                  errorCode: "sourceUnavailable",
                  jobState: "invalidated",
                  latestAnalysisId: null,
                }),
          },
          tx,
        )
        return null
      }
      const selected = boundedContext(sources)
      const output = intelligenceOutput.parse(result.output)
      const permittedRefs = new Set(selected.map((_, index) => `m${index + 1}`))
      if (
        [
          ...output.refs,
          ...output.intents.flatMap((intent) => intent.refs),
        ].some((ref) => !permittedRefs.has(ref))
      ) {
        throw intelligenceException("invalidOutput")
      }
      const analysis = await repository.insertAnalysis(
        {
          workspaceId: job.workspaceId,
          episodeId: episode.id,
          sourceRevision: lease.sourceRevision,
          settingsVersion: lease.settingsVersion,
          versionNo: await repository.nextVersion(episode.id, tx),
          contentLanguage: lease.language,
          output,
          sources: selected.map((message) => message.source),
          coverage: {
            eligible: episode.eligibleMessageCount,
            included: selected.length,
            omitted: episode.eligibleMessageCount - selected.length,
            partial: selected.length < episode.eligibleMessageCount,
          },
          model: result.model,
          triggerOrigin: lease.origin,
          requestedBy: episode.manualRequest?.actor ?? null,
          operationId: `ci-${episode.id}-${lease.sourceRevision}-${lease.settingsVersion}-${lease.attempt}`,
          usage: result.usage,
        },
        tx,
      )
      await repository.updateEpisode(
        job.workspaceId,
        episode.id,
        {
          latestAnalysisId: analysis.id,
          jobState: "completed",
          processingSnapshot: null,
          errorCode: null,
        },
        tx,
      )
      return analysis
    })
  }

  fail(
    job: IntelligenceJob,
    lease: IntelligenceLease,
    reason:
      | "providerError"
      | "modelUnavailable"
      | "invalidOutput"
      | "sourceUnavailable"
      | "quotaExceeded",
  ) {
    return repository.locked(job.workspaceId, async (tx) => {
      const episode = await repository.episode(
        job.workspaceId,
        job.episodeId,
        tx,
      )
      if (!episode || episode.processingSnapshot?.id !== lease.id) {
        return
      }
      const sameRevision = episode.sourceRevision === lease.sourceRevision
      await repository.updateEpisode(
        job.workspaceId,
        episode.id,
        {
          processingSnapshot: null,
          ...(sameRevision
            ? {
                jobState: "failed",
                errorCode: reason,
                dueAt: new Date(Date.now() + 2000 * 2 ** (lease.attempt - 1)),
              }
            : {}),
        },
        tx,
      )
    })
  }

  async evidence(
    input: IntelligenceScope & { analysisId: string; referenceId: string },
  ) {
    const state = await this.get(input)
    if (state.analysis?.id !== input.analysisId || !state.episode) {
      throw notFoundException("Evidence not found")
    }
    const index = EVIDENCE_REFERENCE.exec(input.referenceId)?.[1]
    const source = index ? state.analysis.sources[Number(index) - 1] : null
    if (!source) {
      throw notFoundException("Evidence not found")
    }
    const message = await messageService.findById({
      workspaceId: input.workspaceId,
      id: source.id,
      createdAt: new Date(source.createdAt),
    })
    return {
      messageId: source.id,
      createdAt: source.createdAt,
      text: message?.text ?? null,
    }
  }

  /** Bounded, repeatable scans; never infer provenance for an unmarked message. */
  async reconcileStorage() {
    for (const setting of await repository.recoverySettings()) {
      let recoveryCursor = setting.recoveryCursor
      if (setting.enabled && setting.enabledAt) {
        const rows = await messageService.listIntelligenceRecovery({
          workspaceId: setting.workspaceId,
          enabledAt: setting.enabledAt,
          after: recoveryCursor,
          limit: 100,
        })
        for (const message of rows) {
          await this.accept(message)
        }
        const last = rows.at(-1)
        recoveryCursor =
          rows.length === 100 && last
            ? { createdAt: last.createdAtText, id: last.id }
            : null
      }
      const analyses = await repository.retentionPage(
        setting.workspaceId,
        setting.retentionCursor,
      )
      for (const analysis of analyses) {
        const episode = await repository.episode(
          setting.workspaceId,
          analysis.episodeId,
        )
        if (!(episode && (await this.readSources(episode, analysis.sources)))) {
          await repository.locked(setting.workspaceId, async (tx) => {
            await repository.deleteAnalysis(
              setting.workspaceId,
              analysis.id,
              tx,
            )
            const fresh = await repository.episode(
              setting.workspaceId,
              analysis.episodeId,
              tx,
            )
            if (fresh) {
              await this.refreshSources(fresh, tx)
            }
          })
        }
      }
      await repository.checkpoint(setting.workspaceId, setting.version, {
        recoveryCursor,
        retentionCursor:
          analyses.length === 50 ? (analyses.at(-1)?.id ?? null) : null,
        reconciledAt: new Date(),
      })
    }
  }

  async dueJobs() {
    const rows = await repository.due()
    const jobs: IntelligenceJob[] = []
    for (const { episode } of rows) {
      const job = await repository.locked(episode.workspaceId, async (tx) => {
        const found = await repository.episode(
          episode.workspaceId,
          episode.id,
          tx,
        )
        const current = found ? await this.refreshSources(found, tx) : null
        const setting = await repository.settings(episode.workspaceId, tx)
        if (
          !(current && setting?.enabled) ||
          current.activationVersion !== setting.activationVersion
        ) {
          return null
        }
        if (
          current.processingSnapshot &&
          new Date(current.processingSnapshot.until) > new Date()
        ) {
          return null
        }
        if (current.settingsVersion === setting.version) {
          return this.toJob(current)
        }
        // Reconcile the tuple and timer, preserving the durable attempt budget.
        const dueAt = new Date(
          current.lastEligibleAt.getTime() + setting.idleSeconds * 1000,
        )
        const updated = await repository.updateEpisode(
          episode.workspaceId,
          episode.id,
          {
            settingsVersion: setting.version,
            dueAt,
            autoDueAt: dueAt,
            manualRequest: null,
            processingSnapshot: null,
            jobState: "pending",
          },
          tx,
        )
        return this.toJob(updated)
      })
      if (job) {
        jobs.push(job)
      }
    }
    return jobs
  }
}
export const conversationIntelligenceService =
  new ConversationIntelligenceService()
