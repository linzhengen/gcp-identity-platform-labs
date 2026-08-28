/**
 * Cloud IAP (外部 ID) 用のサインインページ。
 *
 * IAP を外部 ID で構成すると、未認証のリクエストはこのページへリダイレクトされる:
 *
 *   https://<このページ>/?apiKey=...&mode=login&tid=...&state=...
 *
 * ページ側の責務は「Identity Platform でサインインさせ、その ID トークンを IAP へ渡す」こと。
 * その受け渡しプロトコル (state の検証、トークンの引き渡し、サインアウト、
 * セッション更新) は gcip-iap が担当するので、こちらは
 * AuthenticationHandler の実装 (= FirebaseUI) を渡すだけでよい。
 *
 * 重要: このページは **IAP の外側**にホストすること。
 * IAP 配下に置くとサインインページ自体が保護され、リダイレクトが無限ループする。
 */
import * as firebaseui from 'firebaseui';
import * as ciap from 'gcip-iap';

import 'firebaseui/dist/firebaseui.css';
import './styles.css';

import { env } from './env';

// 外部リソースに依存しないよう、プロバイダのアイコンはインライン SVG にしている。
const PROVIDER_ICON =
  'data:image/svg+xml;base64,' +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
      '<path fill="#ffffff" d="M12 1 3 5v6c0 5 3.8 9.7 9 11 5.2-1.3 9-6 9-11V5l-9-4Zm0 6a2.5 2.5 0 0 1 1 4.8V15h-2v-3.2A2.5 2.5 0 0 1 12 7Z"/>' +
      '</svg>',
  );

/**
 * FirebaseUI の設定。API キーごと → テナントごとの 2 段構成になっている。
 *
 * テナントのキーに "*" を使うと「IAP から渡されたテナント ID が何であれこの設定を使う」
 * という意味になる。IAP をプロジェクト直下 (agent flow / テナント未使用) で構成した場合も、
 * テナントを使う場合も、そのまま動く。
 * テナントごとに表示を変えたい場合は "*" の代わりにテナント ID をキーにする。
 */
const configs: Record<string, firebaseui.auth.CIAPHandlerConfig> = {
  [env.apiKey]: {
    authDomain: env.authDomain,
    displayMode: 'optionFirst',
    tenants: {
      '*': {
        displayName: env.providerName,
        // 認証は Keycloak だけに任せるので、UI を挟まず直接 IdP へリダイレクトする。
        // メール / パスワードも併用したい場合は immediateFederatedRedirect を外し、
        // signInOptions に 'password' を追加する。
        immediateFederatedRedirect: true,
        signInFlow: 'redirect',
        signInOptions: [
          {
            provider: env.oidcProviderId,
            providerName: env.providerName,
            buttonColor: '#2f6feb',
            iconUrl: PROVIDER_ICON,
          },
        ],
      },
    },
  },
};

function message(text: string): void {
  const element = document.getElementById('message');
  if (element) {
    element.textContent = text;
  }
}

// IAP から渡されるクエリパラメータ (apiKey / mode / tid / state) が無い場合、
// このページを直接開いている = IAP のフローの外にいるということ。
if (!new URLSearchParams(window.location.search).has('apiKey')) {
  message(
    'このページは IAP がリダイレクトしたときにだけ機能します。保護されたアプリの URL を開いてください。',
  );
}

const handler = new firebaseui.auth.FirebaseUiHandler('#firebaseui-auth-container', configs);

// gcip-iap 本体。start() が URL のモード (login / signout / reauth / selectAuthSession) を見て
// 必要な処理を実行し、完了後に元のアプリへ戻す。
const authentication = new ciap.Authentication(handler as unknown as ciap.AuthenticationHandler);
authentication.start();
