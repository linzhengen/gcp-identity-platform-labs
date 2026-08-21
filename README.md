# gcp-identity-platform-labs

Google Cloud **Identity Platform** と **Keycloak (OIDC)** を連携させるサンプル一式です。
インフラ (Terraform)、バックエンド API (Node.js / Express)、フロントエンド (React / Vite)、
ローカル検証用の Keycloak (Docker Compose) が含まれます。

```
.
├── terraform/   Identity Platform の設定と OIDC プロバイダ登録
├── keycloak/    ローカル検証用 Keycloak + realm インポート定義
├── backend/     ID トークンを検証する API (Express + firebase-admin)
├── frontend/    サインイン画面 (React + Firebase Web SDK)
└── docs/        アーキテクチャと本番運用のメモ
```

## 全体の流れ

```
[ブラウザ] --(1) signInWithPopup--> [Identity Platform] --(2) OIDC--> [Keycloak]
     ^                                      |
     |            (3) Identity Platform の ID トークン (JWT)
     |                                      v
     +--(4) Authorization: Bearer <ID token>--> [バックエンド API]
                                                     |
                                       (5) firebase-admin で署名検証
```

1. フロントエンドが `oidc.keycloak` プロバイダでサインインを開始する
2. Identity Platform が Keycloak の認可エンドポイントへリダイレクトし、Authorization Code
   フローでトークンを取得する
3. Identity Platform がアプリ用の ID トークン (JWT) を発行する
4. フロントエンドはその ID トークンを `Authorization` ヘッダーでバックエンドへ送る
5. バックエンドは firebase-admin SDK で署名・issuer・audience・有効期限を検証する

Keycloak のロールは Identity Platform の ID トークンには自動では載りません。
本サンプルでは `POST /api/sync-roles` で Keycloak の ID トークンをバックエンドが検証し、
ロールをカスタムクレームとして書き戻します (詳細は [docs/architecture.md](docs/architecture.md))。

## 前提

- 課金が有効な GCP プロジェクト (Identity Platform は課金必須)
- `gcloud` CLI / Terraform >= 1.6 / Node.js >= 20 / Docker
- **Keycloak が公開 URL で到達できること。** Identity Platform は Google 側のサーバーから
  `<issuer>/.well-known/openid-configuration` とトークンエンドポイントへアクセスするため、
  `http://localhost:8080` は issuer に指定できません。ローカルの Keycloak を使う場合は
  ngrok や Cloud Run などで HTTPS 公開してください。

## セットアップ

### 1. Keycloak を用意する

```bash
make keycloak-up          # http://localhost:8080 (admin / admin)
```

`keycloak/realm-export.json` が自動インポートされ、以下が作成されます。

| 種別 | 値 |
| --- | --- |
| realm | `idp-labs` |
| クライアント | `gcp-identity-platform` (confidential / standard flow) |
| クライアントシークレット | `local-dev-secret-change-me` |
| ユーザー | `alice` / `password` (`app-admin`, `app-user`) |
| ユーザー | `bob` / `password` (`app-user`) |

ローカル Keycloak を公開する場合の例:

```bash
ngrok http 8080
# 発行された https://xxxx.ngrok-free.app を控える
# docker-compose.yml の KC_HOSTNAME に同じ URL を設定して再起動する
```

issuer は `https://<公開ホスト>/realms/idp-labs` になります。

### 2. Terraform で Identity Platform を構成する

```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars   # project_id と oidc_issuer を編集
export TF_VAR_oidc_client_secret='local-dev-secret-change-me'
terraform init
terraform apply
```

作成されるもの:

- `identitytoolkit.googleapis.com` の有効化
- `google_identity_platform_config` (承認済みドメイン、メール/パスワードサインイン)
- `google_identity_platform_oauth_idp_config` — Keycloak を `oidc.keycloak` として登録
- フロントエンド用 API キー (identitytoolkit のみに制限)
- バックエンド用サービスアカウント (`roles/firebaseauth.admin`)

apply 後、Keycloak クライアントの **Valid redirect URIs** に次の値を登録します。

```bash
terraform output auth_handler_url
# => https://<project-id>.firebaseapp.com/__/auth/handler
```

### 3. バックエンドを起動する

```bash
cd backend
cp .env.example .env      # GCP_PROJECT_ID / KEYCLOAK_ISSUER / KEYCLOAK_CLIENT_ID を編集
gcloud auth application-default login
npm install
npm run dev               # http://localhost:8081
```

| エンドポイント | 認証 | 説明 |
| --- | --- | --- |
| `GET /healthz` | 不要 | 稼働確認 |
| `GET /api/me` | 必要 | 検証済み ID トークンの内容を返す |
| `POST /api/sync-roles` | 必要 | Keycloak のロールをカスタムクレームへ同期 |
| `GET /api/admin/users` | `app-admin` ロール | ユーザー一覧 |

### 4. フロントエンドを起動する

```bash
cd frontend
cp .env.example .env
# terraform output -raw frontend_env の内容を貼り付けても可
npm install
npm run dev               # http://localhost:5173
```

「Keycloak でサインイン」から `alice / password` でログインすると、
Keycloak → Identity Platform → バックエンド API までの一連の流れを確認できます。
`alice` は `app-admin` ロールを持つため `GET /api/admin/users` も成功し、
`bob` では 403 が返ります。

## 動作確認のポイント

```bash
# ID トークンの中身を確認する (ブラウザの devtools で取得したトークンを使用)
curl -s http://localhost:8081/api/me -H "Authorization: Bearer $ID_TOKEN" | jq
```

- `signInProvider` が `oidc.keycloak` になっていること
- `roles` に Keycloak の realm ロールが入っていること (ロール同期後)

## 注意事項

- `keycloak/realm-export.json` のシークレットとパスワードは**ローカル検証専用**です。
  本番では必ず変更し、Secret Manager などで管理してください。
- Terraform の state には OIDC クライアントシークレットが平文で保存されます。
  リモート state (GCS バックエンド) と適切なアクセス制御を使用してください。
- 承認済みドメイン (`authorized_domains`) には、サインインを開始する本番ドメインを追加してください。

