# ---------------------------------------------------------------------------
# Cloud IAP × 外部 ID (Identity Platform)
#
# IAP を「外部 ID」で構成すると、Google アカウントではなく Identity Platform の
# ユーザーで IAP 配下のリソースにアクセスできるようになります。
#
#   [ブラウザ] --未認証--> [IAP] --リダイレクト--> [サインインページ (自前でホスト)]
#                                                        |
#                                        Identity Platform (→ Keycloak) で認証
#                                                        v
#   [ブラウザ] --IAP セッション--> [IAP] --x-goog-iap-jwt-assertion--> [バックエンド]
#
# 重要: 外部 ID を使う場合、IAP は IAM (roles/iap.httpsResourceAccessor) による
# 認可を行いません。認証できた人は全員リソースに到達します。
# 「誰が何をできるか」は IAP JWT の gcip クレーム (= Identity Platform のカスタムクレーム)
# を見てアプリ側で判定します (backend/src/middleware/auth.ts)。
# そのため IAM バインディングはここでは作成しません。
# ---------------------------------------------------------------------------

data "google_project" "current" {
  count = var.enable_iap ? 1 : 0

  project_id = var.project_id
}

locals {
  project_number = var.enable_iap ? data.google_project.current[0].number : null

  # IAP に紐付ける Identity Platform の対象。
  # - テナント利用時 : テナント ID を列挙する (tenant flow / 複数指定可)
  # - テナント未使用 : "_<プロジェクト番号>" でプロジェクト直下を指す (agent flow / 1 個のみ)
  iap_tenant_ids = var.use_tenant ? [google_identity_platform_tenant.default[0].name] : ["_${local.project_number}"]

  # 未認証リクエストのリダイレクト先。IAP 配下に置いてはいけません
  # (IAP がサインインページ自体を保護してしまい無限ループになります)。
  iap_login_page_uri = (
    var.iap_login_page_uri != ""
    ? var.iap_login_page_uri
    : "https://${var.project_id}.firebaseapp.com/index.html"
  )

  # バックエンドが検証する IAP JWT の aud。バックエンドサービスの「数値 ID」を使う点に注意
  # (名前ではありません)。
  iap_audience = (
    var.enable_iap
    ? "/projects/${local.project_number}/global/backendServices/${google_compute_backend_service.app[0].generated_id}"
    : null
  )
}

resource "google_project_service" "iap" {
  count = var.enable_iap ? 1 : 0

  project            = var.project_id
  service            = "iap.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "compute" {
  count = var.enable_iap ? 1 : 0

  project            = var.project_id
  service            = "compute.googleapis.com"
  disable_on_destroy = false
}

# ---------------------------------------------------------------------------
# Cloud Run (アプリ) を外部 HTTPS ロードバランサの背後に置く
#
# Cloud Run サービス自体は Terraform 管理外です (イメージのビルドと初回デプロイが
# 先に必要なため)。docs/iap.md の手順で gcloud run deploy してから apply してください。
# ---------------------------------------------------------------------------
resource "google_compute_region_network_endpoint_group" "app" {
  count = var.enable_iap ? 1 : 0

  project               = var.project_id
  name                  = "${var.iap_resource_prefix}-neg"
  region                = var.region
  network_endpoint_type = "SERVERLESS"

  cloud_run {
    service = var.iap_cloud_run_service
  }

  depends_on = [google_project_service.compute]
}

resource "google_compute_backend_service" "app" {
  count = var.enable_iap ? 1 : 0

  project               = var.project_id
  name                  = "${var.iap_resource_prefix}-backend"
  load_balancing_scheme = "EXTERNAL_MANAGED"

  backend {
    group = google_compute_region_network_endpoint_group.app[0].id
  }

  # ここを有効にすると、このバックエンドサービスへのリクエストは
  # すべて IAP を通るようになる。外部 ID を使う場合 OAuth クライアントは不要
  # (Google アカウントでのログインを使わないため)。
  iap {
    enabled = true
  }

  depends_on = [google_project_service.iap]
}

# Cloud Run 側を --no-allow-unauthenticated でデプロイし、
# IAP のサービスエージェントにだけ呼び出しを許可する。
# これで LB (= IAP) を経由しないリクエストは Cloud Run に到達できない。
#
# サービスエージェントが未作成だと apply が失敗するため、事前に一度だけ実行する:
#   gcloud beta services identity create --service=iap.googleapis.com --project=<PROJECT_ID>
resource "google_cloud_run_v2_service_iam_member" "iap_invoker" {
  count = var.enable_iap ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = var.iap_cloud_run_service
  role     = "roles/run.invoker"
  member   = "serviceAccount:service-${local.project_number}@gcp-sa-iap.iam.gserviceaccount.com"

  depends_on = [google_project_service.iap]
}

# ---------------------------------------------------------------------------
# 外部 HTTPS ロードバランサ
# ---------------------------------------------------------------------------
resource "google_compute_url_map" "app" {
  count = var.enable_iap ? 1 : 0

  project         = var.project_id
  name            = "${var.iap_resource_prefix}-urlmap"
  default_service = google_compute_backend_service.app[0].id
}

# Google マネージド証明書。プロビジョニングには iap_domain の A レコードが
# 下の global address を指している必要があります (最大 1 時間程度かかります)。
resource "google_compute_managed_ssl_certificate" "app" {
  count = var.enable_iap ? 1 : 0

  project = var.project_id
  name    = "${var.iap_resource_prefix}-cert"

  managed {
    domains = [var.iap_domain]
  }
}

resource "google_compute_target_https_proxy" "app" {
  count = var.enable_iap ? 1 : 0

  project          = var.project_id
  name             = "${var.iap_resource_prefix}-https-proxy"
  url_map          = google_compute_url_map.app[0].id
  ssl_certificates = [google_compute_managed_ssl_certificate.app[0].id]
}

resource "google_compute_global_address" "app" {
  count = var.enable_iap ? 1 : 0

  project = var.project_id
  name    = "${var.iap_resource_prefix}-ip"

  depends_on = [google_project_service.compute]
}

resource "google_compute_global_forwarding_rule" "app" {
  count = var.enable_iap ? 1 : 0

  project               = var.project_id
  name                  = "${var.iap_resource_prefix}-https"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  port_range            = "443"
  target                = google_compute_target_https_proxy.app[0].id
  ip_address            = google_compute_global_address.app[0].id
}

# ---------------------------------------------------------------------------
# IAP に「外部 ID を使う」ことを教える設定
#
# gcip_settings を入れると IAP は Google アカウントのログイン画面ではなく
# login_page_uri へリダイレクトし、認証結果として Identity Platform の
# ID トークンのペイロードを gcip クレームに載せた JWT を発行するようになります。
# ---------------------------------------------------------------------------
resource "google_iap_settings" "app" {
  count = var.enable_iap ? 1 : 0

  name = "projects/${local.project_number}/iap_web/compute/services/${google_compute_backend_service.app[0].name}"

  access_settings {
    gcip_settings {
      tenant_ids     = local.iap_tenant_ids
      login_page_uri = local.iap_login_page_uri
    }
  }

  depends_on = [google_identity_platform_config.default]
}
