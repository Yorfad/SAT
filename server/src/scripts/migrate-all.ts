import fs from "fs";
import path from "path";
import mysql from "mysql2/promise";
import { env } from "../config/env";

(async () => {
  const conn = await mysql.createConnection({
    host: env.dbHost,
    port: env.dbPort,
    user: env.dbUser,
    password: env.dbPassword,
    database: env.dbName,
    multipleStatements: true,
  });

  const migDir = path.resolve(__dirname, "../migrations");
  const files = fs.readdirSync(migDir).filter(f => f.endsWith(".sql")).sort();
  for (const f of files) {
    const sql = fs.readFileSync(path.join(migDir, f), "utf8");
    console.log(`[migrate ${env.dbName}] applying`, f);
    await conn.query(sql);
  }
  await conn.end();
  console.log(`[OK] Migrado: ${env.dbName}`);
})();
