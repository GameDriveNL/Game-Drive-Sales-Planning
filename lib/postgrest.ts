/**
 * A quoted "contains this text" pattern for use inside a PostgREST `or()`
 * filter, so names holding commas, brackets or quotes stay plain text.
 */
export function quotedContains(text: string): string {
  // `*` is a wildcard to PostgREST and cannot be escaped: match any one character
  const like = text.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_')
  return `"%${like.replace(/[\\"]/g, '\\$&')}%"`
}
