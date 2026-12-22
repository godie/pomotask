export const MAX_PROJECT_NAME_LENGTH = 200;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 2000;
export const MAX_TASK_TITLE_LENGTH = 200;
export const MAX_TASK_DESCRIPTION_LENGTH = 5000;
export const MAX_TASK_TYPE_LENGTH = 100;
export const MAX_TASK_LOG_MESSAGE_LENGTH = 5000;
export const MAX_TASK_PR_URL_LENGTH = 2000;
export const MAX_TASK_COMMIT_SHA_LENGTH = 100;
export const MAX_TASK_RESULT_TYPE_LENGTH = 100;
export const MAX_TASK_RESULT_PAYLOAD_LENGTH = 10000;
export const MAX_TASK_FAIL_REASON_LENGTH = 5000;
export const MAX_EXTERNAL_ID_LENGTH = 200;

export const MAX_AGENT_NAME_LENGTH = 200;
export const MAX_AGENT_TYPE_LENGTH = 100;
export const MAX_AGENT_CAPABILITIES_COUNT = 50;
export const MAX_AGENT_CAPABILITY_LENGTH = 100;

export const MAX_COMMENT_TYPE_LENGTH = 100;
export const MAX_COMMENT_MESSAGE_LENGTH = 5000;

export const POMOTASK_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "divided",
] as const;

export type PomotaskStatus = (typeof POMOTASK_STATUSES)[number];

export function assertMaxLength(
  value: string | undefined,
  maxLength: number,
  fieldName: string,
): void {
  if (value !== undefined && value.length > maxLength) {
    throw new Error(
      `${fieldName} must be ${String(maxLength)} characters or fewer`,
    );
  }
}

export function assertMaxArrayLength(
  values: readonly string[] | undefined,
  maxItems: number,
  maxItemLength: number,
  fieldName: string,
): void {
  if (values === undefined) return;
  if (values.length > maxItems) {
    throw new Error(
      `${fieldName} must contain ${String(maxItems)} items or fewer`,
    );
  }
  for (const item of values) {
    assertMaxLength(item, maxItemLength, `${fieldName} item`);
  }
}

export function assertValidPomotaskStatus(
  value: string | undefined,
  fieldName = "Task status",
): void {
  if (
    value !== undefined &&
    !(POMOTASK_STATUSES as readonly string[]).includes(value)
  ) {
    throw new Error(
      `${fieldName} must be one of: ${POMOTASK_STATUSES.join(", ")}`,
    );
  }
}
