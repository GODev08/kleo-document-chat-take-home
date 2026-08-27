/** Small helpers so routes return safe messages and log useful context. */

export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}

/**
 * useChat surfaces the raw response body as the error message, so chat-route
 * failures are returned as plain text rather than JSON.
 */
export function textError(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

/** Logs server-side detail without leaking it (or any secret) to the client. */
export function logServerError(context: string, error: unknown): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(`[${context}] ${detail}`);
  if (error instanceof Error && error.cause) {
    const cause = error.cause;
    console.error(`[${context}] cause:`, cause instanceof Error ? cause.message : cause);
  }
}
