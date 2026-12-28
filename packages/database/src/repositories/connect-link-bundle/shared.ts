import { and, eq, getTableColumns, inArray, type SQL, sql } from "../../client"
import type { IntegrationType } from "../../partials/integration"
import { connectLinkBundleModel, connectLinkModel } from "../../schema"
import type { ConnectLinkBundleModel } from "../../types"
import { claimableLink } from "../connect-link/repository"

/**
 * A bundle as every reader sees it: never the token hash or its ciphertext.
 * Only `findTokenEncrypted` and the key-rotation helpers read those.
 */
export type ConnectLinkBundleRow = Omit<
  ConnectLinkBundleModel,
  "tokenHash" | "tokenEncrypted"
>

/** Every column but the token hash and ciphertext. Built on use: importing this module must not evaluate the schema. */
export const bundleColumns = () => {
  const {
    tokenHash: _tokenHash,
    tokenEncrypted: _tokenEncrypted,
    ...columns
  } = getTableColumns(connectLinkBundleModel)
  return columns
}

/** "Now" for the writers; a list page is evaluated at a fixed `asOf` instead. */
export const NOW_SQL = () => sql`clock_timestamp()`

export const activeBundle = (at: SQL = NOW_SQL()) =>
  sql`${connectLinkBundleModel.revokedAt} IS NULL AND (${connectLinkBundleModel.expiresAt} IS NULL OR ${connectLinkBundleModel.expiresAt} > ${at})`

export const unfinishedChildren = (input: {
  workspaceId: string
  bundleId: string
  providers?: IntegrationType[]
}) =>
  and(
    eq(connectLinkModel.workspaceId, input.workspaceId),
    eq(connectLinkModel.bundleId, input.bundleId),
    claimableLink(),
    input.providers
      ? inArray(connectLinkModel.provider, input.providers)
      : undefined,
  )
