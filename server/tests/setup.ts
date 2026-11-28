/**
 * Setup global de pruebas.
 *
 * GUARD OBLIGATORIO (constitución sec. 9): los datos de PROVIAL en sat_acme son irreemplazables.
 * Las pruebas SOLO pueden usar la base de datos dedicada `sat_test`. Si alguien exporta otra base
 * en DB_DATABASE, se aborta antes de importar cualquier módulo de la app.
 * Se fija DB_DATABASE=sat_test antes de que config/env.ts ejecute dotenv (dotenv no sobreescribe
 * variables ya definidas), así el `.env` local (que apunta a sat_acme) nunca se usa en pruebas.
 */
export const TEST_DATABASE = "sat_test";

const requested = process.env.DB_DATABASE || process.env.DB_NAME;
if (requested && requested !== TEST_DATABASE) {
  throw new Error(
    `[tests] ABORTADO: DB_DATABASE='${requested}'. Las pruebas solo pueden ejecutarse contra '${TEST_DATABASE}'.`
  );
}

process.env.DB_DATABASE = TEST_DATABASE;
process.env.DB_NAME = TEST_DATABASE;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET_TEST || "test-secret-only-for-vitest";
process.env.JWT_EXPIRES_IN = "1h";
