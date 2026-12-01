import { z } from 'zod';
import { shortText } from './common';

export const devLoginBody = z.object({ upn: z.string() });

export const adminLoginBody = z.object({
  username: shortText.max(150),
  password: z.string().max(512),
});

export const identityClaims = z.object({
  name: shortText,
  surname: shortText,
  UPN: z.string().trim().email(),
});

export const adfsLoginBody = z.object({ token: z.string().trim().min(1) });

/** Exact claim shape issued by the organization's ADFS token endpoint. */
export const adfsTokenClaims = z.object({
  DisplayName: z.string(),
  GivenName: z.string(),
  Surname: z.string(),
  UPN: z.string().email(),
  appid: z.string(),
  apptype: z.string(),
  aud: z.string(),
  auth_time: z.string(),
  authmethod: z.string(),
  exp: z.number(),
  iat: z.number(),
  iss: z.string(),
  nbf: z.number(),
  sAMAccountName: z.string(),
  scp: z.string(),
  ver: z.string(),
});

export type IdentityClaims = z.input<typeof identityClaims>;
export type DevLoginInput = z.infer<typeof devLoginBody>;
export type AdminLoginInput = z.infer<typeof adminLoginBody>;
export type AdfsLoginInput = z.infer<typeof adfsLoginBody>;
export type AdfsTokenClaims = z.infer<typeof adfsTokenClaims>;
