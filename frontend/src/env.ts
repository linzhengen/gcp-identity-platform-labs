function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`環境変数 ${name} が未設定です。frontend/.env.example を参考に .env を作成してください。`);
  }
  return value;
}

export const env = {
  apiKey: required('VITE_FIREBASE_API_KEY', import.meta.env.VITE_FIREBASE_API_KEY),
  authDomain: required('VITE_FIREBASE_AUTH_DOMAIN', import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  projectId: required('VITE_GCP_PROJECT_ID', import.meta.env.VITE_GCP_PROJECT_ID),
  oidcProviderId: import.meta.env.VITE_OIDC_PROVIDER_ID ?? 'oidc.keycloak',
  /** マルチテナント利用時のテナント ID。空ならプロジェクト直下でサインインする。 */
  tenantId: import.meta.env.VITE_TENANT_ID || undefined,
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8081').replace(/\/$/, ''),
};
