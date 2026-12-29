import { beforeEach } from "vitest";
import { resetCircuits } from "@/server/ai/circuit-breaker";

// The breaker lives in process memory; one test's outage must not affect the next.
beforeEach(() => resetCircuits());
