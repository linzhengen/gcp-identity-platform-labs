import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `環境変数 ${name} が未設定です。backend/.env.example を参考に設定してください。`,
    );
  }
  return value;
}

function optional(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

/**
 * リクエストの認証をどこから受け取るか。
 *
 * - bearer: Authorization: Bearer <Identity Platform の ID トークン> (既定)
 * - iap   : Cloud IAP の署名付きヘッダー (x-goog-iap-jwt-assertion)
 * - both  : IAP ヘッダーがあればそちら、なければ Bearer トークン
 *
 * both は「同じ API を IAP 配下の画面と IAP を通らないクライアントの両方から使う」
 * 移行期向け。IAP 配下でしか使わないなら iap に固定した方が事故が少ない。
 */
export type AuthMode = 'bearer' | 'iap' | 'both';

function parseAuthMode(): AuthMode {
  const value = (process.env.AUTH_MODE ?? 'bearer').toLowerCase();
  if (value === 'bearer' || value === 'iap' || value === 'both') {
    return value;
  }
  throw new Error(`AUTH_MODE は bearer / iap / both のいずれかです (指定値: ${value})。`);
}

const authMode = parseAuthMode();
const iapAudience = optional('IAP_AUDIENCE');

// aud を検証しない IAP JWT の検証は無意味 (他リソース向けのトークンを通してしまう) なので、
// IAP を使うモードでは監査対象の aud が無い状態で起動させない。
if (authMode !== 'bearer' && !iapAudience) {
  throw new Error(
    `AUTH_MODE=${authMode} では IAP_AUDIENCE が必須です (terraform output iap_audience)。`,
  );
}

export const config = {
  projectId: required('GCP_PROJECT_ID'),
  /**
   * マルチテナントを使う場合のテナント ID (terraform output tenant_id)。
   * 未設定ならプロジェクト直下のユーザーを対象にする。
   */
  tenantId: optional('TENANT_ID'),
  port: Number(process.env.PORT ?? 8081),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  /**
   * ロール変更時に既存のリフレッシュトークンを失効させるか。
   * true にすると変更が即座に反映される代わりに、対象ユーザーは再サインインが必要になる。
   */
  revokeOnRoleChange: process.env.REVOKE_ON_ROLE_CHANGE === 'true',
  authMode,
  /**
   * 静的ファイルを配信するディレクトリ (任意)。
   * IAP 配下では画面と API を同一オリジンに置きたいので、
   * ビルド済みのフロントエンドをこのプロセスから配信できるようにしている。
   */
  staticDir: optional('STATIC_DIR'),
  /**
   * IAP JWT の aud。IAP を有効にしたバックエンドサービスごとに固定の文字列で、
   * /projects/<プロジェクト番号>/global/backendServices/<バックエンドサービス ID> の形式。
   */
  iapAudience,
} as const;

export type Config = typeof config;
