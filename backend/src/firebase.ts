import { cert, getApps, initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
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

export const auth = getAuth(app);
