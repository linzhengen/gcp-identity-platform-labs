locals {
  # Identity Platform のサインインハンドラ。Keycloak クライアントの
  # 有効なリダイレクト URI にこの値を登録する必要があります。
  # テナントを使う場合もこの URL は変わりません (親プロジェクトから継承)。
  auth_handler_url = "https://${var.project_id}.firebaseapp.com/__/auth/handler"

  # テナント ID はサーバー生成 (例: customer-a-xxxxx)。未使用時は null。
  tenant_id = var.use_tenant ? google_identity_platform_tenant.default[0].name : null

  oidc_provider_id = var.use_tenant ? google_identity_platform_tenant_oauth_idp_config.keycloak[0].name : google_identity_platform_oauth_idp_config.keycloak[0].name
}

# ---------------------------------------------------------------------------
# API の有効化
# ---------------------------------------------------------------------------
resource "google_project_service" "identitytoolkit" {
  project = var.project_id
  service = "identitytoolkit.googleapis.com"

  # 破棄時に API を無効化すると既存の認証基盤が停止するため無効化しない
  disable_on_destroy = false
}

resource "google_project_service" "apikeys" {
  count = var.create_browser_api_key ? 1 : 0

  project            = var.project_id
  service            = "apikeys.googleapis.com"
  disable_on_destroy = false
}

# ---------------------------------------------------------------------------
# Identity Platform 本体の設定
# ---------------------------------------------------------------------------
resource "google_identity_platform_config" "default" {
  project = var.project_id

  # 匿名ユーザーがプロバイダとリンクされていない状態になったら自動削除する
  autodelete_anonymous_users = true

  sign_in {
    allow_duplicate_emails = false

    email {
      enabled           = var.enable_email_password_signin
      password_required = true
    }
  }

  # サインインのポップアップ / リダイレクトを開始できるオリジン。
  # テナントを使う場合もこの設定は親プロジェクトから継承される。
  authorized_domains = distinct(concat(
    var.authorized_domains,
    ["${var.project_id}.firebaseapp.com"],
  ))

  # テナントを使う場合はプロジェクトでマルチテナンシーを有効化する
  dynamic "multi_tenant" {
    for_each = var.use_tenant ? [1] : []
    content {
      allow_tenants = true
    }
  }

  depends_on = [google_project_service.identitytoolkit]
}

# ---------------------------------------------------------------------------
# テナント (use_tenant = true のときのみ)
#
# テナントはユーザー空間と IdP 設定のサイロ。UID もテナントごとに独立するため、
# 同じ人が複数テナントにいる場合は別ユーザーとして扱われる。
# 承認済みドメインやリダイレクト URI は親プロジェクトから継承される。
# ---------------------------------------------------------------------------
resource "google_identity_platform_tenant" "default" {
  count = var.use_tenant ? 1 : 0

  project               = var.project_id
  display_name          = var.tenant_display_name
  allow_password_signup = var.enable_email_password_signin

  depends_on = [google_identity_platform_config.default]
}

# ---------------------------------------------------------------------------
# Keycloak を OIDC プロバイダとして登録
#
# プロジェクト直下とテナント配下は別リソースなので、use_tenant で切り替える。
# ---------------------------------------------------------------------------
resource "google_identity_platform_oauth_idp_config" "keycloak" {
  count = var.use_tenant ? 0 : 1

  project = var.project_id

  name          = var.oidc_provider_id
  display_name  = var.oidc_display_name
  issuer        = var.oidc_issuer
  client_id     = var.oidc_client_id
  client_secret = var.oidc_use_code_flow ? var.oidc_client_secret : null
  enabled       = true

  response_type {
    # code フローと id_token フローは排他。code フローには client_secret が必要。
    code     = var.oidc_use_code_flow
    id_token = !var.oidc_use_code_flow
  }

  depends_on = [google_identity_platform_config.default]
}

resource "google_identity_platform_tenant_oauth_idp_config" "keycloak" {
  count = var.use_tenant ? 1 : 0

  project = var.project_id
  tenant  = google_identity_platform_tenant.default[0].name

  name          = var.oidc_provider_id
  display_name  = var.oidc_display_name
  issuer        = var.oidc_issuer
  client_id     = var.oidc_client_id
  client_secret = var.oidc_use_code_flow ? var.oidc_client_secret : null
  enabled       = true
}

# ---------------------------------------------------------------------------
# フロントエンド用 API キー (identitytoolkit のみに制限)
# ---------------------------------------------------------------------------
resource "google_apikeys_key" "browser" {
  count = var.create_browser_api_key ? 1 : 0

  project      = var.project_id
  name         = "identity-platform-web"
  display_name = "Identity Platform Web Key"

  restrictions {
    api_targets {
      service = "identitytoolkit.googleapis.com"
    }

    dynamic "browser_key_restrictions" {
      for_each = length(var.browser_api_key_referrers) > 0 ? [1] : []
      content {
        allowed_referrers = var.browser_api_key_referrers
      }
    }
  }

  depends_on = [google_project_service.apikeys]
}

# ---------------------------------------------------------------------------
# バックエンド用サービスアカウント
# ID トークンの検証だけなら IAM 権限は不要ですが、
# カスタムクレーム付与 (setCustomUserClaims) には firebaseauth.admin が必要です。
# ---------------------------------------------------------------------------
resource "google_service_account" "backend" {
  project      = var.project_id
  account_id   = "identity-platform-backend"
  display_name = "Identity Platform sample backend"
}

resource "google_project_iam_member" "backend_firebaseauth_admin" {
  project = var.project_id
  role    = "roles/firebaseauth.admin"
  member  = "serviceAccount:${google_service_account.backend.email}"
}
