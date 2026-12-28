import { HTTPException } from 'hono/http-exception';

/** Custom SQLSTATEs from db/SCHEMA.md, mapped to what the app shows. */
const known: Record<string, [number, string]> = {
  UQ001: [429, 'You have used this month’s allowance on your plan.'],
  UQ002: [409, 'Your plan has no room for that.'],
  UQ003: [409, 'That step is not possible for this document right now.'],
  UQ005: [409, 'That can only be cancelled, not changed.'],
  UQ006: [409, 'That was already checked and cannot be edited.'],
  UQ007: [409, 'That reminder cannot be changed that way.'],
  UQ008: [409, 'There is no approved guidance for that.'],
  UQ009: [409, 'This invitation cannot be used.'],
  UQ010: [409, 'That person cannot leave or be removed.'],
  UQ011: [429, 'Too many codes. Try again in an hour.'],
  '42501': [403, 'You don’t have access to that.'],
  '23505': [409, 'That already exists.'],
};

export function toHttp(error: unknown): HTTPException | null {
  const code = (error as { code?: string })?.code;
  if (code && known[code]) {
    const [status, message] = known[code];
    return new HTTPException(status as 400, { message });
  }
  return null;
}

export const notFound = () => new HTTPException(404, { message: 'Not found.' });
export const bad = (message: string) => new HTTPException(400, { message });
