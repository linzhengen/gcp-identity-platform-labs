import './types.js';

import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';

import { config } from './config.js';
import { auth } from './firebase.js';
import { HttpError } from './http-error.js';
import { requireAuth, requireRole } from './middleware/auth.js';
import { keycloakConfigured, rolesFromClaims, verifyKeycloakIdToken } from './keycloak.js';

const app = express();

app.use(express.json({ limit: '64kb' }));
app.use(
  cors({
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  }),
);

// ---------------------------------------------------------------------------
// 認証不要
// ---------------------------------------------------------------------------
app.get('/healthz', (_req, res) => {
  res.json({
    status: 'ok',
    projectId: config.projectId,
    keycloakRoleSync: keycloakConfigured,
  });
});

// ---------------------------------------------------------------------------
// 認証必須: ID トークンから読み取れる情報をそのまま返す
// ---------------------------------------------------------------------------
app.get('/api/me', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;

  res.json({
    uid: user.uid,
    email: user.email,
    emailVerified: user.emailVerified,
    signInProvider: user.signInProvider,
    roles: user.roles,
    issuedAt: new Date(user.token.iat * 1000).toISOString(),
    expiresAt: new Date(user.token.exp * 1000).toISOString(),
  });
});

// ---------------------------------------------------------------------------
// 認証必須: Keycloak のロールを Identity Platform のカスタムクレームへ同期
//
// フロントエンドはサインイン直後に取得した Keycloak の ID トークンを送る。
// バックエンドは Keycloak の JWKS で検証したうえでロールを取り出し、
// Identity Platform のユーザーにカスタムクレームとして書き込む。
// クライアントは書き込み後に getIdToken(true) で新しいトークンを取り直す。
// ---------------------------------------------------------------------------
app.post('/api/sync-roles', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const keycloakIdToken = (req.body as { keycloakIdToken?: unknown } | undefined)?.keycloakIdToken;

  if (typeof keycloakIdToken !== 'string') {
    throw new HttpError(400, 'body に keycloakIdToken (文字列) が必要です。', 'invalid_argument');
  }

  const claims = await verifyKeycloakIdToken(keycloakIdToken);
  const roles = rolesFromClaims(claims);

  await auth.setCustomUserClaims(user.uid, {
    roles,
    keycloakSub: claims.sub,
    rolesSyncedAt: new Date().toISOString(),
  });

  res.json({
    uid: user.uid,
    roles,
    // クライアントは true を受け取ったら ID トークンを強制リフレッシュする
    refreshRequired: true,
  });
});

// ---------------------------------------------------------------------------
// 認証 + ロール必須
// ---------------------------------------------------------------------------
app.get('/api/admin/users', requireAuth, requireRole('app-admin'), async (_req, res) => {
  const { users } = await auth.listUsers(20);

  res.json({
    users: users.map((record) => ({
      uid: record.uid,
      email: record.email,
      displayName: record.displayName,
      disabled: record.disabled,
      providers: record.providerData.map((provider) => provider.providerId),
      roles: (record.customClaims?.roles as string[] | undefined) ?? [],
      lastSignInAt: record.metadata.lastSignInTime,
    })),
  });
});

// ---------------------------------------------------------------------------
// エラーハンドラ (Express 5 は async ハンドラの reject もここへ流す)
// ---------------------------------------------------------------------------
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: { code: 'not_found', message: 'エンドポイントが存在しません。' } });
});

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }

  console.error('[unhandled]', error);
  res.status(500).json({ error: { code: 'internal', message: '内部エラーが発生しました。' } });
});

app.listen(config.port, () => {
  console.log(`backend listening on http://localhost:${config.port}`);
  console.log(`  project        : ${config.projectId}`);
  console.log(`  cors origins   : ${config.corsOrigins.join(', ')}`);
  console.log(`  keycloak sync  : ${keycloakConfigured ? 'enabled' : 'disabled'}`);
});
