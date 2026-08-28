output "project_id" {
  description = "GCP プロジェクト ID (フロントエンドの VITE_GCP_PROJECT_ID)。"
  value       = var.project_id
}

output "oidc_provider_id" {
  description = "フロントエンドで new OAuthProvider() に渡すプロバイダ ID。"
  value       = local.oidc_provider_id
}

output "tenant_id" {
  description = <<-EOT
    テナント ID (use_tenant = false のときは null)。
    フロントエンドの VITE_TENANT_ID、バックエンドの TENANT_ID に設定します。
  EOT
  value       = local.tenant_id
}

output "auth_handler_url" {
  description = "Keycloak クライアントの Valid redirect URIs に登録する URL。"
  value       = local.auth_handler_url
}

output "auth_domain" {
  description = "Firebase Web SDK の authDomain。"
  value       = "${var.project_id}.firebaseapp.com"
}

output "backend_service_account_email" {
  description = "バックエンドに割り当てるサービスアカウント。"
  value       = google_service_account.backend.email
}

output "browser_api_key" {
  description = "フロントエンドの VITE_FIREBASE_API_KEY に設定する値。"
  value       = var.create_browser_api_key ? google_apikeys_key.browser[0].key_string : null
  sensitive   = true
}

output "frontend_env" {
  description = "frontend/.env にそのまま貼り付けられる内容 (terraform output -raw frontend_env)。"
  sensitive   = true
  value       = <<-EOT
    VITE_FIREBASE_API_KEY=${var.create_browser_api_key ? google_apikeys_key.browser[0].key_string : "<console から取得>"}
    VITE_FIREBASE_AUTH_DOMAIN=${var.project_id}.firebaseapp.com
    VITE_GCP_PROJECT_ID=${var.project_id}
    VITE_OIDC_PROVIDER_ID=${local.oidc_provider_id}
    VITE_TENANT_ID=${local.tenant_id == null ? "" : local.tenant_id}
    VITE_API_BASE_URL=http://localhost:8081
  EOT
}

# ---------------------------------------------------------------------------
# Cloud IAP (enable_iap = true のときのみ)
# ---------------------------------------------------------------------------
output "iap_audience" {
  description = <<-EOT
    バックエンドが検証する IAP JWT の aud。backend/.env の IAP_AUDIENCE に設定します。
    形式: /projects/<プロジェクト番号>/global/backendServices/<バックエンドサービス ID>
  EOT
  value       = local.iap_audience
}

output "iap_ip_address" {
  description = "ロードバランサのグローバル IP。iap_domain の A レコードをこの値に向けます。"
  value       = var.enable_iap ? google_compute_global_address.app[0].address : null
}

output "iap_app_url" {
  description = "IAP で保護されたアプリの URL。"
  value       = var.enable_iap ? "https://${var.iap_domain}" : null
}

output "iap_login_page_uri" {
  description = "IAP が未認証リクエストをリダイレクトするサインインページの URL。"
  value       = var.enable_iap ? local.iap_login_page_uri : null
}

output "iap_backend_service" {
  description = "IAP を有効にしたバックエンドサービス名。"
  value       = var.enable_iap ? google_compute_backend_service.app[0].name : null
}

output "iap_backend_env" {
  description = "IAP 配下で動かすバックエンドに設定する環境変数 (terraform output -raw iap_backend_env)。"
  value = var.enable_iap ? join("\n", [
    "GCP_PROJECT_ID=${var.project_id}",
    "AUTH_MODE=iap",
    "IAP_AUDIENCE=${local.iap_audience}",
    "TENANT_ID=${local.tenant_id == null ? "" : local.tenant_id}",
  ]) : null
}
