const reasons = {
  disabled: "disabled",
  empty: "empty",
  sourceUnavailable: "sourceUnavailable",
  modelUnavailable: "modelUnavailable",
  quotaExceeded: "quotaExceeded",
  attemptBudgetExhausted: "attemptBudgetExhausted",
  invalidOutput: "invalidOutput",
  providerError: "providerError",
  recoveryPending: "recoveryPending",
  conflict: "conflict",
  forbidden: "forbidden",
} as const
export function intelligenceErrorKey(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "data" in error &&
    error.data &&
    typeof error.data === "object" &&
    "reason" in error.data &&
    typeof error.data.reason === "string" &&
    Object.hasOwn(reasons, error.data.reason)
  ) {
    return reasons[error.data.reason as keyof typeof reasons]
  }
  return "error"
}
