/**
 * Fixture mode (`KLEO_FIXTURE_MODE=1`) runs the real application — route
 * handlers, SQL, retrieval, citation resolution, persistence and UI — against an
 * in-process Postgres with pgvector (PGlite) and a deterministic scripted model.
 * It needs no API key and no database, and exists for CI, the Playwright smoke
 * test and keyless local review. The UI labels every fixture answer as scripted.
 *
 * It is ignored on Vercel: the in-memory database would not survive across
 * function instances, and the deployed demo must only ever show live answers.
 */
export function isFixtureMode(): boolean {
  return process.env.KLEO_FIXTURE_MODE === '1' && !process.env.VERCEL;
}
