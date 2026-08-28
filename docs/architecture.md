# アーキテクチャと設計メモ

## 1. 認証と認可の分離

| | 担当 | 保存場所 |
| --- | --- | --- |
| 認証 (Authentication) | Keycloak | Keycloak のユーザー DB |
| 認可 (Authorization) | Identity Platform | ユーザーレコードのカスタムクレーム |

Keycloak は「誰であるか」だけを保証し、アプリ内の権限は Identity Platform 側で持ちます。
この分離の利点:

- IdP を差し替えても (Keycloak → Entra ID → SAML など) 認可の仕組みが変わらない
- 複数の IdP を並行運用しても、ロールの持ち方が 1 種類で済む
- IdP 管理者とアプリ管理者の権限を分離できる (Keycloak の管理権限がなくてもロール変更できる)

トレードオフ: 全社的な ID ガバナンス (入退社に伴う権限棚卸し) を IdP 側に一元化したい場合は、
逆に IdP をマスタにする方が向いています。その場合は「3. 他の選択肢」を参照してください。

## 2. Identity Platform でロール / グループをどう表現するか

Identity Platform には **ロールやグループという組み込みのエンティティは存在しません**。
提供されているのはユーザーごとの **カスタムクレーム** (任意の JSON) だけです。
([Configure custom claims on users](https://docs.cloud.google.com/identity-platform/docs/how-to-configure-custom-claims))

したがって「ロール」「グループ」はアプリ側で定義し、その割り当てをカスタムクレームとして
保存します。本サンプルの実装は `backend/src/roles.ts` と `backend/src/users.ts` です。

```
APP_ROLES  = app-admin | app-editor | app-viewer     ← 認可判定に使う単位
APP_GROUPS = platform-admins → [app-admin, app-editor]
             engineering     → [app-editor]
             everyone        → [app-viewer]          ← ロールを束ねる単位
```

書き込み時に `実効ロール = 直接付与のロール ∪ グループ由来のロール` を計算し、
`roles` クレームとして保存します。認可判定は `roles` だけを見ればよく、
グループの展開ロジックをリクエストごとに実行する必要はありません。

```json
{ "roles": ["app-editor", "app-viewer"], "groups": ["engineering"], "updatedAt": "2026-08-21T..." }
```

### 制約

| 制約 | 内容 | 対処 |
| --- | --- | --- |
| サイズ | カスタムクレーム全体で **1000 バイト**まで | ロール名を短くする / 方式 (c) へ移行 |
| 予約名 | `sub` `iss` `aud` `exp` `iat` `auth_time` `firebase` などは使用不可 | 独自の名前空間を使う |
| 反映タイミング | 次に発行される ID トークンから (既定で最大 1 時間) | `getIdToken(true)` / `revokeRefreshTokens()` |
| 検索性 | 「app-admin を持つユーザー一覧」を直接検索する API がない | `listUsers()` で全走査するか、方式 (c) で索引を持つ |
| 管理 UI | GCP コンソールにロール編集画面はない | 本サンプルのような管理 API / 画面を自前で用意する |
| 書き込み権限 | `setCustomUserClaims` には `roles/firebaseauth.admin` が必要 | 管理操作はバックエンド限定にする |

### 反映タイミングの扱い

```
管理者がロール変更 → setCustomUserClaims()
                        ↓
              対象ユーザーの既存 ID トークンは変わらない (最大 1 時間)
                        ↓
   (a) クライアントが getIdToken(true) を呼ぶ           → 即時反映 (再サインイン不要)
   (b) revokeRefreshTokens() + verifyIdToken(t, true)  → 即時失効 (再サインインが必要)
```

権限を**広げる**場合は (a)、**剥奪する**場合は (b) が安全です。
本サンプルは `REVOKE_ON_ROLE_CHANGE=true` で (b) に切り替えられます。
(b) を使う場合、`verifyIdToken` の第 2 引数 `checkRevoked` を `true` にする必要があります
(本サンプルは既定で有効。リクエストごとに Identity Platform への往復が発生します)。

## 3. 他の選択肢

### (a) IdP のロールを取り込む

Keycloak の realm ロールをそのまま使う方式。IdP がロールのマスタになります。
サインイン時にブロッキング関数 (`beforeSignIn`) で `context.credential.claims` から
ロールを読み取り、カスタムクレームへ書き込みます。

```hcl
# terraform: google_identity_platform_config
blocking_functions {
  triggers {
    event_type   = "beforeSignIn"
    function_uri = "https://asia-northeast1-<project>.cloudfunctions.net/before-sign-in"
  }
  forward_inbound_credentials { id_token = true }
}
```

IdP 側で権限を一元管理したい組織に向きますが、Cloud Functions の運用が増え、
IdP 管理者に依存することになります。

### (b) 本サンプルの方式: Identity Platform をマスタにする

追加のインフラなしで完結し、IdP に依存しません。ロールの種類が数十程度、
変更頻度が中程度までのアプリに向きます。

### (c) アプリの DB をマスタにする

Firestore / Cloud SQL に `user_roles` を持ち、カスタムクレームはキャッシュとして扱う
(あるいは使わずリクエストごとに DB を引く) 方式。

- 1000 バイト制限がなく、ロール階層や権限の粒度を自由に設計できる
- 「このロールを持つユーザー一覧」「変更履歴」を素直に実装できる
- 反映が即時になる (DB を引く場合)
- 代わりにリクエストごとの DB アクセスが増える

ロールが複雑化したら (b) → (c) へ移行するのが自然です。`roles` クレームを見て判定している
箇所が `requireRole()` に集約されているため、差し替えは局所的に済みます。

## 4. ID トークン検証で気をつける点

- ID トークンの既定の有効期限は 1 時間です。クライアント SDK が自動更新します。
- `verifyIdToken(token, true)` の第 2 引数 (`checkRevoked`) はユーザー無効化や
  `revokeRefreshTokens()` を検知しますが、Identity Platform への往復が発生します。
- カスタムクレームを書き込んだ直後は、クライアントで `getIdToken(true)` を呼ばないと
  新しいクレームが反映されません。
- `setCustomUserClaims()` は**全置換**です。他の用途のクレームがある場合は
  既存値を読んでマージしてから書き込みます (`backend/src/users.ts` の `assignRoles`)。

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

## 6. マルチテナント (任意)

`terraform` の `use_tenant = true` で有効化できます。テナントは 1 プロジェクト内に
**ユーザー空間と IdP 設定のサイロ**を作る仕組みで、B2B (顧客ごとに認証を分ける) 向けです。

**テナントはロールの代替ではありません。** テナントを使っても、ロール / グループは
テナント内ユーザーのカスタムクレームとして持ちます (2 章の仕組みがそのまま各テナント配下に入る)。

| | テナントごと | 親プロジェクトから継承 |
| --- | --- | --- |
| IdP 設定 (OIDC / SAML / パスワード) | ✅ | |
| ユーザー (UID 空間) | ✅ 完全に分離 | |
| ロール / グループの割り当て | ✅ (テナント内ユーザーのクレーム) | |
| 承認済みドメイン / リダイレクト URI | | ✅ |

継承のおかげで、Keycloak クライアントに登録する redirect URI は
`https://<project>.firebaseapp.com/__/auth/handler` のままテナントを増やせます。

### 有効化したときの差分

Terraform — OIDC の登録先がテナント配下になる (リソース型が別なので `count` で切り替え):

```hcl
resource "google_identity_platform_config" "default" {
  multi_tenant { allow_tenants = true }   # プロジェクトでマルチテナンシーを有効化
}

resource "google_identity_platform_tenant" "default" {
  display_name = var.tenant_display_name
}

resource "google_identity_platform_tenant_oauth_idp_config" "keycloak" {
  tenant = google_identity_platform_tenant.default[0].name   # tenant ID はサーバー生成
  name   = "oidc.keycloak"
  # ...
}
```

フロントエンド — サインイン前にテナントを指定する (`frontend/src/auth.ts`):

```ts
auth.tenantId = env.tenantId ?? null;   // これ以降の signIn はこのテナントで解決される
```

バックエンド — **ここが一番重要な分岐です** (`backend/src/firebase.ts`):

```ts
// ❌ プロジェクトレベルの verifyIdToken は、同じプロジェクト内なら
//    「どのテナントで発行されたトークンでも」通してしまう
await getAuth().verifyIdToken(token);

// ✅ テナントを固定して検証する (不一致なら auth/mismatching-tenant-id)
await getAuth().tenantManager().authForTenant(tenantId).verifyIdToken(token);
```

本サンプルは `TENANT_ID` 環境変数の有無で `userAuth` を切り替え、
`listUsers` / `setCustomUserClaims` / `getUser` もすべて同じ `userAuth` 経由にしています。
ID トークンには `firebase.tenant` クレームが入るので、`/api/me` でも確認できます。

### 注意点

- **UID はテナントごと**。同じ人が 2 テナントにいれば別ユーザー・別 UID になり、
  ロールもそれぞれ独立して管理します
- **後付けが重い**。既存の非テナントユーザーをテナントへ移す手段がないため、
  使うかどうかは最初に決めてください
- テナントを増やす運用 (顧客ごとに 1 テナント) では、Terraform の `for_each` で
  テナントと IdP 設定を回すか、Admin SDK の `tenantManager().createTenant()` を使います
- コンソールからサインアップ / ユーザー削除の無効化はできません
  (Terraform の `client.permissions` ブロックで設定します)
- テナント数のクォータは [Quotas and limits](https://cloud.google.com/identity-platform/quotas) を参照

### 使うべきか

顧客企業ごとに別の IdP を割り当てたい (A 社は Keycloak、B 社は Entra ID) かつ
ユーザー空間を厳密に分けたいなら有効です。単一組織向けアプリなら不要で、
カスタムクレームに `orgId` を持たせる方が単純です。

## 7. Cloud IAP を挟む場合

アプリの手前に Cloud IAP を置き、**外部 ID (Identity Platform)** で構成すると、
未認証のリクエストはアプリに届かなくなります。このとき IAP は Identity Platform の
ID トークンのペイロードを `gcip` クレームに載せた JWT (`x-goog-iap-jwt-assertion`) を
アプリへ転送するため、**2 章のロール / グループの仕組みはそのまま使えます**。

```
Bearer 方式 : [ブラウザ] --ID トークン--> [アプリ] verifyIdToken()
IAP 方式    : [ブラウザ] --IAP セッション--> [IAP] --gcip クレーム入り JWT--> [アプリ] ES256 署名検証
```

重要なのは認可の担当です。

| | 認証 | 認可 |
| --- | --- | --- |
| IAP + Google ID | IAP + Google アカウント | **IAM** (`roles/iap.httpsResourceAccessor`) |
| IAP + 外部 ID | IAP + Identity Platform | **アプリ** (gcip クレームの roles) |

外部 ID では IAM による認可が行われないため、IAP は「未認証を弾く層」に徹し、
「誰が何をできるか」は引き続きアプリ側 (`requireRole()`) が決めます。
詳細と手順は [iap.md](iap.md) を参照してください。

## 8. 本番運用チェックリスト

- [ ] Terraform state を GCS バックエンドに置き、バケットへのアクセスを制限する
- [ ] OIDC クライアントシークレットを Secret Manager で管理する (`TF_VAR_` 経由で注入)
- [ ] `authorized_domains` を本番ドメインのみに絞る
- [ ] API キーの HTTP リファラ制限を本番ドメインに設定する
- [ ] `keycloak/realm-export.json` の初期パスワード / シークレットを差し替える
- [ ] バックエンドの CORS 許可オリジンを本番ドメインのみにする
- [ ] ロール変更を監査ログに残す (誰がいつ誰の権限を変えたか)
- [ ] 権限剥奪時に `revokeRefreshTokens()` を呼ぶ運用にする
- [ ] マルチテナントを使うかを**最初に**決める (後からの移行手段がないため)
- [ ] IAP を使う場合、アプリを LB 経由でしか到達できないようにする
      (Cloud Run なら `--no-allow-unauthenticated` + `--ingress internal-and-cloud-load-balancing`)
- [ ] IAP を使う場合、`IAP_AUDIENCE` を必ず設定する (aud 未検証の JWT 検証は無意味)
