type LogFields = Record<string, string | number | boolean>;
type LogLevel = "info" | "warn" | "error";

const safeCode = /^[A-Za-z0-9_.-]{1,40}$/;

/**
 * Only the error class and code are recorded. Messages and stacks are left out
 * on purpose: they can carry signed URLs, credentials or user content.
 */
function describeError(error: unknown): LogFields {
  if (!(error instanceof Error)) return { errorName: typeof error };
  const fields: LogFields = { errorName: error.name };
  const source = error as { code?: unknown; cause?: { code?: unknown } | null };
  const code = source.code ?? source.cause?.code;
  if (typeof code === "string" && safeCode.test(code)) fields.errorCode = code;
  return fields;
}

function write(level: LogLevel, event: string, fields: LogFields) {
  console[level](JSON.stringify({ ...fields, level, event, time: new Date().toISOString() }));
}

export const logger = {
  info: (event: string, fields: LogFields = {}) => write("info", event, fields),
  warn: (event: string, fields: LogFields = {}) => write("warn", event, fields),
  error: (event: string, error?: unknown, fields: LogFields = {}) => write("error", event, { ...fields, ...(error === undefined ? {} : describeError(error)) }),
};
