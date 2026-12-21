export const MAX_PROJECT_NAME_LENGTH = 200;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 2000;
export const MAX_TASK_TITLE_LENGTH = 200;
export const MAX_TASK_DESCRIPTION_LENGTH = 5000;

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
