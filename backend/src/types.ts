import type { DecodedIdToken } from 'firebase-admin/auth';

import type { AppRole } from './roles.js';

/** Identity Platform の ID トークンから読み取った呼び出し元情報 */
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
  token: DecodedIdToken;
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
