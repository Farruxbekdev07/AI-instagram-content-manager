import { logger, setErrorReporter, type LogFields } from "@/server/logger";

/**
 * Sends errors to Sentry, without its SDK: the SDK collects request data, messages and
 * breadcrumbs by default, while here only what is named below ever leaves the server.
 * Never add messages, URLs, headers, or user, workspace and file IDs.
 */
const SENT_FIELDS = ["errorCode", "errorStatus", "digest", "requestId", "correlationId", "route", "routeType", "method", "operation", "stage", "settings", "setting", "scope", "windowHours"];
const safeValue = /^[A-Za-z0-9_\-.,:/[\]()]{1,120}$/;
const safeName = /^[A-Za-z0-9_$.]{1,80}$/;
const TIMEOUT_MS = 3_000;
/** The same error is sent once per period: an outage must not use up the monthly quota. */
const REPEAT_MS = 10 * 60_000;
const MAX_REMEMBERED = 500;
const MAX_FRAMES = 30;

type Env = Record<string, string | undefined>;
type Frame = { function?: string; filename: string; lineno: number; colno: number; in_app: boolean };

function parseDsn(dsn: string) {
  try {
    const url = new URL(dsn);
    const path = /^(.*)\/(\d+)$/.exec(url.pathname);
    if (url.protocol !== "https:" || !/^[A-Za-z0-9]+$/.test(url.username) || !path) return null;
    return { endpoint: `${url.origin}${path[1]}/api/${path[2]}/envelope/`, key: url.username };
  } catch {
    return null;
  }
}

/** Code locations only. The message at the top of a stack is cut off; if it cannot be found, nothing is sent. */
export function stackFrames(error: unknown): Frame[] {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  const message = String(error.message);
  const start = error.stack.indexOf(message);
  if (start < 0) return [];
  const frames: Frame[] = [];
  for (const line of error.stack.slice(start + message.length).split("\n").slice(1)) {
    const match = /^\s+at (?:(.+) \()?(.+):(\d+):(\d+)\)?$/.exec(line);
    // From the project folder on, so the server's own paths stay private.
    const file = match && /(?:^|[\\/])((?:\.next|node_modules|src)[\\/][\w\-.@/\\()[\]]+)$/.exec(match[2]);
    if (!match || !file) continue;
    const filename = file[1].replaceAll("\\", "/");
    const name = match[1] && /^[\w$.<>[\] ]{1,100}$/.test(match[1]) ? match[1] : undefined;
    frames.push({ ...(name ? { function: name } : {}), filename, lineno: Number(match[3]), colno: Number(match[4]), in_app: !filename.includes("node_modules/") });
    if (frames.length === MAX_FRAMES) break;
  }
  // Sentry expects the failing call last.
  return frames.reverse();
}

function createEvent(event: string, error: unknown, fields: LogFields, env: Env) {
  const tags: Record<string, string> = { event };
  for (const name of SENT_FIELDS) {
    const value = fields[name];
    if (value !== undefined && safeValue.test(String(value))) tags[name] = String(value);
  }
  const type = error instanceof Error && safeName.test(error.name) ? error.name : "Error";
  const frames = stackFrames(error);
  const tag = (value: string | undefined) => (value && safeValue.test(value) ? value : undefined);
  return {
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    // Set by Railway itself.
    environment: tag(env.RAILWAY_ENVIRONMENT_NAME) ?? tag(env.NODE_ENV),
    release: tag(env.RAILWAY_GIT_COMMIT_SHA),
    transaction: tags.route,
    tags,
    fingerprint: [event, type, tags.errorCode ?? "", tags.errorStatus ?? "", tags.route ?? "", tags.operation ?? ""],
    exception: { values: [{
      type,
      value: [event, tags.errorCode, tags.errorStatus].filter(Boolean).join(" "),
      mechanism: { type: "auto.log.server", handled: event !== "unhandled_request_error" },
      ...(frames.length ? { stacktrace: { frames } } : {}),
    }] },
  };
}

function createReporter({ endpoint, key }: { endpoint: string; key: string }, env: Env) {
  const sentAt = new Map<string, number>();
  let pausedUntil = 0;
  return async (name: string, error: unknown, fields: LogFields) => {
    try {
      const now = Date.now();
      if (now < pausedUntil) return;
      const event = createEvent(name, error, fields, env);
      const identity = event.fingerprint.join("|");
      if (now - (sentAt.get(identity) ?? -Infinity) < REPEAT_MS) return;
      if (sentAt.size >= MAX_REMEMBERED) sentAt.clear();
      sentAt.set(identity, now);

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_client=studio-server/1.0, sentry_key=${key}` },
        body: [{ event_id: event.event_id, sent_at: new Date(now).toISOString() }, { type: "event" }, event].map((part) => JSON.stringify(part)).join("\n"),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429) pausedUntil = now + (Number(response.headers.get("retry-after")) || 60) * 1000;
      // Not logged as an error: that would be reported again.
      if (!response.ok) logger.warn("error_report_rejected", { status: response.status });
    } catch {
      // Monitoring must never break or slow down the request it reports on.
      logger.warn("error_report_failed");
    }
  };
}

/** Off unless SENTRY_DSN is set. Called at server start, so Trigger.dev tasks never report here. */
export function startErrorMonitoring(env: Env = process.env) {
  setErrorReporter(undefined);
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return false;
  const target = parseDsn(dsn);
  if (!target) {
    logger.warn("sentry_dsn_invalid");
    return false;
  }
  setErrorReporter(createReporter(target, env));
  return true;
}
