import mysql from "mysql2/promise";
import { env } from "./env";

let pool: mysql.Pool | null = null;

/**
 * Pool único de conexión a la base de datos del sistema (instancia aislada, sin multi-tenant).
 */
export function getPool(): mysql.Pool {
  if (!pool) {
    console.log(`[DB] creando pool → ${env.dbHost}:${env.dbPort} db=${env.dbName}`);
    pool = mysql.createPool({
      host: env.dbHost,
      port: env.dbPort,
      user: env.dbUser,
      password: env.dbPassword,
      database: env.dbName,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });
  }
  return pool;
}
