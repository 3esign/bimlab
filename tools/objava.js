// node tools/objava.js [--provera]
// Gradi javnu granu `javno` iz trenutnog HEAD-a (obrazac iz cad-lab/tools/objava.js): samo javni deo
// (v2 Studio, jezgro, testovi), bez internih dnevnika i bez referenca-v1, sa sopstvenom cistom istorijom
// (jedan komit po objavi). Radno stablo i razvojne grane se ne diraju: stablo se sastavlja u privremenom indeksu.
// Slanje je poseban korak:  git push github javno:main  (github = https://github.com/3esign/bimlab, Pages iz main /)
// --provera: samo sastavi stablo i proveri zabranjene niske, bez komita.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const koren = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GRANA = 'javno';
/** Autor javnih komitova: GitHub noreply adresa naloga 3esign, da licni mejl ne ide javno. */
const AUTOR = { GIT_AUTHOR_NAME: 'Semir Poturak', GIT_AUTHOR_EMAIL: '119817398+3esign@users.noreply.github.com', GIT_COMMITTER_NAME: 'Semir Poturak', GIT_COMMITTER_EMAIL: '119817398+3esign@users.noreply.github.com' };
/** Interni dnevnici, Svemir ulazi i stara referenca: ostaju u razvojnom repou, ne idu u javni. */
const IZOSTAVLJENO = ['AGENTS.md', 'CLAUDE.md', 'SVEMIR.md', 'LOG.md', 'KNOWLEDGE.md', 'STANJE.md', 'UPUTSTVO.md', 'RECNIK.jsonl', 'svemir_kit.json', 'referenca-v1'];
/** Niske koje ne smeju u javno stablo (prosireni regex, bez obzira na velicinu slova). Prvi uzorak je sastavljen iz dva dela da alat ne uhvati sam sebe. */
const ZABRANJENO = ['tre' + 'ed([^e]|$)', '[a-z0-9._-]+@gmail\\.com', 'BEGIN [A-Z ]*PRIVATE KEY', 'data/secrets\\.json', 'Paz' + 'arac'];

const indeks = path.join(koren, '.git', 'objava.index');
const env = { ...process.env, GIT_INDEX_FILE: indeks };
const git = (args, opts = {}) => execFileSync('git', args, { cwd: koren, encoding: 'utf8', env, ...opts }).trim();
const gitTiho = (args) => { try { return git(args, { stdio: ['pipe', 'pipe', 'ignore'] }); } catch { return null; } };
const samoProvera = process.argv.includes('--provera');

try {
  const prljavo = execFileSync('git', ['status', '--porcelain'], { cwd: koren, encoding: 'utf8' }).trim();
  if (prljavo && !samoProvera) { console.error('objava: radno stablo nije cisto; prvo komituj izmene.\n' + prljavo); process.exit(1); }
  const izvor = git(['rev-parse', '--short', 'HEAD']);
  git(['read-tree', 'HEAD']);
  git(['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...IZOSTAVLJENO]);
  // .nojekyll: Pages servira fajlove kakvi jesu
  const prazno = git(['hash-object', '-w', '--stdin'], { input: '' });
  git(['update-index', '--add', '--cacheinfo', `100644,${prazno},.nojekyll`]);

  const nalazi = [];
  for (const uzorak of ZABRANJENO) {
    const r = gitTiho(['grep', '--cached', '-a', '-l', '-i', '-E', uzorak]);
    if (r) for (const f of r.split('\n')) nalazi.push(`${f}  <-  ${uzorak}`);
  }
  const fajlovi = new Set(git(['ls-files']).split('\n'));
  for (const f of ['index.html', 'README.md', '.nojekyll', 'studio/index.html', 'studio/app.js', 'src/model.js', 'studio/vendor/three/three.module.js', 'studio/vendor/three/LICENSE'])
    if (!fajlovi.has(f)) nalazi.push(`${f}  <-  nedostaje u javnom stablu`);
  for (const f of fajlovi) if (IZOSTAVLJENO.some((x) => f === x || f.startsWith(x + '/'))) nalazi.push(`${f}  <-  interni fajl je ostao u javnom stablu`);
  if (nalazi.length) { console.error('objava: ZAUSTAVLJENO, javno stablo nije cisto:\n  ' + nalazi.join('\n  ')); process.exit(1); }

  const stablo = git(['write-tree']);
  const prethodni = gitTiho(['rev-parse', '--verify', '--quiet', 'refs/heads/' + GRANA]);
  console.log(`objava: izvor ${izvor}, ${fajlovi.size} fajlova, stablo ${stablo.slice(0, 10)}, provera niski cista`);
  if (samoProvera) { console.log('objava: --provera, bez komita'); process.exit(0); }
  if (prethodni && git(['rev-parse', prethodni + '^{tree}']) === stablo) { console.log(`objava: grana ${GRANA} je vec na ovom sadrzaju (${prethodni.slice(0, 7)})`); process.exit(0); }
  const d = new Date(), dan = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const poruka = prethodni ? `bimlab: objava ${dan} (izvor ${izvor})` : `bimlab: prva javna objava ${dan} (izvor ${izvor})`;
  const komit = git(['commit-tree', stablo, ...(prethodni ? ['-p', prethodni] : []), '-m', poruka], { env: { ...env, ...AUTOR } });
  git(['update-ref', 'refs/heads/' + GRANA, komit]);
  console.log(`objava: ${GRANA} -> ${komit.slice(0, 7)} (${poruka})`);
  console.log(`sledece: git push github ${GRANA}:main`);
} finally {
  fs.rmSync(indeks, { force: true });
}
