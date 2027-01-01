import type { Instrumentation } from "next";
import { startErrorMonitoring } from "@/server/error-monitoring";
import { logger } from "@/server/logger";

const safe = (value: unknown) => (typeof value === "string" && /^[A-Za-z0-9_\-./[\]()]{1,120}$/.test(value) ? value : undefined);

/** Starts error monitoring, when it is configured. Reports unusable AI spending settings once at server start; generation itself refuses to run with them. */
export async function register() {
  startErrorMonitoring();
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportAiConfig } = await import("@/server/ai/spending");
    reportAiConfig();
  }
}

/**
 * The hook for unhandled server errors. The logger also forwards them to the
 * monitoring service. Records identifiers only: no messages, URLs or headers.
 */
export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const header = request.headers["x-request-id"];
  const fields = {
    digest: safe((error as { digest?: unknown }).digest),
    requestId: safe(Array.isArray(header) ? header[0] : header),
    route: safe(context.routePath),
    routeType: context.routeType,
    method: request.method,
  };
  logger.error("unhandled_request_error", error, Object.fromEntries(Object.entries(fields).filter((entry): entry is [string, string] => Boolean(entry[1]))));
};
