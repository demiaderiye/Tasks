/// <reference types="node" />
/**
 * The part of expo-sqlite's async API the repositories and migrations use, backed by
 * Node's built-in SQLite, so tests run the app's real SQL (an ORDER BY, a migration or a
 * JSON update can only be checked by executing it). Test-only.
 */
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';
import { DatabaseSync } from 'node:sqlite';

export function nodeDatabase(): SQLiteDatabase {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, params: SQLiteBindValue[] = []) =>
      sqlite.prepare(sql).run(...(params as (string | number | null)[])),
    getAllAsync: async (sql: string, params: SQLiteBindValue[] = []) =>
      sqlite.prepare(sql).all(...(params as (string | number | null)[])),
    getFirstAsync: async (sql: string, params: SQLiteBindValue[] = []) =>
      sqlite.prepare(sql).get(...(params as (string | number | null)[])) ?? null,
    withExclusiveTransactionAsync: async (task: (txn: unknown) => Promise<void>) => {
      sqlite.exec('BEGIN');
      try {
        await task(db);
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return db as unknown as SQLiteDatabase;
}
