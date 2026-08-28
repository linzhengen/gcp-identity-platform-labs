# gcp-identity-platform-labs

Google Cloud **Identity Platform** と **Keycloak (OIDC)** を連携させるサンプル一式です。
インフラ (Terraform)、バックエンド API (Node.js / Express)、フロントエンド (React / Vite)、
ローカル検証用の Keycloak (Docker Compose) が含まれます。

**役割分担**

| | 担当 |
| --- | --- |
| 認証 (誰であるか) | Keycloak (OIDC IdP) |
| 認可 (何ができるか) | **Identity Platform のカスタムクレーム** (ロール / グループ) |

Keycloak 側のロールは一切使いません。ロールとグループはアプリが定義し、
Identity Platform のユーザーレコードに割り当てを保存します。
そのため IdP を Keycloak から別のものに差し替えても認可の仕組みは変わりません。

```
.
├── terraform/    Identity Platform の設定と OIDC プロバイダ登録 (+ 任意で Cloud IAP)
├── keycloak/     ローカル検証用 Keycloak + realm インポート定義 (認証のみ)
├── backend/      ID トークン / IAP アサーション検証 + ロール / グループ管理 API
├── frontend/     サインイン画面 + ロール割り当て UI
├── iap-signin/   Cloud IAP (外部 ID) 用のサインインページ (任意)
└── docs/         アーキテクチャ / 料金 / IAP のメモ
```

## 全体の流れ

```
[ブラウザ] --(1) signInWithPopup--> [Identity Platform] --(2) OIDC--> [Keycloak]
     ^                                      |
     |     (3) ID トークン (roles / groups のカスタムクレーム入り)
     |                                      v
     +--(4) Authorization: Bearer <ID token>--> [バックエンド API]
                                                     |
                                    (5) 署名検証 + roles で認可判定
```

1. フロントエンドが `oidc.keycloak` プロバイダでサインインを開始する
2. Identity Platform が Keycloak へ Authorization Code フローでリダイレクトする
3. Identity Platform がアプリ用の ID トークンを発行する。
   ロール / グループはカスタムクレームとして同じトークンに載る
4. フロントエンドはその ID トークンを `Authorization` ヘッダーでバックエンドへ送る
5. バックエンドは firebase-admin で署名を検証し、`roles` クレームで認可判定する

## ロールとグループ

Identity Platform には「ロール」「グループ」という組み込みのエンティティがありません。
本サンプルではアプリ側でマスタを定義し (`backend/src/roles.ts`)、
ユーザーへの割り当てを **カスタムクレーム** (`setCustomUserClaims`) で保存します。

```ts
export const APP_ROLES = ['app-admin', 'app-editor', 'app-viewer'] as const;

export const APP_GROUPS = {
  'platform-admins': ['app-admin', 'app-editor'],
  engineering: ['app-editor'],
  everyone: ['app-viewer'],
};
```

- ロールを直接付与しても、グループで束ねてもよい
- 保存時に両者を合成した **実効ロール** を計算し、`roles` クレームとして書き込む
- 認可判定側 (`requireRole()`) は `roles` だけを見ればよい

保存されるクレームの例:

```json
{ "roles": ["app-editor", "app-viewer"], "groups": ["engineering"], "updatedAt": "..." }
```

> カスタムクレームは合計 **1000 バイト**までです。バックエンドは書き込み前にサイズを検証します。
> ロールが多い / 頻繁に変わる場合は Firestore などをマスタにする方式を検討してください
> ([docs/architecture.md](docs/architecture.md) 参照)。

## マルチテナント (任意)

`terraform` の `use_tenant = true` で、OIDC プロバイダをプロジェクト直下ではなく
**テナント**配下に登録できます。テナントはユーザー空間と IdP 設定を分離する仕組みで、
B2B (顧客ごとに認証を分ける) 向けの機能です。

```hcl
# terraform.tfvars
use_tenant          = true
tenant_display_name = "Customer A"
```

```bash
terraform output tenant_id      # 例: customer-a-xxxxx
# backend/.env  : TENANT_ID=customer-a-xxxxx
# frontend/.env : VITE_TENANT_ID=customer-a-xxxxx
```

有効にすると:

- フロントエンドはサインイン前に `auth.tenantId` を設定する
- バックエンドは `tenantManager().authForTenant(id)` 経由で検証する
  (プロジェクトレベルの `verifyIdToken()` は**他テナントのトークンも通してしまう**ため)
- ロール / グループの持ち方は変わりません (テナント内ユーザーのカスタムクレーム)

**テナントはロールの代替ではありません。** UID もテナントごとに独立し、既存の
非テナントユーザーを後からテナントへ移す手段はないので、使うかどうかは最初に決めてください。
詳細は [docs/architecture.md](docs/architecture.md#6-マルチテナント-任意) を参照。

## Cloud IAP と連携する (任意)

`terraform` の `enable_iap = true` で、アプリを **Cloud IAP** の背後に置けます。
IAP を **外部 ID (Identity Platform)** で構成すると、Google アカウントではなく
Keycloak でサインインしたユーザーが IAP を通過できるようになります。

```
[ブラウザ] --> [IAP] --未認証ならリダイレクト--> [サインインページ (iap-signin/)]
                 |                                    -> Identity Platform -> Keycloak
                 v
      x-goog-iap-jwt-assertion (gcip クレームに roles / groups 入り)
                 v
            [バックエンド] 署名検証 -> roles で認可判定
```

**ロールの持ち方は変わりません。** IAP は Identity Platform の ID トークンのペイロードを
`gcip` クレームとしてそのまま転送するため、カスタムクレームの `roles` / `groups` が
バックエンドまで届き、`requireRole()` のコードは共通のまま使えます。

```bash
# バックエンド: 受け取り方を切り替える
AUTH_MODE=iap          # bearer (既定) / iap / both
IAP_AUDIENCE=/projects/<プロジェクト番号>/global/backendServices/<ID>
```

> **注意: 外部 ID を使う IAP は IAM で認可しません。**
> `roles/iap.httpsResourceAccessor` による制御は効かず、Identity Platform で
> サインインできた人は全員リソースに到達します。権限の判定はアプリの責務です。

手順とハマりどころは [docs/iap.md](docs/iap.md) を参照してください。

## 料金

Identity Platform は認証方式によって料金の Tier が分かれます。
**OIDC / SAML は Tier 2 で、無料枠が 50 MAU、超過分は $0.015/MAU (定額)** です。
メールやソーシャルの Tier 1 (無料枠 50,000 MAU) とは無料枠が 1,000 倍違うため、
Keycloak 連携を採用する場合はここを最初に確認してください。

| | 無料枠 | 超過分 |
| --- | --- | --- |
| Tier 1 (メール / 電話 / 匿名 / ソーシャル) | 50,000 MAU | $0.0055 〜 $0.0025 |
| **Tier 2 (OIDC / SAML)** | **50 MAU** | **$0.015** |

詳細は [docs/pricing.md](docs/pricing.md) を参照してください。

## 前提

- 課金が有効な GCP プロジェクト (Identity Platform は課金必須)
- `gcloud` CLI / Terraform >= 1.15 / Node.js >= 20 / Docker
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
| ユーザー | `alice` / `password` |
| ユーザー | `bob` / `password` |

realm にはロールを定義していません (認証のみを担当するため)。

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
terraform plan
terraform apply
```

プロバイダのバージョンは `.terraform.lock.hcl` で固定しています
(Terraform 1.15.9 / google provider 7.45.0 で `validate` と `plan` を検証済み)。
ロックファイルには linux / macOS (Intel・Apple Silicon) / Windows のチェックサムを含めているため、
どの環境でも `terraform init` がそのまま通ります。

作成されるもの:

- `identitytoolkit.googleapis.com` の有効化
- `google_identity_platform_config` (承認済みドメイン、メール/パスワードサインイン)
- `google_identity_platform_oauth_idp_config` — Keycloak を `oidc.keycloak` として登録
- フロントエンド用 API キー (identitytoolkit のみに制限)
- バックエンド用サービスアカウント (`roles/firebaseauth.admin`)

> カスタムクレームの書き込みには `roles/firebaseauth.admin` が必要です。
> ID トークンの検証だけなら IAM 権限は不要です。

apply 後、Keycloak クライアントの **Valid redirect URIs** に次の値を登録します。

```bash
terraform output auth_handler_url
# => https://<project-id>.firebaseapp.com/__/auth/handler
```

### 3. バックエンドを起動する

```bash
cd backend
cp .env.example .env      # GCP_PROJECT_ID を編集
gcloud auth application-default login
npm install
npm run dev               # http://localhost:8081
```

| エンドポイント | 必要な権限 | 説明 |
| --- | --- | --- |
| `GET /healthz` | なし | 稼働確認 |
| `GET /api/me` | 認証 | 検証済み ID トークンの内容 (roles / groups 含む) |
| `POST /api/session/bootstrap` | 認証 | 初回サインイン時に既定グループを付与 |
| `GET /api/roles` | 認証 | ロール / グループのマスタ定義 |
| `GET /api/admin/users` | `app-admin` | ユーザー一覧と割り当て状況 |
| `PUT /api/admin/users/:uid/roles` | `app-admin` | ロール / グループの割り当てを更新 |

`TENANT_ID` を設定すると、すべてのユーザー操作がそのテナント配下に限定されます。
`AUTH_MODE=iap` を設定すると、認証情報を `Authorization` ヘッダーではなく
IAP の署名付きヘッダーから受け取ります ([docs/iap.md](docs/iap.md))。

### 4. 最初の管理者を作る

ロール付与 API 自体が `app-admin` を要求するため、1 人目だけは CLI で付与します。
(対象ユーザーは 1 度サインインしてユーザーレコードが作られている必要があります)

```bash
cd backend
npm run grant-role -- --email alice@example.com --roles app-admin
npm run grant-role -- --email bob@example.com --groups engineering
```

付与後、対象ユーザーはブラウザで「ID トークンを強制更新」を押すか再サインインすると反映されます。

### 5. フロントエンドを起動する

```bash
cd frontend
cp .env.example .env
# terraform output -raw frontend_env の内容を貼り付けても可
npm install
npm run dev               # http://localhost:5173
```

`alice / password` でサインインすると、`app-admin` を持つ場合はユーザー一覧と
ロール / グループ割り当て UI が使えます。チェックボックスを操作して保存すると、
Identity Platform のカスタムクレームが更新されます。

## 動作確認のポイント

```bash
curl -s http://localhost:8081/api/me -H "Authorization: Bearer $ID_TOKEN" | jq
```

- `signInProvider` が `oidc.keycloak` になっていること
- `roles` / `groups` に割り当てた値が入っていること
- グループを付けると、そのグループが内包するロールが `roles` に展開されること

## 注意事項

- **カスタムクレームは次に発行される ID トークンから反映されます。** 既存トークンは
  最大 1 時間有効なので、即時反映したい場合はクライアントで `getIdToken(true)` を呼ぶか、
  `REVOKE_ON_ROLE_CHANGE=true` でリフレッシュトークンを失効させます (要再サインイン)。
- `keycloak/realm-export.json` のシークレットとパスワードは**ローカル検証専用**です。
  本番では必ず変更し、Secret Manager などで管理してください。
- Terraform の state には OIDC クライアントシークレットが平文で保存されます。
  リモート state (GCS バックエンド) と適切なアクセス制御を使用してください。
- 承認済みドメイン (`authorized_domains`) には、サインインを開始する本番ドメインを追加してください。
  テナントを使う場合も、この設定は親プロジェクトから継承されます。
