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
} as const;

export type Config = typeof config;
