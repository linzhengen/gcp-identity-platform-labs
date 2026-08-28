SHELL := /bin/bash

.PHONY: help keycloak-up keycloak-down tf-init tf-plan tf-apply backend frontend iap-signin iap-build install

help: ## 利用できるターゲット一覧
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

install: ## backend / frontend / iap-signin の依存関係をインストール
	cd backend && npm install
	cd frontend && npm install
	cd iap-signin && npm install

keycloak-up: ## ローカル Keycloak を起動 (http://localhost:8080, admin/admin)
	docker compose -f keycloak/docker-compose.yml up -d

keycloak-down: ## ローカル Keycloak を停止
	docker compose -f keycloak/docker-compose.yml down -v

tf-init: ## Terraform 初期化
	cd terraform && terraform init

tf-plan: ## Terraform plan
	cd terraform && terraform plan

tf-apply: ## Terraform apply
	cd terraform && terraform apply

backend: ## バックエンドを開発モードで起動 (http://localhost:8081)
	cd backend && npm run dev

frontend: ## フロントエンドを開発モードで起動 (http://localhost:5173)
	cd frontend && npm run dev

iap-signin: ## IAP (外部 ID) 用サインインページを開発モードで起動 (http://localhost:5174)
	cd iap-signin && npm run dev

iap-build: ## IAP 配下向けにフロントエンドをビルドし backend/public/ へ配置
	cd frontend && VITE_AUTH_MODE=iap VITE_API_BASE_URL= npm run build
	rm -rf backend/public/assets backend/public/index.html
	cp -r frontend/dist/. backend/public/

grant-admin: ## 最初の管理者を作る: make grant-admin EMAIL=alice@example.com
	cd backend && npm run grant-role -- --email $(EMAIL) --roles app-admin
