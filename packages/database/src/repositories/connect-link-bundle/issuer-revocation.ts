import {
  and,
  type DatabaseClient,
  db,
  eq,
  inArray,
  type SQL,
  sql,
} from "../../client"
import { ACTIVE_CONNECT_SESSION_STATUSES } from "../../partials/connection"
import { connectLinkBundleModel, connectLinkModel } from "../../schema"
import { claimableLink } from "../connect-link/repository"
import { connectSessionRepository } from "../connect-session/repository"
import { activeBundle, NOW_SQL } from "./shared"

const ISSUER_REVOKE_BATCH = 100

type RevokedChildren = {
  linkIds: string[]
  sessions: { id: string; workspaceId: string }[]
}

/**
 * Locks the claimable children matched by `where`, revokes them, and reports
 * their bound sessions. The lock is `FOR NO KEY UPDATE`, never `FOR UPDATE`: a
 * session insert takes `FOR KEY SHARE` on its attempt (`connectLinkId`) after
 * `FOR KEY SHARE` on the token that issued it (`actorTokenId`), and a revoke
 * holding the attempt with `FOR UPDATE` while it waits to delete that token
 * would deadlock against it. No key column changes here, so nothing is lost.
 */
export const revokeChildrenWhere = async (
  where: SQL | undefined,
  tx: DatabaseClient,
  options: { keepBrowserNonce?: boolean } = {},
): Promise<RevokedChildren> => {
  const children = await tx
    .select({
      id: connectLinkModel.id,
      workspaceId: connectLinkModel.workspaceId,
      activeSessionId: connectLinkModel.activeSessionId,
    })
    .from(connectLinkModel)
    .where(where)
    .orderBy(connectLinkModel.id)
    .for("no key update")
  if (children.length === 0) {
    return { linkIds: [], sessions: [] }
  }
  const linkIds = children.map((child) => child.id)
  await tx
    .update(connectLinkModel)
    .set({
      revokedAt: sql`now()`,
      activeSessionId: null,
      // An untick keeps the nonce so the browser that was mid-attempt can still be told why.
      ...(options.keepBrowserNonce ? {} : { activeBrowserNonceHash: null }),
    })
    .where(inArray(connectLinkModel.id, linkIds))
  return {
    linkIds,
    sessions: children.flatMap((child) =>
      child.activeSessionId
        ? [{ id: child.activeSessionId, workspaceId: child.workspaceId }]
        : [],
    ),
  }
}

/**
 * Issuer deletion. Lock order is the same as every other writer of a bundle:
 * the bundle rows first, then their children, then the sessions. The legacy
 * `connectLinkRepository.revokeByIssuer*` must run AFTER this, never before:
 * bundle children carry the issuer too, and revoking them first would take
 * the child locks ahead of the bundle lock.
 */
const revokeIssuedBy = async (issuer: SQL | undefined, tx: DatabaseClient) => {
  let revokedBundles = 0
  // Batches of a bounded size: a revoked bundle leaves the predicate, so the
  // loop ends when none is left. Expired links are not touched: nothing can
  // start an attempt on them, and the sweep clears their token.
  for (;;) {
    const bundles = await tx
      .select({
        id: connectLinkBundleModel.id,
        workspaceId: connectLinkBundleModel.workspaceId,
      })
      .from(connectLinkBundleModel)
      .where(and(issuer, activeBundle()))
      .orderBy(connectLinkBundleModel.id)
      .limit(ISSUER_REVOKE_BATCH)
      .for("no key update")
    if (bundles.length === 0) {
      return revokedBundles
    }
    const revoked = await revokeChildrenWhere(
      and(
        inArray(
          connectLinkModel.bundleId,
          bundles.map((bundle) => bundle.id),
        ),
        claimableLink(),
      ),
      tx,
    )
    const byWorkspace = Map.groupBy(revoked.sessions, (s) => s.workspaceId)
    for (const [workspaceId, sessions] of byWorkspace) {
      await connectSessionRepository.cancelActiveByIds(
        {
          workspaceId,
          ids: sessions.map((session) => session.id),
          statuses: [...ACTIVE_CONNECT_SESSION_STATUSES],
        },
        tx,
      )
    }
    await tx
      .update(connectLinkBundleModel)
      .set({
        revokedAt: NOW_SQL(),
        tokenEncrypted: null,
        revision: sql`${connectLinkBundleModel.revision} + 1`,
      })
      .where(
        inArray(
          connectLinkBundleModel.id,
          bundles.map((bundle) => bundle.id),
        ),
      )
    revokedBundles += bundles.length
  }
}

/** Turns off the links an issuer made; the legacy `connectLinkRepository.revokeByIssuer*` must run after these. */
export const issuerRevocationMethods = {
  /** Turns off every active link a user issued (the account is being deleted). */
  async revokeByIssuerUser(
    input: { issuerUserId: string },
    tx: DatabaseClient = db,
  ): Promise<number> {
    return await revokeIssuedBy(
      eq(connectLinkBundleModel.issuerUserId, input.issuerUserId),
      tx,
    )
  },

  /** Turns off every active link a workspace API token issued (the token is being deleted). */
  async revokeByIssuerToken(
    input: { issuerTokenId: string; workspaceId: string },
    tx: DatabaseClient = db,
  ): Promise<number> {
    return await revokeIssuedBy(
      and(
        eq(connectLinkBundleModel.issuerTokenId, input.issuerTokenId),
        eq(connectLinkBundleModel.workspaceId, input.workspaceId),
      ),
      tx,
    )
  },

  /** Turns off every active link a credential issued (e.g. a deleted account token). */
  async revokeByIssuerCredential(
    input: { issuerCredentialId: string },
    tx: DatabaseClient = db,
  ): Promise<number> {
    return await revokeIssuedBy(
      eq(connectLinkBundleModel.issuerCredentialId, input.issuerCredentialId),
      tx,
    )
  },
}
