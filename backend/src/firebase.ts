import { cert, getApps, initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth, type BaseAuth } from 'firebase-admin/auth';
import { readFileSync } from 'node:fs';

import { config } from './config.js';

/**
 * Admin SDK の初期化。
 *
 * - GOOGLE_APPLICATION_CREDENTIALS が指す鍵ファイルがあればそれを使う
 * - なければ ADC (gcloud auth application-default login / メタデータサーバー) を使う
 *
 * ID トークンの「検証」自体は公開鍵の取得のみで完結するため IAM 権限は不要ですが、
 * setCustomUserClaims などの管理操作には roles/firebaseauth.admin が必要です。
 */
function createApp() {
  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;

  return initializeApp({
    projectId: config.projectId,
    credential: keyFile
      ? cert(JSON.parse(readFileSync(keyFile, 'utf8')))
      : applicationDefault(),
  });
}

const app = getApps()[0] ?? createApp();

/** プロジェクトレベルの Auth。テナントの一覧取得や作成に使う。 */
export const auth = getAuth(app);

/**
 * ユーザー操作 (検証 / 一覧 / クレーム書き込み) に使う Auth。
 *
 * TENANT_ID が設定されている場合はテナント対応の Auth を返す。
 *
 * これは重要なセキュリティ上の分岐で、プロジェクトレベルの verifyIdToken() は
 * 同じプロジェクト内の「どのテナントで発行されたトークンでも」通してしまう。
 * authForTenant() 経由なら、トークンの firebase.tenant が一致しない場合に
 * auth/mismatching-tenant-id で失敗する。
 */
export const userAuth: BaseAuth = config.tenantId
  ? auth.tenantManager().authForTenant(config.tenantId)
  : auth;
