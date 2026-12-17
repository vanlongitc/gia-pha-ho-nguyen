import assert from 'node:assert/strict';
import { verifyPreview } from './preview-safety.mjs';
const ref='a'.repeat(20);
const preview={VERCEL_ENV:'preview', VITE_SUPABASE_ANON_KEY:'sb_publishable_dummy',PREVIEW_TEST_PROJECT_REF:ref,VITE_SUPABASE_URL:'https://'+ref+'.supabase.co'};
verifyPreview(preview);
for (const url of ['https://other.supabase.co', preview.VITE_SUPABASE_URL+'.invalid', 'http://'+ref+'.supabase.co']) {
  assert.throws(()=>verifyPreview({...preview,VITE_SUPABASE_URL:url}));
}
assert.throws(()=>verifyPreview({...preview,CRON_SECRET:'dummy'}));
assert.throws(()=>verifyPreview({...preview,VITE_SUPABASE_ANON_KEY:'invalid'}));
console.log('Preview isolation OK');
