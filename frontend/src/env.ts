function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`環境変数 ${name} が未設定です。frontend/.env.example を参考に .env を作成してください。`);
  }
  return value;
}

/**
 * この画面がどうやって認証されるか。
 *
 * - bearer: 画面が Identity Platform に直接サインインし、ID トークンを Authorization ヘッダーで送る
 * - iap   : 画面自体が Cloud IAP の背後にあり、IAP のセッションで認証済み。
 *           画面は Firebase SDK を一切使わず、API は同一オリジンの相対 URL で呼ぶ
 *           (IAP が x-goog-iap-jwt-assertion を付けてバックエンドへ転送する)
 */
export type AuthMode = 'bearer' | 'iap';

function parseAuthMode(value: string | undefined): AuthMode {
  if (!value || value === 'bearer') return 'bearer';
  if (value === 'iap') return 'iap';
  throw new Error(`VITE_AUTH_MODE は bearer か iap です (指定値: ${value})。`);
}

const authMode = parseAuthMode(import.meta.env.VITE_AUTH_MODE);

/** IAP モードではブラウザ側で Identity Platform に接続しないため、これらは不要。 */
function requiredForBearer(name: string, value: string | undefined): string {
  return authMode === 'bearer' ? required(name, value) : (value ?? '');
}

export const env = {
  authMode,
  apiKey: requiredForBearer('VITE_FIREBASE_API_KEY', import.meta.env.VITE_FIREBASE_API_KEY),
  authDomain: requiredForBearer('VITE_FIREBASE_AUTH_DOMAIN', import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  projectId: requiredForBearer('VITE_GCP_PROJECT_ID', import.meta.env.VITE_GCP_PROJECT_ID),
  oidcProviderId: import.meta.env.VITE_OIDC_PROVIDER_ID ?? 'oidc.keycloak',
  /** マルチテナント利用時のテナント ID。空ならプロジェクト直下でサインインする。 */
  tenantId: import.meta.env.VITE_TENANT_ID || undefined,
  // IAP モードでは画面と API を同じホスト (同じ LB) に置くのが前提なので相対 URL を既定にする。
  apiBaseUrl: (
    import.meta.env.VITE_API_BASE_URL ?? (authMode === 'iap' ? '' : 'http://localhost:8081')
  ).replace(/\/$/, ''),
};
