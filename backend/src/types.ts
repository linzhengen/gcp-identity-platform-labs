import type { DecodedIdToken } from 'firebase-admin/auth';

/** Identity Platform の ID トークンから読み取った呼び出し元情報 */
export interface AuthenticatedUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  /** サインインに使われたプロバイダ (例: oidc.keycloak) */
  signInProvider?: string;
  /** カスタムクレームで付与したアプリケーションロール */
  roles: string[];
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
