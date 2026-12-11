import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const config = readFileSync('wrangler.dev.toml', 'utf8');
const expected = {
  name: ['almanac-dev'],
  database_name: ['almanac-preview-db', 'almanac-ai-budget'],
  database_id: ['f50b5543-5c47-4956-930c-ba9473650b6f', '70997c84-c927-4e7a-8f5c-7a79b38977f1'],
  bucket_name: ['almanac-vault-dev'],
  index_name: ['almanac-vault-dev'],
  queue: ['almanac-vault-dev', 'almanac-vault-dev']
};
for (const [key, values] of Object.entries(expected)) {
  const actual = [...config.matchAll(new RegExp('^\\s*'+key+'\\s*=\\s*"([^"]+)"\\s*$', 'gm'))].map(m=>m[1]).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...values].sort())) throw new Error('Unexpected development binding: '+key);
}
if (!/^VAULT_DEVELOPMENT\s*=\s*"true"\s*$/m.test(config)) throw new Error('Development access flag missing');
function check(dir) {
  for (const entry of readdirSync(dir,{withFileTypes:true})) {
    const path = join(dir,entry.name);
    if(entry.isDirectory()) check(path);
    else if(/\.(js|mjs|cjs)$/.test(path)) {
      const result = spawnSync(process.execPath,['--check',path],{stdio:'inherit'});
      if(result.status !== 0) throw new Error('Syntax check failed: '+path);
    }
  }
}
check('src');
for (const entry of readdirSync('public',{withFileTypes:true})) {
  if(entry.isFile() && /\.(js|mjs|cjs)$/.test(entry.name)) {
    const path=join('public',entry.name);
    if(spawnSync(process.execPath,['--check',path],{stdio:'inherit'}).status!==0) throw new Error('Frontend syntax check failed: '+path);
  }
}
console.log('Development binding, backend and frontend syntax checks passed.');
