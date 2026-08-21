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

void setPersistence(auth, browserLocalPersistence);

/** Terraform で作成した OIDC プロバイダ (例: oidc.keycloak) */
export function keycloakProvider(): OAuthProvider {
  const provider = new OAuthProvider(env.oidcProviderId);

  // Keycloak の既定スコープ。roles クレームは realm のマッパーで id_token に載せている。
  provider.addScope('openid');
  provider.addScope('profile');
  provider.addScope('email');

  return provider;
}

/**
 * サインイン結果から Keycloak が発行した生の ID トークンを取り出す。
 * バックエンドはこのトークンを Keycloak の JWKS で検証してロールを読み取る。
 */
export function keycloakIdTokenFrom(result: UserCredential): string | undefined {
  return OAuthProvider.credentialFromResult(result)?.idToken ?? undefined;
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
