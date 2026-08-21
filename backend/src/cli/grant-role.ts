/**
 * 最初の管理者を作るための CLI。
 *
 * ロール付与 API 自体が app-admin を要求するため、1 人目だけは
 * Admin SDK を直接使って割り当てる必要がある (bootstrap 問題)。
 *
 *   npm run grant-role -- --email alice@example.com --roles app-admin
 *   npm run grant-role -- --uid abc123 --groups platform-admins
 *   npm run grant-role -- --email bob@example.com --roles ""      # 全解除
 */
import { userAuth } from '../firebase.js';
import { APP_GROUPS, APP_ROLES } from '../roles.js';
import { assignRoles } from '../users.js';

function parseArgs(argv: string[]): Map<string, string> {
  const args = new Map<string, string>();

  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key?.startsWith('--')) continue;
    args.set(key.slice(2), argv[i + 1] ?? '');
    i += 1;
  }

  return args;
}

function parseList(value: string | undefined): string[] {
  if (value === undefined) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function usage(): never {
  console.error(
    [
      '使い方:',
      '  npm run grant-role -- (--email <email> | --uid <uid>) [--roles a,b] [--groups x,y]',
      '',
      `  利用可能なロール  : ${APP_ROLES.join(', ')}`,
      `  利用可能なグループ: ${Object.keys(APP_GROUPS).join(', ')}`,
      '',
      '  --roles / --groups は「置き換え」です。指定しない側は空になります。',
    ].join('\n'),
  );
  process.exit(1);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const email = args.get('email');
  const uid = args.get('uid');

  if (!email && !uid) usage();

  const record = uid ? await userAuth.getUser(uid) : await userAuth.getUserByEmail(email!);
  const updated = await assignRoles(record.uid, {
    roles: parseList(args.get('roles')),
    groups: parseList(args.get('groups')),
  });

  console.log('割り当てを更新しました:');
  console.log(JSON.stringify(updated, null, 2));
  console.log('\n対象ユーザーは次回のトークン更新まで変更が反映されません。');
  console.log('即時反映するにはクライアントで getIdToken(true) を呼ぶか、再サインインしてください。');
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`エラー: ${message}`);
  process.exit(1);
});
