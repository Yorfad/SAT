import { defineConfig } from "vitest/config";

// Las pruebas viven fuera de src/ para que `tsc` (include: src) no las compile en dist/.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    // Cada archivo en su propio proceso: los mocks de BD no se comparten entre archivos
    pool: "forks",
    testTimeout: 20000,
  },
});
