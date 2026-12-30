import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { falAdapter } from "@/server/ai/providers/fal";

const KEY = "key-id-1234:key-secret-5678";
const PROMPT = "A private prompt about a barista";
const MODEL = "acme/video/v1/text-to-video";
const operations = falAdapter.operations!;
const input = { prompt: PROMPT, durationSeconds: 5, aspectRatio: "9:16", resolution: "720p" };

describe("fal refusal log", () => {
  let lines: string[];
  beforeEach(() => {
    vi.stubEnv("FAL_KEY", KEY);
    lines = [];
    vi.spyOn(console, "warn").mockImplementation((line) => void lines.push(String(line)));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers })));
  const submit = () => operations.start({ model: MODEL, input, correlationId: "c-1", idempotencyKey: "k" } as Parameters<typeof operations.start>[0]);

  it("records why fal refused a submission", async () => {
    reply(403, { detail: "User is locked. Reason: Exhausted balance. Top up your balance at https://fal.ai/dashboard/billing" }, { "x-fal-request-id": "req-9", "x-fal-error-type": "forbidden", "x-internal": "hidden" });
    await expect(submit()).rejects.toMatchObject({ stage: "provider_http", httpStatus: 403 });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toMatchObject({
      event: "fal_request_rejected", phase: "submit", httpStatus: 403, model: MODEL, correlationId: "c-1", requestId: "req-9", falErrorType: "forbidden",
      detail: "User is locked. Reason: Exhausted balance. Top up your balance at [link]",
    });
    expect(lines[0]).not.toContain("hidden");
  });

  it("never records the key, an address or a long text", async () => {
    reply(401, { detail: `Key ${KEY} of owner@example.com is invalid; id key-id-1234, secret key-secret-5678, Key other-id:other-secret ${"x".repeat(1000)}` });
    await expect(submit()).rejects.toMatchObject({ httpStatus: 401 });
    expect(lines[0]).not.toMatch(/key-id-1234|key-secret-5678|owner@example|other-secret/);
    expect(JSON.parse(lines[0]).detail.length).toBeLessThanOrEqual(300);
  });

  it.each([
    ["a validation answer", 422, { detail: `bad: ${PROMPT}` }],
    ["a refusal that quotes the prompt", 403, { detail: `Blocked: ${PROMPT}` }],
    ["a structured answer", 403, { detail: [{ input: PROMPT }] }],
    ["an answer that is not JSON", 403, `<html>${PROMPT}</html>`],
  ])("records only the status of %s", async (_name, status, body) => {
    reply(status, body);
    await expect(submit()).rejects.toMatchObject({ httpStatus: status });
    expect(JSON.parse(lines[0])).toMatchObject({ httpStatus: status });
    expect(lines[0]).not.toContain(PROMPT);
    expect(JSON.parse(lines[0])).not.toHaveProperty("detail");
  });

  it("names the step that failed", async () => {
    reply(403, { detail: "Forbidden" });
    await expect(operations.check({ model: MODEL, operationId: "req-1", input, correlationId: "c-2" })).rejects.toMatchObject({ httpStatus: 403 });
    await expect(operations.cancel!({ model: MODEL, operationId: "req-1", correlationId: "c-2" } as Parameters<NonNullable<typeof operations.cancel>>[0])).rejects.toMatchObject({ httpStatus: 403 });
    expect(lines.map((line) => JSON.parse(line).phase)).toEqual(["status", "cancel"]);
  });
});
