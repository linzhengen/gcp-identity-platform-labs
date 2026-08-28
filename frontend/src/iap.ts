/**
 * Cloud IAP 配下で動くときのセッション操作。
 *
 * IAP のセッションはアプリのオリジンにクエリパラメータを付けてアクセスすることで操作する
 * (https://cloud.google.com/iap/docs/query-parameters-and-headers-howto)。
 * サインイン画面やトークンの受け渡しはサインインページ側 (iap-signin/) の gcip-iap が担当する。
 */

/** IAP + 外部 ID のサインアウト。サインアウト後はサインインページに戻される。 */
export function signOutFromIap(): void {
  window.location.assign(`${window.location.origin}/?gcp-iap-mode=GCIP_SIGNOUT`);
}

/**
 * IAP セッションの更新。外部 ID の IAP セッションは 1 時間で切れるため、
 * API が 401 を返したらこれを開いてセッションを張り直す。
 */
export function refreshIapSession(): void {
  window.open(`${window.location.origin}/?gcp-iap-mode=DO_SESSION_REFRESH`, '_blank', 'noopener');
}
