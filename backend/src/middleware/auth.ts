import type { NextFunction, Request, Response } from 'express';

import { config } from '../config.js';
import { userAuth } from '../firebase.js';
import { forbidden, unauthorized } from '../http-error.js';
import { IAP_ASSERTION_HEADER, verifyIapAssertion } from '../iap.js';
import { isAppGroup, isAppRole, type AppRole } from '../roles.js';
import type { AuthenticatedUser } from '../types.js';

const BEARER = /^Bearer (.+)$/i;

function readRoles(claims: Record<string, unknown>): AppRole[] {
  return Array.isArray(claims.roles) ? (claims.roles.filter(isAppRole) as AppRole[]) : [];
}

function readGroups(claims: Record<string, unknown>): string[] {
  return Array.isArray(claims.groups) ? claims.groups.filter(isAppGroup) : [];
}

/**
 * Authorization: Bearer <Identity Platform の ID トークン> を検証する。
 *
 * checkRevoked: true にするとトークン失効 (ユーザー無効化 / revokeRefreshTokens) も
 * 検知できますが、リクエストごとに Identity Platform への往復が発生します。
 */
async function fromBearerToken(header: string | undefined): Promise<AuthenticatedUser> {
  const match = header ? BEARER.exec(header) : null;
  if (!match?.[1]) {
    throw unauthorized('Authorization: Bearer <ID token> ヘッダーが必要です。');
  }

  let token;
  try {
    token = await userAuth.verifyIdToken(match[1], /* checkRevoked */ true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw unauthorized(`ID トークンの検証に失敗しました: ${reason}`);
  }

  const claims = token as unknown as Record<string, unknown>;

  return {
    uid: token.uid,
    email: token.email,
    emailVerified: token.email_verified === true,
    signInProvider: token.firebase?.sign_in_provider,
    tenantId: token.firebase?.tenant,
    roles: readRoles(claims),
    groups: readGroups(claims),
    source: 'bearer',
    claims,
    issuedAt: token.iat,
    expiresAt: token.exp,
  };
}

/**
 * IAP の署名付きヘッダーからユーザーを組み立てる。
 *
 * ロール / グループは gcip クレーム (= Identity Platform の ID トークンのペイロード) に
 * 入っているので、Bearer 方式と同じ認可判定がそのまま使える。
 * IAP 経由では ID トークン自体を受け取らないため checkRevoked 相当の確認はできない。
 * 権限剥奪を即時に効かせたい場合は revokeRefreshTokens() を使い、
 * IAP セッションの更新時に再認証させる (docs/iap.md 参照)。
 */
async function fromIapAssertion(assertion: string): Promise<AuthenticatedUser> {
  let verified;
  try {
    verified = await verifyIapAssertion(assertion);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw unauthorized(`IAP アサーションの検証に失敗しました: ${reason}`);
  }

  const { gcip } = verified;
  const uid = typeof gcip.sub === 'string' ? gcip.sub : undefined;
  if (!uid) {
    throw unauthorized('gcip クレームに sub (Identity Platform の UID) がありません。');
  }

  return {
    uid,
    email: typeof gcip.email === 'string' ? gcip.email : verified.email,
    emailVerified: gcip.email_verified === true,
    signInProvider: gcip.firebase?.sign_in_provider,
    tenantId: gcip.firebase?.tenant,
    roles: readRoles(gcip),
    groups: readGroups(gcip),
    source: 'iap',
    claims: gcip,
    // issuedAt / expiresAt は Identity Platform のトークン基準。
    // IAP アサーション自体 (10 分程度で切れる) の期限は iap.expiresAt に入れる。
    issuedAt: typeof gcip.iat === 'number' ? gcip.iat : verified.issuedAt,
    expiresAt: typeof gcip.exp === 'number' ? gcip.exp : verified.expiresAt,
    iap: {
      subject: verified.subject,
      audience: verified.audience,
      email: verified.email,
      expiresAt: verified.expiresAt,
    },
  };
}

/**
 * AUTH_MODE に応じて IAP ヘッダー / Bearer トークンから呼び出し元を特定する。
 *
 * IAP ヘッダーは IAP しか付与できない (バックエンドが LB 経由でしか到達できない構成が前提) が、
 * Bearer 方式と併用する both では「IAP ヘッダーがあればそちらを優先」する。
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const assertion = req.header(IAP_ASSERTION_HEADER);

    if (config.authMode !== 'bearer' && assertion) {
      req.user = await fromIapAssertion(assertion);
      next();
      return;
    }

    if (config.authMode === 'iap') {
      next(
        unauthorized(
          `${IAP_ASSERTION_HEADER} ヘッダーがありません。IAP (ロードバランサ) 経由でアクセスしてください。`,
        ),
      );
      return;
    }

    req.user = await fromBearerToken(req.header('authorization'));
    next();
  } catch (error) {
    next(error);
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
