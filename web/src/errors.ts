/** Turn unknown failures into a message that is safe to display. */
export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'הפעולה נכשלה';
}
