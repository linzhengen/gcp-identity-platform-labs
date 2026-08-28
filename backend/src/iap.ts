/**
 * Cloud IAP (Identity-Aware Proxy) の署名付きヘッダーを検証する。
 *
 * IAP を「外部 ID (Identity Platform)」で構成すると、IAP は認証済みリクエストに
 * `x-goog-iap-jwt-assertion` ヘッダーを付与する。この JWT は IAP が ES256 で署名しており、
 * **Identity Platform の ID トークンのペイロードが `gcip` クレームとして丸ごと入る**。
 * つまりカスタムクレームで管理しているロール / グループもそのまま渡ってくるので、
 * Bearer トークン方式と同じ認可ロジックを使い回せる。
 *
 * 外部 ID を使う場合、IAP は IAM による認可を行わない
 * (https://cloud.google.com/iap/docs/external-identities)。
 * 「サインインできた人 = リソースにアクセスできる人」になるため、
 * ロールによる認可はアプリ側 (requireRole) の責務になる。
 */
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

import { config } from './config.js';

/** IAP が付与する署名付きヘッダー。ユーザー ID の唯一の信頼できる情報源。 */
export const IAP_ASSERTION_HEADER = 'x-goog-iap-jwt-assertion';

const IAP_ISSUER = 'https://cloud.google.com/iap';

/** IAP の公開鍵 (JWK)。jose がキャッシュと kid によるローテーション追従を行う。 */
const IAP_JWKS = createRemoteJWKSet(new URL('https://www.gstatic.com/iap/verify/public_key-jwk'), {
  cacheMaxAge: 6 * 60 * 60 * 1000,
});

/** IAP JWT の `gcip` クレーム = Identity Platform の ID トークンのペイロード。 */
export interface GcipClaims extends Record<string, unknown> {
  sub?: unknown;
  aud?: unknown;
  iss?: unknown;
  email?: unknown;
  email_verified?: unknown;
  firebase?: { sign_in_provider?: string; tenant?: string; [key: string]: unknown };
}

export interface VerifiedIapAssertion {
  /** IAP JWT 自体の sub。外部 ID では securetoken.google.com/<project>/<tenant>:<uid> 形式。 */
  subject: string;
  audience: string;
  email?: string;
  issuedAt: number;
  expiresAt: number;
  /** Identity Platform 側のクレーム (roles / groups もここに入る)。 */
  gcip: GcipClaims;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * IAP アサーションを検証して Identity Platform のクレームを取り出す。
 *
 * aud はリソースごとに固定 (例: /projects/<番号>/global/backendServices/<ID>) で、
 * **これを検証しないと別のリソース向けに発行された IAP JWT を受け入れてしまう**ため、
 * IAP_AUDIENCE 未設定の状態ではサーバーを起動させない (config.ts で検証)。
 */
export async function verifyIapAssertion(assertion: string): Promise<VerifiedIapAssertion> {
  const audience = config.iapAudience;
  if (!audience) {
    throw new Error('IAP_AUDIENCE が未設定です。');
  }

  const { payload } = await jwtVerify(assertion, IAP_JWKS, {
    issuer: IAP_ISSUER,
    audience,
    algorithms: ['ES256'],
    // IAP JWT の寿命は 10 分程度。ドキュメントに合わせて 30 秒のずれを許容する。
    clockTolerance: 30,
  });

  return parseIapPayload(payload, audience);
}

/**
 * 署名検証済みのペイロードから gcip クレームを取り出し、突き合わせを行う。
 *
 * gcip クレームは IAP が署名した JWT の中身なので改ざんの心配はないが、
 * 「どのプロジェクト / どのテナントのトークンか」は別問題なので確認する
 * (IAP のリソースには複数のテナントを紐付けられるため)。
 */
export function parseIapPayload(payload: JWTPayload, audience: string): VerifiedIapAssertion {
  const gcip = payload.gcip as GcipClaims | undefined;
  if (!gcip || typeof gcip !== 'object') {
    throw new Error(
      'IAP JWT に gcip クレームがありません。IAP が外部 ID (Identity Platform) 用に構成されているか確認してください。',
    );
  }

  const expectedIssuer = `https://securetoken.google.com/${config.projectId}`;
  if (asString(gcip.iss) !== expectedIssuer || asString(gcip.aud) !== config.projectId) {
    throw new Error(`gcip クレームが別のプロジェクトのものです (iss: ${String(gcip.iss)})。`);
  }

  const tenant = asString(gcip.firebase?.tenant);
  if ((config.tenantId ?? undefined) !== tenant) {
    throw new Error(
      `テナントが一致しません (期待値: ${config.tenantId ?? '(なし)'} / 実際: ${tenant ?? '(なし)'})。`,
    );
  }

  const subject = asString(payload.sub);
  if (!subject) {
    throw new Error('IAP JWT に sub クレームがありません。');
  }

  return {
    subject,
    audience,
    email: asString(payload.email),
    issuedAt: Number(payload.iat ?? 0),
    expiresAt: Number(payload.exp ?? 0),
    gcip,
  };
}
