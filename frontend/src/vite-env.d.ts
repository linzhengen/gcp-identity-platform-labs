/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_GCP_PROJECT_ID?: string;
  readonly VITE_OIDC_PROVIDER_ID?: string;
  readonly VITE_TENANT_ID?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_AUTH_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
