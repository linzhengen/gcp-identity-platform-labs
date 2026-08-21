import { useCallback, useEffect, useState } from 'react';
import type { User, UserCredential } from 'firebase/auth';

import { api, ApiError, type AdminUsersResponse, type MeResponse } from './api';
import { env } from './env';
import {
  consumeRedirectResult,
  keycloakIdTokenFrom,
  logout,
  signInWithKeycloakPopup,
  signInWithKeycloakRedirect,
  watchUser,
} from './auth';

type Status = { kind: 'idle' | 'busy' | 'error' | 'ok'; message?: string };

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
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
   * Keycloak の ID トークンをバックエンドへ渡してロールをカスタムクレームへ同期し、
   * 新しいクレームを反映するために Identity Platform の ID トークンを強制更新する。
   */
  const afterSignIn = useCallback(
    async (credential: UserCredential) => {
      const keycloakIdToken = keycloakIdTokenFrom(credential);

      if (!keycloakIdToken) {
        setStatus({
          kind: 'ok',
          message: 'サインインしました (Keycloak の ID トークンが取得できずロール同期はスキップ)。',
        });
        return;
      }

      const synced = await api.syncRoles(credential.user, keycloakIdToken);
      setStatus({
        kind: 'ok',
        message: `サインインしました。同期されたロール: ${synced.roles.join(', ') || '(なし)'}`,
      });

      // カスタムクレームは新しい ID トークンにしか載らないので強制リフレッシュする
      setMe(await api.me(credential.user, true));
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

  const onCall = async (name: 'me' | 'admin') => {
    if (!user) return;
    setStatus({ kind: 'busy', message: 'API 呼び出し中...' });
    try {
      if (name === 'me') {
        setMe(await api.me(user));
      } else {
        setAdmin(await api.adminUsers(user));
      }
      setStatus({ kind: 'ok', message: `/${name} の呼び出しに成功しました。` });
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

  return (
    <main className="app">
      <header>
        <h1>Identity Platform × Keycloak</h1>
        <p className="muted">
          provider: <code>{env.oidcProviderId}</code> / project: <code>{env.projectId}</code>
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
              <dt>表示名</dt>
              <dd>{user.displayName ?? '(なし)'}</dd>
              <dt>プロバイダ</dt>
              <dd>{user.providerData.map((p) => p.providerId).join(', ')}</dd>
            </dl>
            <div className="actions">
              <button onClick={() => void onCall('me')}>GET /api/me</button>
              <button onClick={() => void onCall('admin')}>GET /api/admin/users</button>
              <button className="secondary" onClick={() => void onSignOut()}>
                サインアウト
              </button>
            </div>
          </section>

          {me ? (
            <section className="card">
              <h2>バックエンドが検証した ID トークン</h2>
              <pre>{JSON.stringify(me, null, 2)}</pre>
            </section>
          ) : null}

          {admin ? (
            <section className="card">
              <h2>管理者専用エンドポイントの結果</h2>
              <pre>{JSON.stringify(admin, null, 2)}</pre>
            </section>
          ) : null}
        </>
      ) : (
        <section className="card">
          <h2>サインイン</h2>
          <p className="muted">
            Keycloak の realm ユーザー (例: alice / password) でサインインします。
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
