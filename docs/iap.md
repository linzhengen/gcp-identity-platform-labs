# Cloud IAP と連携する (外部 ID = Identity Platform)

Cloud IAP (Identity-Aware Proxy) は、アプリの手前で認証を強制するリバースプロキシです。
既定では **Google アカウント**でのログインを要求しますが、**外部 ID (External Identities)** を
有効にすると、Identity Platform のユーザー (= 本サンプルでは Keycloak でサインインしたユーザー)
でアクセスできるようになります。

アプリから見た違いはここです。

| | Bearer 方式 (既存) | IAP 方式 |
| --- | --- | --- |
| 誰が認証を強制するか | アプリ (未検証のリクエストも到達する) | IAP (未認証はアプリに届かない) |
| クレームの運び方 | `Authorization: Bearer <ID トークン>` | `x-goog-iap-jwt-assertion` の `gcip` クレーム |
| 検証方法 | firebase-admin の `verifyIdToken()` | IAP の公開鍵 (ES256) で JWT を検証 |
| サインイン UI | アプリ内 (`signInWithPopup`) | IAP 外に置いた専用ページ (`iap-signin/`) |
| ロール / グループ | Identity Platform のカスタムクレーム | **同じ** (gcip クレームに載って渡ってくる) |

**ロールの持ち方は変わりません。** IAP は Identity Platform の ID トークンのペイロードを
そのまま `gcip` クレームに載せて転送するため、`roles` / `groups` のカスタムクレームは
そのままバックエンドに届きます。認可判定 (`requireRole`) のコードは共通です。

## 全体の流れ

```
                    (1) 未認証アクセス
[ブラウザ] ---------------------------> [IAP] --(2) リダイレクト--> [サインインページ]
                                                                    (iap-signin/ = IAP の外)
                                                                          |
                                              (3) Identity Platform → Keycloak で認証
                                                                          |
                                        (4) gcip-iap が ID トークンを IAP へ引き渡す
                                                                          v
[ブラウザ] --(5) IAP セッション--> [IAP] --(6) x-goog-iap-jwt-assertion--> [Cloud Run のアプリ]
                                                                            |
                                              (7) IAP 公開鍵で署名検証 → gcip クレームの roles で認可
```

## ⚠️ 外部 ID を使う IAP は IAM で認可しない

これが設計上いちばん重要な点です。

Google アカウントで IAP を使う場合は `roles/iap.httpsResourceAccessor` を付与された
プリンシパルだけがアクセスできます。しかし **外部 ID を有効にすると IAM による認可は行われません**
([External identities](https://cloud.google.com/iap/docs/external-identities))。
設定した Identity Platform のテナント (またはプロジェクト) でサインインできた人は、
全員リソースに到達します。

```
Google ID     : 認証 = IAP + Google / 認可 = IAM
外部 ID (本編) : 認証 = IAP + Identity Platform / 認可 = アプリ (gcip クレームの roles)
```

つまり IAP は「未認証を弾く層」であって「権限の層」ではありません。
本サンプルではアプリ側の `requireRole('app-admin')` が権限の層になります。
そのため `terraform/iap.tf` では IAM バインディングを一切作成していません。

## セットアップ

前提: [README](../README.md) の手順で Identity Platform と Keycloak の連携が動いていること。

### 1. アプリを Cloud Run にデプロイする

IAP は HTTPS ロードバランサのバックエンドサービスに対して有効化します。
ここでは Cloud Run をバックエンドにします (Terraform は Cloud Run サービス自体を作りません。
イメージのビルドと初回デプロイが先に必要なためです)。

画面と API は**同一オリジン**に置きます。そうすると画面は認証情報を自分で扱う必要がなく、
IAP のセッションだけで API を呼べます。バックエンドは `STATIC_DIR` を設定すると
ビルド済みフロントエンドを配信します (`backend/public/` が置き場です)。

```bash
make iap-build      # frontend を VITE_AUTH_MODE=iap でビルドし backend/public/ へ配置

cd backend
gcloud run deploy identity-platform-app \
  --source . \
  --region asia-northeast1 \
  --no-allow-unauthenticated \
  --ingress internal-and-cloud-load-balancing \
  --set-env-vars GCP_PROJECT_ID=<PROJECT_ID>,AUTH_MODE=iap,STATIC_DIR=public
```

`--no-allow-unauthenticated` と `--ingress internal-and-cloud-load-balancing` により、
**ロードバランサ (= IAP) を経由しないリクエストは Cloud Run に届きません**。
IAP をバイパスして直接アプリを叩かれると署名ヘッダーの検証をしていても意味がないため、
ここは必ず絞ってください。

> `IAP_AUDIENCE` はバックエンドサービス作成後にしか決まらないので、この時点では未設定でかまいません
> (手順 4 で設定します)。

### 2. IAP のサービスエージェントを作る

ロードバランサから Cloud Run を呼ぶのは IAP のサービスエージェントです。
Terraform が `roles/run.invoker` を付与するため、先にエージェントを作成しておきます。

```bash
gcloud beta services identity create \
  --service=iap.googleapis.com --project=<PROJECT_ID>
```

### 3. Terraform で IAP を有効化する

```hcl
# terraform.tfvars
enable_iap            = true
iap_domain            = "app.example.com"
iap_cloud_run_service = "identity-platform-app"
```

```bash
cd terraform
terraform apply

terraform output iap_ip_address     # → この IP に iap_domain の A レコードを向ける
terraform output -raw iap_audience  # → バックエンドの IAP_AUDIENCE
```

DNS を設定してから、Google マネージド証明書が `ACTIVE` になるまで待ちます (最大 1 時間程度)。

```bash
gcloud compute ssl-certificates describe identity-platform-iap-cert \
  --global --format="value(managed.status)"
```

作成されるもの:

- サーバーレス NEG → バックエンドサービス (**`iap { enabled = true }`**) → URL マップ → HTTPS プロキシ → 転送ルール
- `google_iap_settings` の `gcip_settings` — IAP に「外部 ID を使う」ことと、サインインページの URL を教える
- IAP サービスエージェントへの `roles/run.invoker`

`gcip_settings.tenant_ids` はテナントの使用有無で変わります。

| | `tenant_ids` | 呼び方 |
| --- | --- | --- |
| `use_tenant = false` | `["_<プロジェクト番号>"]` | agent flow (プロジェクト直下のユーザー空間) |
| `use_tenant = true` | `["<テナント ID>", ...]` | tenant flow (複数指定可) |

### 4. サインインページをデプロイする

IAP は未認証リクエストを `login_page_uri` にリダイレクトします。
このページは **IAP の外側**に置く必要があります (IAP 配下に置くとページ自体が保護され、
リダイレクトが無限ループします)。

`iap-signin/` がそのページです。中身は
[gcip-iap](https://www.npmjs.com/package/gcip-iap) + FirebaseUI で、
IAP との受け渡しプロトコル (state の検証、ID トークンの引き渡し、サインアウト、
セッション更新) はライブラリが処理します。

```bash
cd iap-signin
cp .env.example .env      # frontend/.env と同じ値でよい
npm install
npm run build

# 例: Firebase Hosting へ (<project>.firebaseapp.com は既に承認済みドメイン)
# 設定は iap-signin/firebase.json に含めてあります
npx firebase-tools deploy --only hosting --project <PROJECT_ID>
```

静的ファイルを配信できれば Firebase Hosting でなくてもかまいません
(Cloud Storage + LB、別の Cloud Run サービスなど)。条件は 2 つだけです。

- IAP の外側にあること
- そのホスト名が Identity Platform の `authorized_domains` に入っていること

既定の `login_page_uri` は `https://<project_id>.firebaseapp.com/index.html` です。
別のホストに置く場合は `iap_login_page_uri` を指定し、そのホスト名を
Identity Platform の `authorized_domains` にも追加してください。

```hcl
authorized_domains = ["localhost", "signin.example.com"]
iap_login_page_uri = "https://signin.example.com/index.html"
```

### 5. バックエンドに IAP 用の設定を入れる

```bash
cd terraform
terraform output -raw iap_backend_env
# GCP_PROJECT_ID=...
# AUTH_MODE=iap
# IAP_AUDIENCE=/projects/<プロジェクト番号>/global/backendServices/<バックエンドサービス ID>
```

```bash
gcloud run services update identity-platform-app \
  --region asia-northeast1 \
  --set-env-vars "$(cd terraform && terraform output -raw iap_backend_env | tr '\n' ',')"
```

`AUTH_MODE` は 3 つあります。

| 値 | 受け付けるもの |
| --- | --- |
| `bearer` (既定) | `Authorization: Bearer <ID トークン>` のみ。既存の動作 |
| `iap` | `x-goog-iap-jwt-assertion` のみ |
| `both` | IAP ヘッダーがあればそちら、なければ Bearer トークン (移行期向け) |

`IAP_AUDIENCE` は `AUTH_MODE=iap` / `both` で必須です。未設定だと起動時にエラーになります
(aud を検証しない IAP JWT の検証は、他リソース向けのトークンを通してしまうため無意味です)。

### 6. 画面の IAP モードについて

手順 1 の `make iap-build` は、フロントエンドを次の設定でビルドしています。

```bash
# frontend/.env (make iap-build は環境変数で同じ指定をします)
VITE_AUTH_MODE=iap
VITE_API_BASE_URL=          # 空 = 同一オリジンの相対 URL
```

IAP モードの画面は Firebase SDK を一切使いません (`frontend/src/auth.ts` の初期化は
遅延実行になっており、IAP モードでは呼ばれません)。IAP が既に認証を済ませているので、
画面は起動直後に `/api/me` を呼ぶだけです。サインアウトとセッション更新は
IAP のクエリパラメータで行います (`frontend/src/iap.ts`)。

```
GET  /                       → IAP セッションが無ければサインインページへリダイレクト
GET  /api/me                 → IAP が x-goog-iap-jwt-assertion を付けて転送
GET  /?gcp-iap-mode=GCIP_SIGNOUT        → サインアウト
GET  /?gcp-iap-mode=DO_SESSION_REFRESH  → セッション更新
```

## IAP JWT の中身

```jsonc
{
  "iss": "https://cloud.google.com/iap",
  "aud": "/projects/123456789012/global/backendServices/1234567890123456789",
  "sub": "securetoken.google.com/my-project/my-tenant:AbC123...",  // IAP 側の一意な ID
  "email": "securetoken.google.com/my-project/my-tenant:alice@example.com",
  "exp": 1700000600,
  "gcip": {                        // ← Identity Platform の ID トークンのペイロード
    "iss": "https://securetoken.google.com/my-project",
    "aud": "my-project",
    "sub": "AbC123...",            // ← Identity Platform の UID (grant-role で使うのはこちら)
    "email": "alice@example.com",
    "roles": ["app-editor", "app-viewer"],    // ← カスタムクレーム
    "groups": ["engineering"],                // ← カスタムクレーム
    "firebase": {
      "sign_in_provider": "oidc.keycloak",
      "tenant": "customer-a-xxxxx",           // テナント利用時のみ
      "sign_in_attributes": { }               // OIDC / SAML の追加属性 (必要なら)
    }
  }
}
```

バックエンドの検証手順 (`backend/src/iap.ts`):

1. `https://www.gstatic.com/iap/verify/public_key-jwk` の公開鍵で **ES256** の署名を検証する
2. `iss` が `https://cloud.google.com/iap` であること
3. `aud` が `IAP_AUDIENCE` と一致すること — **これを省くと他リソース向けの JWT を受け入れてしまう**
4. `exp` / `iat` (30 秒のずれを許容)
5. `gcip` クレームがあること — 無ければ IAP が外部 ID 用に構成されていない
6. `gcip.iss` / `gcip.aud` が自分のプロジェクトであること、`gcip.firebase.tenant` が `TENANT_ID` と一致すること
   (IAP のリソースには複数テナントを紐付けられるため、テナントの突き合わせはアプリの責務)

`x-goog-authenticated-user-email` などの署名なしヘッダーは**使わないでください**。
信頼できるのは署名付きの `x-goog-iap-jwt-assertion` だけです。

## ロール変更の反映とセッション

```
管理者がロール変更 (setCustomUserClaims)
        ↓
Identity Platform の ID トークンは次回更新時に新しいクレームを持つ
        ↓
IAP セッションが更新されたタイミングで gcip クレームも新しくなる
```

Bearer 方式の `getIdToken(true)` に相当する即時反映の手段が、IAP 経由ではアプリ側にありません
(アプリは ID トークンを持たないため)。選択肢は 2 つです。

| やりたいこと | 方法 |
| --- | --- |
| 権限を**広げる** | IAP セッションの更新を待つ (画面の「IAP セッションを更新」= `?gcp-iap-mode=DO_SESSION_REFRESH`) |
| 権限を**剥奪する** | `REVOKE_ON_ROLE_CHANGE=true` — `revokeRefreshTokens()` により次のセッション更新で再認証が必要になる |

外部 ID の IAP セッションは既定で 1 時間です。切れると API は 401 を返すので、
画面側で `?gcp-iap-mode=DO_SESSION_REFRESH` を開いてセッションを張り直します
(`frontend/src/iap.ts`)。サインアウトは `?gcp-iap-mode=GCIP_SIGNOUT` です。

## ハマりどころ

| 症状 | 原因 / 対処 |
| --- | --- |
| サインインページとアプリの間で無限リダイレクト | サインインページが IAP 配下にある。IAP の外に置く |
| サインインページで `auth/unauthorized-domain` | ページのホスト名が `authorized_domains` に無い |
| Keycloak で `invalid redirect_uri` | Keycloak の Valid redirect URIs に `https://<project>.firebaseapp.com/__/auth/handler` が無い (IAP を挟んでもこの URL は変わらない) |
| `gcip クレームがありません` | IAP が外部 ID 用に構成されていない (`gcip_settings` が未設定 / Google ID のまま) |
| `unexpected "aud" claim value` | `IAP_AUDIENCE` がバックエンドサービスの**数値 ID** になっていない (名前ではない) |
| 502 / 403 (LB → Cloud Run) | IAP サービスエージェントに `roles/run.invoker` が無い、または証明書がまだ `ACTIVE` でない |
| ローカルで IAP を試したい | できません。ローカルは `AUTH_MODE=bearer` で開発し、IAP は実環境で確認します |

## 料金

IAP 自体に追加料金はありませんが、外部 ID を使う場合は **Identity Platform の Tier 2
(OIDC / SAML: 無料枠 50 MAU、超過 $0.015/MAU)** が適用されます。
加えて外部 HTTPS ロードバランサの転送ルール / トラフィック課金がかかります。
詳細は [pricing.md](pricing.md) を参照してください。

## 参考

- [External identities](https://cloud.google.com/iap/docs/external-identities)
- [Enabling external identities](https://cloud.google.com/iap/docs/enable-external-identities)
- [Securing your app with signed headers](https://cloud.google.com/iap/docs/signed-headers-howto)
- [Using query parameters and headers](https://cloud.google.com/iap/docs/query-parameters-and-headers-howto)
- [Creating a sign-in page with FirebaseUI](https://cloud.google.com/iap/docs/using-firebaseui)
