/**
 * Supabase/PostgREST throws plain objects (not `Error` instances) for database and
 * network failures. Reading only `error.message` on an `Error` therefore used to
 * turn every real cause into a vague fallback like "onbekende fout".
 *
 * This helper extracts the useful text from anything that gets thrown, so the host
 * always sees what actually went wrong.
 */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const parts = [record.message, record.details, record.hint]
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '');
    if (parts.length) return parts.join(' — ');
  }
  return fallback;
}
