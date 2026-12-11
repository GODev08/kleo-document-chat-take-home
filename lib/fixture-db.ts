import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { PGlite } from '@electric-sql/pglite';
import type { SqlClient, SqlRow } from '@/lib/db';

/**
 * Fixture-mode database: an in-memory Postgres (PGlite) with pgvector and the
 * real db/schema.sql applied, exposed through the same tagged-template /
 * `query` / `transaction` surface as the Neon client. Every query in lib/db.ts
 * runs unchanged against it. Data lives only as long as the process.
 *
 * PGlite is a dev dependency, imported with `webpackIgnore` so it is never
 * bundled into the production build; it is only loaded in fixture mode.
 */

declare global {
  var kleoFixtureDatabase: Promise<PGlite> | undefined;
}

async function openDatabase(): Promise<PGlite> {
  const { PGlite } = await import(/* webpackIgnore: true */ '@electric-sql/pglite');
  const { vector } = await import(/* webpackIgnore: true */ '@electric-sql/pglite-pgvector');
  const db = await PGlite.create({ extensions: { vector } });
  await db.exec(await readFile(path.join(process.cwd(), 'db', 'schema.sql'), 'utf8'));
  return db;
}

/** Shared on globalThis so dev-server module reloads keep the same data. */
function database(): Promise<PGlite> {
  globalThis.kleoFixtureDatabase ??= openDatabase();
  return globalThis.kleoFixtureDatabase;
}

/**
 * Like Neon's query promises, a query only runs when awaited, so a list of them
 * can be handed to `transaction` and executed there instead.
 */
class FixtureQuery implements PromiseLike<SqlRow[]> {
  private result: Promise<SqlRow[]> | undefined;

  constructor(
    readonly text: string,
    readonly params: unknown[],
  ) {}

  then<A = SqlRow[], B = never>(
    onFulfilled?: ((rows: SqlRow[]) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    this.result ??= database().then(async (db) => (await db.query<SqlRow>(this.text, this.params)).rows);
    return this.result.then(onFulfilled, onRejected);
  }
}

/** sql`... ${a} ... ${b}` becomes "... $1 ... $2" with [a, b] as parameters. */
function fromTemplate(strings: TemplateStringsArray, values: unknown[]): FixtureQuery {
  const text = strings.reduce((sql, part, index) => `${sql}$${index}${part}`);
  return new FixtureQuery(text, values);
}

export function createFixtureSql(): SqlClient {
  return Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => fromTemplate(strings, values),
    {
      query: (text: string, params: unknown[] = []) => new FixtureQuery(text, params),
      transaction: async (queries: PromiseLike<SqlRow[]>[]) => {
        const db = await database();
        return db.transaction(async (tx) => {
          const results: SqlRow[][] = [];
          for (const query of queries) {
            if (!(query instanceof FixtureQuery)) {
              throw new Error('Fixture transactions only accept queries built by the fixture client.');
            }
            results.push((await tx.query<SqlRow>(query.text, query.params)).rows);
          }
          return results;
        });
      },
    },
  );
}
