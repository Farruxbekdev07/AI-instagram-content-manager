import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  // From the Trigger.dev dashboard; not a secret, but specific to your account.
  project: process.env.TRIGGER_PROJECT_REF ?? "",
  dirs: ["./trigger"],
  // Compute time per attempt. Waiting between status checks is not counted.
  maxDuration: 300,
  build: {
    // Server modules import "server-only", which resolves to nothing under this condition.
    conditions: ["react-server"],
  },
});
