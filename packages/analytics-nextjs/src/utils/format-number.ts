/** Locale-aware integer formatting for the dashboard's metric tiles. */
export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value)
}

/** Locale-aware formatting that keeps the sign, so a delta reads as `+12` or `-3`. */
export function formatSignedNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { signDisplay: "exceptZero" }).format(
    value,
  )
}
