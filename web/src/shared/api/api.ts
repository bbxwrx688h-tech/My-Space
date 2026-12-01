import type { z } from 'zod';
import { Review } from '../../../../shared/model';
import { apiErrorSchema, reviewSchema } from './responseSchemas';
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public review?: Review,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown, schema?: z.ZodType<T>): Promise<T> {
  const response = await fetch(
    '/api/' + path,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-My-Space': '1' },
          body: JSON.stringify(body),
        },
  ).catch(() => {
    throw new Error('לא ניתן להתחבר לשרת. יש לבדוק את החיבור ולנסות שוב.');
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const error = apiErrorSchema.safeParse(payload);
    const review = reviewSchema.safeParse(payload);
    if (response.status === 429)
      throw new ApiError(429, 'בוצעו ניסיונות כניסה רבים. אפשר לנסות שוב בעוד דקה.');
    throw new ApiError(
      response.status,
      response.status >= 500 && response.status !== 503
        ? 'אירעה שגיאה בשרת. יש לנסות שוב.'
        : (error.success && error.data.message) || 'הפעולה נכשלה',
      review.success ? review.data : undefined,
    );
  }
  if (!schema) return response.json();
  const payload: unknown = await response.json().catch(() => null);
  const result = schema.safeParse(payload);
  if (!result.success) throw new Error('התקבלה תשובה לא תקינה מהשרת. יש לנסות שוב.');
  return result.data;
}
