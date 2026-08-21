# アーキテクチャと設計メモ

## 1. なぜ Identity Platform を挟むのか

Keycloak に直接つなぐ構成でも認証はできますが、Identity Platform を挟むと次の利点があります。

- 複数の IdP (Keycloak / Google / SAML / メール+パスワード) を **1 種類の ID トークン**に統一できる
- バックエンドは `firebase-admin` の `verifyIdToken()` だけで済み、IdP ごとの差異を吸収しなくてよい
- マルチテナント (`google_identity_platform_tenant`) やブロッキング関数など GCP 側の機能が使える

## 2. サインインのシーケンス

```
ブラウザ            Identity Platform         Keycloak            バックエンド
   |                       |                     |                     |
   |-- signInWithPopup --->|                     |                     |
   |                       |-- /auth (code) ---->|                     |
   |<---------------- ログイン画面 --------------|                     |
   |-- 認証情報 ------------------------------->|                     |
   |                       |<-- code ------------|                     |
   |                       |-- /token (code + client_secret) --------->|
   |                       |<-- id_token / access_token --|            |
   |<-- IdP の ID トークン + Keycloak の id_token --|                  |
   |                       |                     |                     |
   |-- POST /api/sync-roles (Keycloak の id_token) ------------------->|
   |                       |                     |<-- JWKS 取得 ------|
   |                       |<-- setCustomUserClaims(roles) ------------|
   |-- getIdToken(true) -->|                     |                     |
   |<-- roles 入りの ID トークン --|                                    |
   |-- GET /api/admin/users (Bearer) --------------------------------->|
```

## 3. ロールをどう運ぶか

Identity Platform の ID トークンには、OIDC IdP のカスタムクレームがそのまま載りません。
選択肢は 3 つあります。

### (a) 本サンプルの方式: バックエンドでの検証 + カスタムクレーム

フロントエンドが `OAuthProvider.credentialFromResult(result).idToken` で取得した
**Keycloak の ID トークン**をバックエンドへ送り、バックエンドが Keycloak の JWKS で
署名 / issuer / audience / 有効期限を検証してからロールを読み取ります
(`backend/src/keycloak.ts`)。検証済みのロールだけを `setCustomUserClaims()` で書き込むため、
クライアントから任意のロールを詐称することはできません。

- 追加のインフラが不要で、ローカルでも完結する
- ロールが変わるのは次回サインイン時 (または再同期時) なので、即時反映が必要な用途には向かない

### (b) ブロッキング関数 (beforeSignIn)

Cloud Functions の `beforeSignIn` トリガーでは `context.credential.claims` に IdP の
生クレームが渡るため、サインインのたびにサーバー側でロールを付与できます。
本番ではこちらの方が堅牢です。Terraform では
`google_identity_platform_config` の `blocking_functions` ブロックで設定します。

```hcl
blocking_functions {
  triggers {
    event_type   = "beforeSignIn"
    function_uri = "https://asia-northeast1-<project>.cloudfunctions.net/before-sign-in"
  }
  forward_inbound_credentials {
    id_token = true
  }
}
```

### (c) アプリ側の DB でロールを持つ

Identity Platform は認証 (Authentication) のみを担当し、認可 (Authorization) は
自前のユーザーテーブルで管理する方式です。ロール管理が複雑な場合はこれが一番素直です。

## 4. ID トークン検証で気をつける点

- `verifyIdToken(token, true)` の第 2 引数 (`checkRevoked`) を `true` にすると、
  ユーザー無効化や `revokeRefreshTokens()` によるセッション破棄を検知できます。
  ただしリクエストごとに Identity Platform への往復が発生します。
- ID トークンの既定の有効期限は 1 時間です。クライアント SDK が自動更新します。
- カスタムクレームを書き込んだ直後は、クライアントで `getIdToken(true)` を呼ばないと
  新しいクレームが反映されません。
- カスタムクレームの合計サイズは 1000 バイトまでです。ロールが多い場合は
  ID を短くするか、方式 (c) を検討してください。

## 5. Keycloak を公開する必要性

Identity Platform は Google 側のサーバーから issuer のディスカバリ文書と
トークンエンドポイントにアクセスします。したがって Keycloak は
**インターネットから HTTPS で到達できる**必要があります。

| 用途 | 推奨 |
| --- | --- |
| ローカル検証 | ngrok / Cloud Run 上の Keycloak |
| ステージング / 本番 | Cloud Run + Cloud SQL、または GKE 上の Keycloak |

`KC_HOSTNAME` を公開 URL に合わせて設定しないと、Keycloak が発行するトークンの
`iss` がローカルアドレスのままになり、Identity Platform 側の issuer 検証に失敗します。

## 6. 本番運用チェックリスト

- [ ] Terraform state を GCS バックエンドに置き、バケットへのアクセスを制限する
- [ ] OIDC クライアントシークレットを Secret Manager で管理する (`TF_VAR_` 経由で注入)
- [ ] `authorized_domains` を本番ドメインのみに絞る
- [ ] API キーの HTTP リファラ制限を本番ドメインに設定する
- [ ] `keycloak/realm-export.json` の初期パスワード / シークレットを差し替える
- [ ] バックエンドの CORS 許可オリジンを本番ドメインのみにする
- [ ] マルチテナントが必要なら `google_identity_platform_tenant` +
      `google_identity_platform_tenant_oauth_idp_config` に置き換える
