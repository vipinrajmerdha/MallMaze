"use strict";

const { Pool } = require("pg");
const { log } = require("../observability/logger");

let sharedPool = null;

function createPool(connectionString = process.env.DATABASE_URL) {
  const url = String(connectionString || "").trim();
  if (!url) return null;
  const isLocal = url.includes("localhost") || url.includes("127.0.0.1");
  const pool = new Pool({
    connectionString: url,
    max: Math.max(2, Number(process.env.PG_POOL_MAX || 20)),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 10_000),
    ssl: isLocal ? false : { rejectUnauthorized: false }
  });

  pool.on("error", (err) => {
    log("error", "pg_pool_error", { message: err.message });
  });
  return pool;
}

function getPool() {
  if (!sharedPool) sharedPool = createPool();
  return sharedPool;
}

async function query(text, params = [], opts = {}) {
  const pool = opts.pool || getPool();
  if (!pool) throw new Error("DATABASE_URL is not configured");
  const started = Date.now();
  const res = await pool.query(text, params);
  const ms = Date.now() - started;
  if (ms >= Number(process.env.PG_SLOW_QUERY_MS || 250)) {
    log("warn", "pg_slow_query", { duration_ms: ms, rows: res.rowCount, sql: String(text).slice(0, 140) });
  }
  return res;
}

/**
 * Runs a function inside a single ACID PostgreSQL transaction.
 * Automatically commits on success and rolls back on any error.
 */
async function withTransaction(fn, opts = {}) {
  const pool = opts.pool || getPool();
  if (!pool) throw new Error("DATABASE_URL is not configured");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore rollback errors after broken connection
    }
    throw err;
  } finally {
    client.release();
  }
}

async function checkReadiness(pool = getPool()) {
  if (!pool) return { ok: false, error: "DATABASE_URL not configured" };
  const started = Date.now();
  try {
    await pool.query("SELECT 1");
    return {
      ok: true,
      latency_ms: Date.now() - started,
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount
    };
  } catch (err) {
    return { ok: false, error: err.message, latency_ms: Date.now() - started };
  }
}

module.exports = { createPool, getPool, query, withTransaction, checkReadiness };
