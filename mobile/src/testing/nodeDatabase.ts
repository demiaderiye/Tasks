/// <reference types="node" />
/**
 * The part of expo-sqlite's async API the repositories and migrations use, backed by
 * Node's built-in SQLite, so tests run the app's real SQL (an ORDER BY, a migration or a
 * JSON update can only be checked by executing it). Test-only.
 *
 * By default one in-memory connection. With `path`, it behaves like expo-sqlite across
 * connections: a WAL file database where each exclusive transaction runs on a connection
 * of its own after a deferred BEGIN, and no busy timeout, so concurrent writers meet
 * SQLite's "database is locked" exactly as on a device. `beforeStatement` lets a test act
 * at a precise point of a transaction.
 */
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';
import { DatabaseSync } from 'node:sqlite';

export interface NodeDatabaseOptions {
  path?: string;
  beforeStatement?: (sql: string, connection: 'main' | 'transaction') => void;
}

type Params = (string | number | null)[];

function connectionApi(
  sqlite: DatabaseSync,
  connection: 'main' | 'transaction',
  options: NodeDatabaseOptions,
) {
  const before = (sql: string) => options.beforeStatement?.(sql, connection);
  return {
    execAsync: async (sql: string) => {
      before(sql);
      sqlite.exec(sql);
    },
    runAsync: async (sql: string, params: SQLiteBindValue[] = []) => {
      before(sql);
      return sqlite.prepare(sql).run(...(params as Params));
    },
    getAllAsync: async (sql: string, params: SQLiteBindValue[] = []) => {
      before(sql);
      return sqlite.prepare(sql).all(...(params as Params));
    },
    getFirstAsync: async (sql: string, params: SQLiteBindValue[] = []) => {
      before(sql);
      return sqlite.prepare(sql).get(...(params as Params)) ?? null;
    },
  };
}

export function nodeDatabase(options: NodeDatabaseOptions = {}): SQLiteDatabase {
  const { path } = options;
  const sqlite = new DatabaseSync(path ?? ':memory:');
  const main = connectionApi(sqlite, 'main', options);
  const db = {
    ...main,
    closeAsync: async () => sqlite.close(),
    withExclusiveTransactionAsync: async (task: (txn: unknown) => Promise<void>) => {
      // expo-sqlite opens a new connection per exclusive transaction; in memory there is
      // only one, but the transaction still gets an object of its own, as on a device.
      const connection = path ? new DatabaseSync(path) : sqlite;
      const txn = connectionApi(connection, 'transaction', options);
      connection.exec('BEGIN');
      try {
        await task(txn);
        connection.exec('COMMIT');
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      } finally {
        if (connection !== sqlite) connection.close();
      }
    },
  };
  return db as unknown as SQLiteDatabase;
}
