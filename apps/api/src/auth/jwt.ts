import { jwtVerify, SignJWT } from 'jose';

const ISSUER = 'agentic-pm-api';
const AUDIENCE = 'agentic-pm';
/** Access token sống 15 phút (API-02). */
export const ACCESS_TTL_S = 15 * 60;

export interface AccessClaims {
  /** id của pm_user */
  sub: string;
  /** family của refresh token: logout/thu hồi family thì access token hết hiệu lực ngay. */
  sid: string;
}

const keyOf = (secret: string) => new TextEncoder().encode(secret);

export async function signAccessToken(secret: string, claims: AccessClaims): Promise<string> {
  return new SignJWT({ sid: claims.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_S}s`)
    .sign(keyOf(secret));
}

/** Trả claims nếu hợp lệ, null nếu sai chữ ký/hết hạn/sai định dạng. */
export async function verifyAccessToken(
  secret: string,
  token: string,
): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    if (typeof payload.sub !== 'string' || typeof payload['sid'] !== 'string') return null;
    return { sub: payload.sub, sid: payload['sid'] };
  } catch {
    return null;
  }
}
