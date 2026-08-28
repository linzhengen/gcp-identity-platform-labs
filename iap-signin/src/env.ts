function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `環境変数 ${name} が未設定です。iap-signin/.env.example を参考に .env を作成してください。`,
    );
  }
  return value;
}

export const env = {
  /** Identity Platform の API キー (frontend と同じ値でよい)。 */
  apiKey: required('VITE_FIREBASE_API_KEY', import.meta.env.VITE_FIREBASE_API_KEY),
  authDomain: required('VITE_FIREBASE_AUTH_DOMAIN', import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  /** Terraform の oidc_provider_id と一致させる。 */
  oidcProviderId: import.meta.env.VITE_OIDC_PROVIDER_ID ?? 'oidc.keycloak',
  providerName: import.meta.env.VITE_OIDC_DISPLAY_NAME ?? 'Keycloak',
};
