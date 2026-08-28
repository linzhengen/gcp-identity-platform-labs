import type { AppRole } from './roles.js';

/** リクエストがどの経路で認証されたか。 */
export type AuthSource = 'bearer' | 'iap';

/** IAP 経由のときだけ入る、IAP アサーション自体の情報。 */
export interface IapContext {
  /** IAP JWT の sub。外部 ID では securetoken.google.com/<project>/<tenant>:<uid> 形式。 */
  subject: string;
  audience: string;
  email?: string;
  expiresAt: number;
}

/**
 * Identity Platform のクレームから読み取った呼び出し元情報。
 *
 * Bearer トークン方式と IAP 方式で「クレームの運び方」は違うが、
 * roles / groups の出どころはどちらも Identity Platform のカスタムクレームなので、
 * 認可判定 (requireRole) 以降は同じ形に正規化する。
 */
export interface AuthenticatedUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  /** サインインに使われたプロバイダ (例: oidc.keycloak) */
  signInProvider?: string;
  /** マルチテナント利用時のテナント ID (未使用なら undefined) */
  tenantId?: string;
  /** カスタムクレームで管理しているアプリケーションロール (実効ロール) */
  roles: AppRole[];
  /** カスタムクレームで管理しているグループ */
  groups: string[];
  source: AuthSource;
  /** 認可の元になった Identity Platform のクレーム (IAP 経由なら gcip クレーム)。 */
  claims: Record<string, unknown>;
  /** UNIX 秒 */
  issuedAt: number;
  /** UNIX 秒 */
  expiresAt: number;
  iap?: IapContext;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
