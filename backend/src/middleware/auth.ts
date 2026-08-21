import type { NextFunction, Request, Response } from 'express';

import { userAuth } from '../firebase.js';
import { forbidden, unauthorized } from '../http-error.js';
import { isAppGroup, isAppRole, type AppRole } from '../roles.js';
import type { AuthenticatedUser } from '../types.js';

const BEARER = /^Bearer (.+)$/i;

/**
 * Authorization: Bearer <Identity Platform の ID トークン> を検証する。
 *
 * ロール / グループは Identity Platform のカスタムクレームとして ID トークンに
 * 埋め込まれているため、認可判定に IdP への問い合わせは不要。
 *
 * checkRevoked: true にするとトークン失効 (ユーザー無効化 / revokeRefreshTokens) も
 * 検知できますが、リクエストごとに Identity Platform への往復が発生します。
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.header('authorization');
  const match = header ? BEARER.exec(header) : null;

  if (!match?.[1]) {
    next(unauthorized('Authorization: Bearer <ID token> ヘッダーが必要です。'));
    return;
  }

  try {
    const token = await userAuth.verifyIdToken(match[1], /* checkRevoked */ true);
    const claims = token as unknown as Record<string, unknown>;

    const user: AuthenticatedUser = {
      uid: token.uid,
      email: token.email,
      emailVerified: token.email_verified === true,
      signInProvider: token.firebase?.sign_in_provider,
      tenantId: token.firebase?.tenant,
      roles: Array.isArray(claims.roles) ? (claims.roles.filter(isAppRole) as AppRole[]) : [],
      groups: Array.isArray(claims.groups) ? claims.groups.filter(isAppGroup) : [],
      token,
    };

    req.user = user;
    next();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    next(unauthorized(`ID トークンの検証に失敗しました: ${reason}`));
  }
}

/** 指定したロールのいずれかを持つことを要求する。requireAuth の後段で使う。 */
export function requireRole(...allowed: AppRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = req.user;
    if (!user) {
      next(unauthorized('認証されていません。'));
      return;
    }
    if (!user.roles.some((role) => allowed.includes(role))) {
      next(forbidden(`次のいずれかのロールが必要です: ${allowed.join(', ')}`));
      return;
    }
    next();
  };
}
