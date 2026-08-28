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
import { refreshIapSession, signOutFromIap } from './iap';
import { RoleEditor } from './RoleEditor';

type Status = { kind: 'idle' | 'busy' | 'error' | 'ok'; message?: string };

/**
 * IAP モードでは画面自体が IAP の背後にあり、ここへ到達している時点で認証済み。
 * ブラウザは Identity Platform に接続せず、API 呼び出しも IAP のセッションで通る。
 */
const iapMode = env.authMode === 'iap';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(iapMode);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [catalog, setCatalog] = useState<RoleCatalog | null>(null);
  const [admin, setAdmin] = useState<AdminUsersResponse | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  // Bearer モードでは Firebase の User、IAP モードでは null (= 認証情報を載せない)
  const apiUser = iapMode ? null : user;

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
   *
   * IAP モードでは新しいクレームが IAP セッションに反映されるまでラグがあるため、
   * 反映されていなければセッション更新を促す (docs/iap.md 参照)。
   */
  const loadSession = useCallback(async (credential: User | null) => {
    const bootstrap = await api.bootstrap(credential);
    const profile = await api.me(credential, bootstrap.refreshRequired && credential !== null);

    setMe(profile);
    setCatalog(await api.roleCatalog(credential));
    setStatus({
      kind: 'ok',
      message: bootstrap.assigned
        ? `サインインしました。既定グループを付与: ${bootstrap.groups.join(', ')}${
            iapMode ? ' (反映には IAP セッションの更新が必要です)' : ''
          }`
        : `サインインしました。ロール: ${profile.roles.join(', ') || '(なし)'}`,
    });
  }, []);

  const afterSignIn = useCallback(
    async (credential: UserCredential) => loadSession(credential.user),
    [loadSession],
  );

  // リダイレクトフローから戻ってきた場合の受け取り (Bearer モードのみ)
  useEffect(() => {
    if (iapMode) return;
    consumeRedirectResult()
      .then((credential) => (credential ? afterSignIn(credential) : undefined))
      .catch(fail);
  }, [afterSignIn, fail]);

  useEffect(() => {
    if (iapMode) {
      // IAP が既に認証を済ませているので、そのままセッション情報を読みにいく
      setStatus({ kind: 'busy', message: 'IAP セッションを確認中...' });
      loadSession(null).catch(fail);
      return;
    }

    return watchUser((next) => {
      setUser(next);
      setReady(true);
      if (!next) {
        setMe(null);
        setAdmin(null);
        setCatalog(null);
      }
    });
  }, [fail, loadSession]);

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
    setStatus({ kind: 'busy', message: 'ID トークンを取得中...' });
    try {
      setMe(await api.me(apiUser, force));
      setStatus({
        kind: 'ok',
        message: force ? 'ID トークンを強制更新しました。' : '/api/me を取得しました。',
      });
    } catch (error) {
      fail(error);
    }
  };

  const loadAdmin = async () => {
    setStatus({ kind: 'busy', message: 'ユーザー一覧を取得中...' });
    try {
      setAdmin(await api.adminUsers(apiUser));
      setStatus({ kind: 'ok', message: 'ユーザー一覧を取得しました。' });
    } catch (error) {
      fail(error);
    }
  };

  const onAssign = async (target: UserSummary, roles: string[], groups: string[]) => {
    setStatus({ kind: 'busy', message: '割り当てを更新中...' });
    try {
      const result = await api.assignRoles(apiUser, target.uid, roles, groups);

      setAdmin((current) =>
        current
          ? {
              ...current,
              users: current.users.map((u) => (u.uid === result.user.uid ? result.user : u)),
            }
          : current,
      );

      // 自分自身を更新した場合は ID トークンを取り直して即座に反映する。
      // IAP モードではトークンを持っていないため、反映は IAP セッションの更新待ちになる。
      if (result.user.uid === me?.uid && !iapMode) {
        setMe(await api.me(apiUser, true));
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
    if (iapMode) {
      signOutFromIap();
      return;
    }
    await logout();
    setStatus({ kind: 'idle' });
  };

  if (!ready) {
    return <main className="app">読み込み中...</main>;
  }

  const isAdmin = me?.roles.includes('app-admin') ?? false;
  const signedIn = iapMode ? me !== null : user !== null;

  return (
    <main className="app">
      <header>
        <h1>Identity Platform × Keycloak</h1>
        <p className="muted">
          認証: <code>{iapMode ? `Cloud IAP → ${env.oidcProviderId}` : env.oidcProviderId}</code> /
          認可: Identity Platform のカスタムクレーム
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

      {signedIn ? (
        <>
          <section className="card">
            <h2>サインイン中のユーザー</h2>
            <dl>
              <dt>UID</dt>
              <dd>{me?.uid ?? user?.uid}</dd>
              <dt>Email</dt>
              <dd>{me?.email ?? user?.email ?? '(なし)'}</dd>
              <dt>プロバイダ</dt>
              <dd>
                {me?.signInProvider ??
                  user?.providerData.map((p) => p.providerId).join(', ') ??
                  '(不明)'}
              </dd>
              <dt>テナント</dt>
              <dd>{me?.tenantId ?? user?.tenantId ?? '(なし / プロジェクト直下)'}</dd>
              <dt>認証経路</dt>
              <dd>
                {me?.authSource === 'iap'
                  ? 'Cloud IAP (x-goog-iap-jwt-assertion の gcip クレーム)'
                  : 'Authorization: Bearer (ID トークン)'}
              </dd>
              <dt>ロール</dt>
              <dd>{me?.roles.join(', ') || '(なし)'}</dd>
              <dt>グループ</dt>
              <dd>{me?.groups.join(', ') || '(なし)'}</dd>
            </dl>
            <div className="actions">
              <button onClick={() => void refreshMe(false)}>GET /api/me</button>
              {iapMode ? (
                <button className="secondary" onClick={() => refreshIapSession()}>
                  IAP セッションを更新
                </button>
              ) : (
                <button className="secondary" onClick={() => void refreshMe(true)}>
                  ID トークンを強制更新
                </button>
              )}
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
                <code>
                  {' '}
                  npm run grant-role -- --email {me?.email ?? user?.email ?? '<email>'} --roles
                  app-admin
                </code>
                を実行して付与します。
              </p>
            ) : null}
          </section>

          {me ? (
            <section className="card">
              <h2>バックエンドが検証したクレーム</h2>
              <pre>{JSON.stringify(me, null, 2)}</pre>
            </section>
          ) : null}

          {admin && catalog ? (
            <section className="card">
              <h2>ロール / グループ管理</h2>
              <p className="muted">
                割り当ては Identity Platform のカスタムクレームとして保存されます
                (Keycloak 側の設定は変更されません)。
                {iapMode
                  ? ' IAP 経由の場合、変更は IAP セッションが更新されたタイミングで反映されます。'
                  : null}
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
      ) : iapMode ? (
        <section className="card">
          <h2>IAP セッションがありません</h2>
          <p className="muted">
            この画面は Cloud IAP の背後で動かす前提です (VITE_AUTH_MODE=iap)。
            IAP のサインインページからやり直してください。
          </p>
          <div className="actions">
            <button onClick={() => refreshIapSession()}>IAP セッションを更新</button>
          </div>
        </section>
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
