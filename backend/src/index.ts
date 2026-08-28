import './types.js';

import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { resolve } from 'node:path';

import { config } from './config.js';
import { HttpError, badRequest } from './http-error.js';
import { requireAuth, requireRole } from './middleware/auth.js';
import { APP_GROUPS, APP_ROLES, effectiveRoles } from './roles.js';
import { assignRoles, ensureDefaultGroups, listUsers } from './users.js';

const app = express();

app.use(express.json({ limit: '64kb' }));
app.use(
  cors({
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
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
    tenantId: config.tenantId ?? null,
    authMode: config.authMode,
  });
});

// ---------------------------------------------------------------------------
// 認証必須
// ---------------------------------------------------------------------------
app.get('/api/me', requireAuth, (req: Request, res: Response) => {
  const user = req.user!;

  res.json({
    uid: user.uid,
    email: user.email,
    emailVerified: user.emailVerified,
    signInProvider: user.signInProvider,
    tenantId: user.tenantId,
    roles: user.roles,
    groups: user.groups,
    // bearer: Authorization ヘッダー / iap: x-goog-iap-jwt-assertion の gcip クレーム
    authSource: user.source,
    issuedAt: new Date(user.issuedAt * 1000).toISOString(),
    expiresAt: new Date(user.expiresAt * 1000).toISOString(),
    iap: user.iap
      ? {
          subject: user.iap.subject,
          email: user.iap.email ?? null,
          audience: user.iap.audience,
          expiresAt: new Date(user.iap.expiresAt * 1000).toISOString(),
        }
      : null,
  });
});

/**
 * 初回サインイン時に既定グループを付与する。
 * まだロール / グループのクレームを持たないユーザーだけが対象。
 * 付与された場合は refreshRequired: true を返し、クライアント側で
 * getIdToken(true) を呼んでもらう。
 */
app.post('/api/session/bootstrap', requireAuth, async (req: Request, res: Response) => {
  const user = req.user!;
  const assigned = await ensureDefaultGroups(user.uid);

  res.json({
    uid: user.uid,
    assigned: assigned !== null,
    roles: assigned?.roles ?? user.roles,
    groups: assigned?.groups ?? user.groups,
    refreshRequired: assigned !== null,
  });
});

// ---------------------------------------------------------------------------
// ロール / グループのマスタ定義
// ---------------------------------------------------------------------------
app.get('/api/roles', requireAuth, (_req, res) => {
  res.json({
    roles: APP_ROLES,
    groups: Object.entries(APP_GROUPS).map(([name, roles]) => ({ name, roles })),
  });
});

// ---------------------------------------------------------------------------
// 管理者専用: Identity Platform 上のロール / グループを操作する
// ---------------------------------------------------------------------------
app.get('/api/admin/users', requireAuth, requireRole('app-admin'), async (req, res) => {
  const pageToken = typeof req.query.pageToken === 'string' ? req.query.pageToken : undefined;
  res.json(await listUsers(50, pageToken));
});

app.put('/api/admin/users/:uid/roles', requireAuth, requireRole('app-admin'), async (req, res) => {
  const actor = req.user!;
  const uid = String(req.params.uid ?? '');
  const body = (req.body ?? {}) as { roles?: unknown; groups?: unknown };

  if (!uid) {
    throw badRequest('uid が指定されていません。');
  }

  // 自分自身から app-admin を外して締め出されるのを防ぐ
  if (uid === actor.uid) {
    const next = effectiveRoles(
      Array.isArray(body.roles) ? (body.roles as string[]) : [],
      Array.isArray(body.groups) ? (body.groups as string[]) : [],
    );
    if (!next.includes('app-admin')) {
      throw badRequest('自分自身から app-admin ロールを外すことはできません。');
    }
  }

  const updated = await assignRoles(uid, body);

  res.json({
    user: updated,
    // カスタムクレームは新しい ID トークンにしか載らない
    refreshRequired: true,
    revoked: config.revokeOnRoleChange,
  });
});

// ---------------------------------------------------------------------------
// ビルド済みフロントエンドの配信 (STATIC_DIR を設定したときのみ)
//
// IAP 配下では画面と API を同一オリジン (同じバックエンドサービス) に置くのが簡単で、
// そうすると画面側は Cookie も Authorization ヘッダーも意識せずに API を呼べる。
// ---------------------------------------------------------------------------
if (config.staticDir) {
  const staticDir = resolve(config.staticDir);
  app.use(express.static(staticDir));

  // SPA のクライアントサイドルーティング用フォールバック (/api/* 以外)
  app.get(/^(?!\/api\/|\/healthz).*/, (_req, res) => {
    res.sendFile(resolve(staticDir, 'index.html'));
  });
}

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

  // firebase-admin が投げるエラーはコードを持つ
  const code = (error as { code?: string } | null)?.code;
  if (code === 'auth/user-not-found') {
    res.status(404).json({ error: { code, message: '指定されたユーザーが存在しません。' } });
    return;
  }

  console.error('[unhandled]', error);
  res.status(500).json({ error: { code: 'internal', message: '内部エラーが発生しました。' } });
});

app.listen(config.port, () => {
  console.log(`backend listening on http://localhost:${config.port}`);
  console.log(`  project      : ${config.projectId}`);
  console.log(`  cors origins : ${config.corsOrigins.join(', ')}`);
  console.log(`  tenant       : ${config.tenantId ?? '(none / project-level)'}`);
  console.log(`  auth mode    : ${config.authMode}`);
  if (config.authMode !== 'bearer') {
    console.log(`  iap audience : ${config.iapAudience}`);
  }
  if (config.staticDir) {
    console.log(`  static dir   : ${config.staticDir}`);
  }
  console.log(`  roles        : ${APP_ROLES.join(', ')}`);
  console.log(`  groups       : ${Object.keys(APP_GROUPS).join(', ')}`);
});
