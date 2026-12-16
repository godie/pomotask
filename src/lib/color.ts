export const DEFAULT_PROJECT_COLOR = "#6366f1";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Check whether a value is a strict 6-digit hex color string (e.g. "#6366f1").
 */
export function isValidHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR_RE.test(value);
}

/**
 * Return `value` only when it matches `/^#[0-9a-fA-F]{6}$/`, otherwise return
 * `fallback` (or `DEFAULT_PROJECT_COLOR` if `fallback` is itself invalid).
 */
export function sanitizeHexColor(
  value: string | null | undefined,
  fallback: string = DEFAULT_PROJECT_COLOR,
): string {
  if (isValidHexColor(value)) {
    return value;
  }
  return isValidHexColor(fallback) ? fallback : DEFAULT_PROJECT_COLOR;
}
