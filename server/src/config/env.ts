import { config } from "dotenv";
config();

export const env = {
  corsOrigin: (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(","),
  dbHost: process.env.DB_HOST ?? "127.0.0.1",       // evita 'localhost'
  dbPort: Number(process.env.DB_PORT ?? "3310"),   // <-- PUERTO DE MARIADB
  dbUser: process.env.DB_USER ?? "root",
  dbPassword: process.env.DB_PASSWORD ?? "",
  dbName: process.env.DB_DATABASE ?? process.env.DB_NAME ?? "sat_acme",
  jwtSecret: process.env.JWT_SECRET ?? "",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",
  uploadDir: process.env.UPLOAD_DIR ?? "./uploads",
  satEncKey: process.env.SAT_ENC_KEY ?? "",
};

// Log de arranque útil
console.log(`[ENV] DB ${env.dbHost}:${env.dbPort} user=${env.dbUser} database=${env.dbName}`);
