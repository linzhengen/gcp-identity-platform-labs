import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

import { config } from './config.js';
import { badRequest, HttpError } from './http-error.js';

export interface KeycloakClaims extends JWTPayload {
  preferred_username?: string;
  email?: string;
  roles?: string[];
}

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

function getJwks(issuer: string) {
  // JWKS は jose 側でキャッシュされるため、毎リクエスト取得にはならない
  jwks ??= createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`));
  return jwks;
}

export const keycloakConfigured = Boolean(config.keycloak.issuer && config.keycloak.clientId);

/**
 * Keycloak が発行した ID トークンを JWKS で検証する。
 *
 * フロントエンドから送られてくる値をそのまま信用せず、署名・issuer・audience・
 * 有効期限をすべて検証してからロールを取り出す。
 */
export async function verifyKeycloakIdToken(idToken: string): Promise<KeycloakClaims> {
  const { issuer, clientId } = config.keycloak;

  if (!issuer || !clientId) {
    throw new HttpError(
      501,
      'KEYCLOAK_ISSUER / KEYCLOAK_CLIENT_ID が未設定のため、ロール同期は無効です。',
      'not_configured',
    );
  }

  if (!idToken) {
    throw badRequest('keycloakIdToken が空です。');
  }

  try {
    const { payload } = await jwtVerify<KeycloakClaims>(idToken, getJwks(issuer), {
      issuer,
      audience: clientId,
    });
    return payload;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new HttpError(401, `Keycloak ID トークンの検証に失敗しました: ${reason}`, 'unauthenticated');
  }
}

/** Keycloak のロールクレームをアプリのロール配列に正規化する。 */
export function rolesFromClaims(claims: KeycloakClaims): string[] {
  const fromMapper = Array.isArray(claims.roles) ? claims.roles : [];

  // realm_access.roles は Keycloak の既定クレーム。マッパー未設定でも拾えるようにする。
  const realmAccess = claims.realm_access as { roles?: unknown } | undefined;
  const fromRealmAccess = Array.isArray(realmAccess?.roles) ? realmAccess.roles : [];

  const all = [...fromMapper, ...fromRealmAccess].filter(
    (role): role is string => typeof role === 'string',
  );

  // Keycloak 組み込みロールはアプリ側では扱わない
  const builtin = new Set(['offline_access', 'uma_authorization', 'default-roles-idp-labs']);

  return [...new Set(all.filter((role) => !builtin.has(role)))].sort();
}
