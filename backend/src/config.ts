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
  port: Number(process.env.PORT ?? 8081),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  keycloak: {
    issuer: optional('KEYCLOAK_ISSUER')?.replace(/\/$/, ''),
    clientId: optional('KEYCLOAK_CLIENT_ID'),
  },
} as const;

export type Config = typeof config;
