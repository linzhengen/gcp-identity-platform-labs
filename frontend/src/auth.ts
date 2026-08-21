import { initializeApp } from 'firebase/app';
import {
  OAuthProvider,
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
  type UserCredential,
} from 'firebase/auth';

import { env } from './env';

// Identity Platform は Firebase Web SDK の Auth と同じエンドポイントを使う。
// Firebase プロジェクトでなくても apiKey / authDomain / projectId だけで動作する。
const app = initializeApp({
  apiKey: env.apiKey,
  authDomain: env.authDomain,
  projectId: env.projectId,
});

export const auth = getAuth(app);

// マルチテナントを使う場合は、サインイン前にテナントを指定する。
// 以降の signIn / currentUser はすべてこのテナントのユーザー空間で解決される。
// null (既定) のときはプロジェクト直下のユーザーになる。
auth.tenantId = env.tenantId ?? null;

void setPersistence(auth, browserLocalPersistence);

/** Terraform で作成した OIDC プロバイダ (例: oidc.keycloak) */
export function keycloakProvider(): OAuthProvider {
  const provider = new OAuthProvider(env.oidcProviderId);

  // 認証だけを Keycloak に任せる。ロール / グループは Identity Platform 側で管理するため、
  // Keycloak のロールクレームは要求しない。
  provider.addScope('openid');
  provider.addScope('profile');
  provider.addScope('email');

  return provider;
}

export async function signInWithKeycloakPopup(): Promise<UserCredential> {
  return signInWithPopup(auth, keycloakProvider());
}

/** ポップアップがブロックされる環境向けのフォールバック。 */
export async function signInWithKeycloakRedirect(): Promise<void> {
  await signInWithRedirect(auth, keycloakProvider());
}

export async function consumeRedirectResult(): Promise<UserCredential | null> {
  return getRedirectResult(auth);
}

export async function logout(): Promise<void> {
  await signOut(auth);
}

export function watchUser(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}
