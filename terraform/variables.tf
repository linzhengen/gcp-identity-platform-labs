variable "project_id" {
  description = "GCP プロジェクト ID。Identity Platform は課金が有効なプロジェクトでのみ利用できます。"
  type        = string
}

variable "region" {
  description = "既定のリージョン。"
  type        = string
  default     = "asia-northeast1"
}

variable "authorized_domains" {
  description = <<-EOT
    Identity Platform の承認済みドメイン。
    サインインのポップアップ / リダイレクトを開始するオリジンのホスト名を列挙します。
    ローカル開発では "localhost" が必須です。
  EOT
  type        = list(string)
  default     = ["localhost"]
}

variable "oidc_provider_id" {
  description = "OIDC プロバイダ ID。Identity Platform の仕様上 \"oidc.\" で始まる必要があります。"
  type        = string
  default     = "oidc.keycloak"

  validation {
    condition     = startswith(var.oidc_provider_id, "oidc.")
    error_message = "oidc_provider_id は \"oidc.\" で始まる必要があります (例: oidc.keycloak)。"
  }
}

variable "oidc_display_name" {
  description = "管理コンソールやエラーメッセージに表示される名前。"
  type        = string
  default     = "Keycloak"
}

variable "oidc_issuer" {
  description = <<-EOT
    Keycloak realm の issuer URL。
    例: https://keycloak.example.com/realms/idp-labs
    末尾にスラッシュを付けないでください (.well-known/openid-configuration を Google が解決できる必要があります)。
    Google 側から到達できる公開 URL である必要があり、http://localhost:8080 は利用できません。
  EOT
  type        = string

  validation {
    condition     = startswith(var.oidc_issuer, "https://")
    error_message = "oidc_issuer は https:// で始まる公開到達可能な URL である必要があります。"
  }
}

variable "oidc_client_id" {
  description = "Keycloak 側で作成したクライアント ID。"
  type        = string
  default     = "gcp-identity-platform"
}

variable "oidc_client_secret" {
  description = <<-EOT
    Keycloak クライアントシークレット。Authorization Code フローを使う場合に必須です。
    tfvars に直接書かず TF_VAR_oidc_client_secret 環境変数で渡すことを推奨します。
  EOT
  type        = string
  sensitive   = true
}

variable "oidc_use_code_flow" {
  description = <<-EOT
    true: Authorization Code フロー (client_secret が必要 / 推奨)
    false: Implicit (id_token) フロー
  EOT
  type        = bool
  default     = true
}

variable "enable_email_password_signin" {
  description = "メール/パスワードでのサインインも有効にするか。"
  type        = bool
  default     = true
}

variable "create_browser_api_key" {
  description = "フロントエンド用の API キーを Terraform で作成するか。"
  type        = bool
  default     = true
}

variable "browser_api_key_referrers" {
  description = "作成する API キーに設定する HTTP リファラ制限。空リストの場合は制限なし。"
  type        = list(string)
  default     = ["http://localhost:5173/*"]
}

# ---------------------------------------------------------------------------
# マルチテナント (任意)
# ---------------------------------------------------------------------------
variable "use_tenant" {
  description = <<-EOT
    true にすると OIDC プロバイダをプロジェクト直下ではなくテナント配下に登録します。
    テナントはユーザー空間と IdP 設定を分離する仕組みで、B2B 用途向けです。
    ロール / グループの管理方法は変わりません (テナント内ユーザーのカスタムクレーム)。

    注意: 既存の非テナントユーザーをテナントへ移行する手段はないため、
    使うかどうかは最初に決めてください。
  EOT
  type        = bool
  default     = false
}

variable "tenant_display_name" {
  description = "テナントの表示名 (use_tenant = true のときのみ使用)。"
  type        = string
  default     = "Customer A"
}

# ---------------------------------------------------------------------------
# Cloud IAP (任意)
# ---------------------------------------------------------------------------
variable "enable_iap" {
  description = <<-EOT
    true にすると、Cloud Run 上のアプリを外部 HTTPS ロードバランサ + Cloud IAP の
    背後に配置し、IAP を「外部 ID (Identity Platform)」で構成します。

    注意: 外部 ID を使う IAP は IAM による認可を行いません。
    Identity Platform でサインインできた人は全員リソースに到達し、
    ロールによる認可はアプリ側の責務になります。
  EOT
  type        = bool
  default     = false
}

variable "iap_domain" {
  description = <<-EOT
    IAP 配下のアプリを公開するドメイン (例: app.example.com)。
    Google マネージド証明書を発行するため、このドメインの A レコードを
    terraform output iap_ip_address のアドレスに向けておく必要があります。
  EOT
  type        = string
  default     = ""

  validation {
    condition     = !var.enable_iap || var.iap_domain != ""
    error_message = "enable_iap = true のときは iap_domain が必須です。"
  }
}

variable "iap_cloud_run_service" {
  description = <<-EOT
    IAP で保護する Cloud Run サービス名。var.region に存在している必要があります。
    Terraform は Cloud Run サービス自体を作成しません
    (イメージのビルドと初回デプロイが先に必要なため / docs/iap.md 参照)。
  EOT
  type        = string
  default     = "identity-platform-app"
}

variable "iap_resource_prefix" {
  description = "IAP 用に作成するロードバランサ関連リソースの名前プレフィックス。"
  type        = string
  default     = "identity-platform-iap"
}

variable "iap_login_page_uri" {
  description = <<-EOT
    未認証リクエストのリダイレクト先 (自前でホストするサインインページ)。
    空の場合は https://<project_id>.firebaseapp.com/index.html を使います
    (iap-signin/ を Firebase Hosting にデプロイした場合の URL)。

    このページは **IAP の外側**に置く必要があります。IAP 配下に置くと
    サインインページ自体が保護され、リダイレクトが無限ループします。
  EOT
  type        = string
  default     = ""
}
