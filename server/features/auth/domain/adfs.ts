import { UnauthorizedException } from '@nestjs/common';
import { adfsTokenClaims } from '../../../../shared/contracts/auth';
import { errors } from '../../../common/errors';

function decodeSegment(segment: string): unknown {
  return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
}

function decodePayload(header: string, payload: string): unknown {
  try {
    decodeSegment(header);
    return decodeSegment(payload);
  } catch {
    throw new UnauthorizedException(errors.adfsTokenInvalid);
  }
}

/**
 * Decode a provider-issued JWT into the local identity shape.
 * Signature verification belongs at the provider boundary; only a verified
 * token should reach this helper in production.
 */
export function adfsIdentityFromToken(token: string) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new UnauthorizedException(errors.adfsTokenInvalid);

  const payload = decodePayload(parts[0], parts[1]);

  const parsed = adfsTokenClaims.safeParse(payload);
  if (!parsed.success) throw new UnauthorizedException(errors.adfsTokenInvalid);
  const claims = parsed.data;
  const now = Date.now();
  if (claims.exp * 1000 <= now) throw new UnauthorizedException(errors.adfsTokenExpired);
  if (claims.nbf * 1000 > now) throw new UnauthorizedException(errors.adfsTokenInvalid);

  // DisplayName is deliberately ignored: the employee name always comes from
  // GivenName and Surname, including in the database and across the UI.
  return {
    name: claims.GivenName,
    surname: claims.Surname,
    UPN: claims.UPN,
  };
}
