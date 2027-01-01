import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestError, register } from "@/instrumentation";
import { startErrorMonitoring, stackFrames } from "@/server/error-monitoring";
import { logger, setErrorReporter } from "@/server/logger";

// ".invalid" never resolves, so even an unmocked request could not leave the machine.
const DSN = "https://publickey@sentry.invalid/prefix/42";
const PRIVATE = ["hunter2", "ali@example.com", "X-Amz-Signature", "mening matnim", "sk-live", "ws-1", "user-1", "asset-1"];
const secretError = () => Object.assign(new Error("postgres://admin:hunter2@db ali@example.com\n    at mening matnim (/src/sk-live.ts:1:2)\nhttps://r2/x?X-Amz-Signature=abc"), { code: "ECONNREFUSED" });

const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
const bodies = () => fetchMock.mock.calls.map(([, init]) => String(init.body));
const sentEvent = (index = 0) => JSON.parse(bodies()[index].split("\n")[2]);
const settled = () => vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());

let lines: string[];
beforeEach(() => {
  lines = [];
  for (const level of ["info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line: string) => void lines.push(line));
  fetchMock.mockReset().mockImplementation(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  setErrorReporter(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("error monitoring", () => {
  it.each([undefined, "", "  "])("is off when the DSN is %j", async (dsn) => {
    vi.stubEnv("SENTRY_DSN", dsn);
    await register();
    logger.error("video_upload_failed", secretError());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines).toHaveLength(1);
  });

  it.each(["nonsense", "http://key@sentry.invalid/1", "https://sentry.invalid/1", "https://key@sentry.invalid/"])("stays off and does not print a malformed DSN: %s", (dsn) => {
    expect(startErrorMonitoring({ SENTRY_DSN: dsn })).toBe(false);
    logger.error("video_upload_failed");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lines.join()).toContain("sentry_dsn_invalid");
    expect(lines.join()).not.toContain(dsn);
  });

  it("reports an unhandled request error through the Next.js hooks, without its URL or headers", async () => {
    vi.stubEnv("SENTRY_DSN", DSN);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "staging");
    vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", "abc123");
    await register();
    await onRequestError(Object.assign(secretError(), { digest: "998877" }), { path: "/stories/1?email=ali@example.com", method: "POST", headers: { cookie: "sk-live", "x-request-id": "req-1" } }, { routerKind: "App Router", routePath: "/stories/[seriesId]", routeType: "action", renderSource: "react-server-components", revalidateReason: undefined });
    await settled();

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://sentry.invalid/prefix/api/42/envelope/");
    expect(init.headers).toMatchObject({ "x-sentry-auth": expect.stringContaining("sentry_key=publickey") });
    const [envelope, item] = bodies()[0].split("\n").map((line) => JSON.parse(line));
    const event = sentEvent();
    expect(item).toEqual({ type: "event" });
    expect(envelope.event_id).toBe(event.event_id);
    expect(event.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(event).toMatchObject({ environment: "staging", release: "abc123", transaction: "/stories/[seriesId]", tags: { digest: "998877", requestId: "req-1", errorCode: "ECONNREFUSED", method: "POST" } });
    expect(event.exception.values[0]).toMatchObject({ type: "Error", value: "unhandled_request_error ECONNREFUSED", mechanism: { handled: false } });
    for (const text of PRIVATE) expect(bodies()[0]).not.toContain(text);
  });

  it("sends only the listed fields of a handled error", async () => {
    startErrorMonitoring({ SENTRY_DSN: DSN });
    logger.error("video_upload_failed", secretError(), { workspaceId: "ws-1", userId: "user-1", assetId: "asset-1", detail: "mening matnim", operation: "prepare", stage: "ali@example.com" });
    await settled();
    expect(sentEvent().tags).toEqual({ event: "video_upload_failed", errorCode: "ECONNREFUSED", operation: "prepare" });
    for (const text of PRIVATE) expect(bodies()[0]).not.toContain(text);
  });

  it("does not trust an error's own name", async () => {
    startErrorMonitoring({ SENTRY_DSN: DSN });
    logger.error("video_upload_failed", Object.assign(new Error("x"), { name: "ali@example.com" }));
    await settled();
    expect(sentEvent().exception.values[0].type).toBe("Error");
    expect(bodies()[0]).not.toContain("ali@example.com");
  });

  it("does not report warnings", () => {
    startErrorMonitoring({ SENTRY_DSN: DSN });
    logger.warn("ai_circuit_open");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a repeated error once in ten minutes", () => {
    vi.useFakeTimers();
    startErrorMonitoring({ SENTRY_DSN: DSN });
    for (let i = 0; i < 5; i++) logger.error("health_check_failed", secretError());
    logger.error("video_upload_failed", secretError());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(10 * 60_000);
    logger.error("health_check_failed", secretError());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("pauses when Sentry asks to", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async () => new Response("", { status: 429, headers: { "retry-after": "120" } }));
    startErrorMonitoring({ SENTRY_DSN: DSN });
    logger.error("first");
    await vi.advanceTimersByTimeAsync(119_000);
    logger.error("second");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    logger.error("second");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("survives an unreachable Sentry without reporting its own failure", async () => {
    fetchMock.mockRejectedValue(new Error("getaddrinfo hunter2"));
    startErrorMonitoring({ SENTRY_DSN: DSN });
    expect(() => logger.error("video_upload_failed", secretError())).not.toThrow();
    await vi.waitFor(() => expect(lines.join()).toContain("error_report_failed"));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(lines.join()).not.toContain("hunter2");
  });
});

describe("stack frames", () => {
  const withStack = (message: string, stack: string) => Object.assign(new Error(message), { stack });

  it("keeps code locations inside the project, failing call last", () => {
    const error = withStack("boom", "Error: boom\n    at async save (/app/.next/server/chunks/12.js:1:200)\n    at C:\\Users\\ali\\src\\server\\a.ts:5:6\n    at query (/app/node_modules/postgres/src/x.js:3:4)\n    at node:internal/process:1:1\n    at evil (https://r2/x?X-Amz-Signature=abc:1:1)");
    expect(stackFrames(error)).toEqual([
      { function: "query", filename: "node_modules/postgres/src/x.js", lineno: 3, colno: 4, in_app: false },
      { filename: "src/server/a.ts", lineno: 5, colno: 6, in_app: true },
      { function: "async save", filename: ".next/server/chunks/12.js", lineno: 1, colno: 200, in_app: true },
    ]);
  });

  it("sends no frames when the message cannot be cut off", () => {
    expect(stackFrames(withStack("changed", "Error: original\n    at x (/src/a.ts:1:2)"))).toEqual([]);
  });
});
