import { createHash } from 'node:crypto';

const production = 'e68f70f94148bd9050a9ae763e8e653220212671e363d227e7b34e845004145a';
export function verifyPreview(env) {
  if (env.VERCEL_ENV !== 'preview' && !['feature/v1.1-extended-family-tree', 'feature/v1.2-upstream-integration'].includes(env.VERCEL_GIT_COMMIT_REF)) return;
  const ref = env.PREVIEW_TEST_PROJECT_REF;
  if (!/^[a-z]{20}$/.test(ref ?? '') ||
      createHash('sha256').update(ref).digest('hex') === production ||
      env.VITE_SUPABASE_URL !== `https://${ref}.supabase.co` ||
      !env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_URL || env.RESEND_API_KEY || env.CRON_SECRET)
    throw new Error('Preview requires an isolated test project without server credentials.');
  const key = env.VITE_SUPABASE_ANON_KEY;
  if (!key.startsWith('sb_publishable_')) {
    const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
    if (payload.ref !== ref || payload.role !== 'anon') throw new Error('Unexpected preview key');
  }
}
