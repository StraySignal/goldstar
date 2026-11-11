import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The event engine uses local time; pin it so results don't depend on the machine
    env: { TZ: "America/Vancouver" },
  },
});
