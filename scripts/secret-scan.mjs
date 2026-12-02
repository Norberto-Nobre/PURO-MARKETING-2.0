// Scanner simples de segredos nos ficheiros versionados (complementa gitleaks no CI).
import { execSync } from 'child_process';
import { readFileSync } from 'fs';
const files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean);
const patterns = [
  ['AWS key', /AKIA[0-9A-Z]{16}/],
  ['Chave privada', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Token Meta', /\bEAA[A-Za-z0-9]{40,}/],
  ['Token GitHub', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['Slack', /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ['URL com password', /mysql:\/\/[^:\s'"]+:(?!pm2_local_dev@|PASSWORD@|<|\$\{)[^@\s'"]{6,}@/],
  ['Ficheiro .env', null],
];
let hits = 0;
for (const f of files) {
  if (/(^|\/)\.env($|\.(?!example$))/.test(f)) {
    console.error(`✗ ${f}: ficheiro .env versionado`);
    hits++;
    continue;
  }
  if (/\.(png|jpg|ico|woff2?)$/.test(f)) continue;
  let t;
  try {
    t = readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  for (const [name, re] of patterns)
    if (re && re.test(t)) {
      console.error(`✗ ${f}: possível ${name}`);
      hits++;
    }
}
if (hits) process.exit(1);
console.log(`Sem segredos detectados em ${files.length} ficheiros versionados.`);
