import { useCallback, useEffect, useState } from 'react';
import type { User, UserCredential } from 'firebase/auth';

import {
  api,
  ApiError,
  type AdminUsersResponse,
  type MeResponse,
  type RoleCatalog,
  type UserSummary,
} from './api';
import { env } from './env';
import {
  consumeRedirectResult,
  logout,
  signInWithKeycloakPopup,
  signInWithKeycloakRedirect,
  watchUser,
} from './auth';
import { RoleEditor } from './RoleEditor';

type Status = { kind: 'idle' | 'busy' | 'error' | 'ok'; message?: string };

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [catalog, setCatalog] = useState<RoleCatalog | null>(null);
  const [admin, setAdmin] = useState<AdminUsersResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const fail = useCallback((error: unknown) => {
    const message =
      error instanceof ApiError
        ? `${error.status}: ${error.message}`
        : error instanceof Error
          ? error.message
          : String(error);
    setStatus({ kind: 'error', message });
  }, []);

  /**
   * サインイン直後の共通処理。
   * 初回サインインなら既定グループが付与されるので、その場合は
   * 新しいカスタムクレームを載せた ID トークンを取り直す。
   */
  const afterSignIn = useCallback(
    async (credential: UserCredential) => {
      const bootstrap = await api.bootstrap(credential.user);
      const profile = await api.me(credential.user, bootstrap.refreshRequired);

      setMe(profile);
      setCatalog(await api.roleCatalog(credential.user));
      setStatus({
        kind: 'ok',
        message: bootstrap.assigned
          ? `サインインしました。既定グループを付与: ${bootstrap.groups.join(', ')}`
          : `サインインしました。ロール: ${profile.roles.join(', ') || '(なし)'}`,
      });
    },
    [],
  );

  // リダイレクトフローから戻ってきた場合の受け取り
  useEffect(() => {
    consumeRedirectResult()
      .then((credential) => (credential ? afterSignIn(credential) : undefined))
      .catch(fail);
  }, [afterSignIn, fail]);

  useEffect(
    () =>
      watchUser((next) => {
        setUser(next);
        setReady(true);
        if (!next) {
          setMe(null);
          setAdmin(null);
          setCatalog(null);
        }
      }),
    [],
  );

  const onSignIn = async (mode: 'popup' | 'redirect') => {
    setStatus({ kind: 'busy', message: 'Keycloak にリダイレクト中...' });
    try {
      if (mode === 'redirect') {
        await signInWithKeycloakRedirect();
        return;
      }
      await afterSignIn(await signInWithKeycloakPopup());
    } catch (error) {
      fail(error);
    }
  };

  const refreshMe = async (force: boolean) => {
    if (!user) return;
    setStatus({ kind: 'busy', message: 'ID トークンを取得中...' });
    try {
      setMe(await api.me(user, force));
      setStatus({
        kind: 'ok',
        message: force ? 'ID トークンを強制更新しました。' : '/api/me を取得しました。',
      });
    } catch (error) {
      fail(error);
    }
  };

  const loadAdmin = async () => {
    if (!user) return;
    setStatus({ kind: 'busy', message: 'ユーザー一覧を取得中...' });
    try {
      setAdmin(await api.adminUsers(user));
      setStatus({ kind: 'ok', message: 'ユーザー一覧を取得しました。' });
    } catch (error) {
      fail(error);
    }
  };

  const onAssign = async (target: UserSummary, roles: string[], groups: string[]) => {
    if (!user) return;
    setStatus({ kind: 'busy', message: '割り当てを更新中...' });
    try {
      const result = await api.assignRoles(user, target.uid, roles, groups);

      setAdmin((current) =>
        current
          ? {
              ...current,
              users: current.users.map((u) => (u.uid === result.user.uid ? result.user : u)),
            }
          : current,
      );

      // 自分自身を更新した場合は ID トークンを取り直して即座に反映する
      if (result.user.uid === user.uid) {
        setMe(await api.me(user, true));
      }

      setStatus({
        kind: 'ok',
        message: `${result.user.email ?? result.user.uid} を更新しました。実効ロール: ${
          result.user.roles.join(', ') || '(なし)'
        }${result.revoked ? ' (対象ユーザーは再サインインが必要)' : ''}`,
      });
    } catch (error) {
      fail(error);
    }
  };

  const onSignOut = async () => {
    await logout();
    setStatus({ kind: 'idle' });
  };

  if (!ready) {
    return <main className="app">読み込み中...</main>;
  }

  const isAdmin = me?.roles.includes('app-admin') ?? false;

  return (
    <main className="app">
      <header>
        <h1>Identity Platform × Keycloak</h1>
        <p className="muted">
          認証: <code>{env.oidcProviderId}</code> / 認可: Identity Platform のカスタムクレーム
          {env.tenantId ? (
            <>
              {' '}
              / テナント: <code>{env.tenantId}</code>
            </>
          ) : null}
        </p>
      </header>

      {status.message ? (
        <p className={`status status--${status.kind}`} role="status">
          {status.message}
        </p>
      ) : null}

      {user ? (
        <>
          <section className="card">
            <h2>サインイン中のユーザー</h2>
            <dl>
              <dt>UID</dt>
              <dd>{user.uid}</dd>
              <dt>Email</dt>
              <dd>{user.email ?? '(なし)'}</dd>
              <dt>プロバイダ</dt>
              <dd>{user.providerData.map((p) => p.providerId).join(', ')}</dd>
              <dt>テナント</dt>
              <dd>{user.tenantId ?? '(なし / プロジェクト直下)'}</dd>
              <dt>ロール</dt>
              <dd>{me?.roles.join(', ') || '(なし)'}</dd>
              <dt>グループ</dt>
              <dd>{me?.groups.join(', ') || '(なし)'}</dd>
            </dl>
            <div className="actions">
              <button onClick={() => void refreshMe(false)}>GET /api/me</button>
              <button className="secondary" onClick={() => void refreshMe(true)}>
                ID トークンを強制更新
              </button>
              <button className="secondary" onClick={() => void loadAdmin()}>
                ユーザー一覧 (要 app-admin)
              </button>
              <button className="secondary" onClick={() => void onSignOut()}>
                サインアウト
              </button>
            </div>
            {!isAdmin ? (
              <p className="muted">
                app-admin ロールがない場合、最初の 1 人はバックエンドで
                <code> npm run grant-role -- --email {user.email ?? '<email>'} --roles app-admin</code>
                を実行して付与します。
              </p>
            ) : null}
          </section>

          {me ? (
            <section className="card">
              <h2>バックエンドが検証した ID トークン</h2>
              <pre>{JSON.stringify(me, null, 2)}</pre>
            </section>
          ) : null}

          {admin && catalog ? (
            <section className="card">
              <h2>ロール / グループ管理</h2>
              <p className="muted">
                割り当ては Identity Platform のカスタムクレームとして保存されます
                (Keycloak 側の設定は変更されません)。
              </p>
              <div className="users">
                {admin.users.map((target) => (
                  <RoleEditor
                    key={target.uid}
                    user={target}
                    catalog={catalog}
                    disabled={status.kind === 'busy'}
                    onSubmit={(roles, groups) => void onAssign(target, roles, groups)}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : (
        <section className="card">
          <h2>サインイン</h2>
          <p className="muted">
            Keycloak の realm ユーザー (例: alice / password) でサインインします。
            Keycloak は認証のみを担当します。
          </p>
          <div className="actions">
            <button onClick={() => void onSignIn('popup')} disabled={status.kind === 'busy'}>
              Keycloak でサインイン (ポップアップ)
            </button>
            <button
              className="secondary"
              onClick={() => void onSignIn('redirect')}
              disabled={status.kind === 'busy'}
            >
              リダイレクトでサインイン
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
