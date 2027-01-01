import { beforeEach } from "vitest";
import { resetCircuits } from "@/server/ai/circuit-breaker";

// The breaker lives in process memory; one test's outage must not affect the next.
beforeEach(() => resetCircuits());

// A DSN in the developer's shell must never make a test report to the real Sentry project.
delete process.env.SENTRY_DSN;
