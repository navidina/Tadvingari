/*
 * Licence-file checks: third_party/hyperframes/LICENSE must equal the LICENSE shipped by the installed
 * @hyperframes/* packages, versions named in NOTICE must match what is installed, the fonts we embed
 * must be OFL, and no non-redistributable font (IRANYekanX) may be bundled.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './deploy-check';

/** Font packages embedded in the web app and render projects (packages/composer dependencies). */
export const OFL_FONT_PACKAGES = ['vazirmatn', 'sahel-font', 'samim-font', 'shabnam-font'] as const;

/** Directory of an installed package inside the pnpm virtual store (first match), or null. */
export function findInstalledPackage(name: string, root = REPO_ROOT): string | null {
  const store = path.join(root, 'node_modules', '.pnpm');
  if (!existsSync(store)) return null;
  const prefix = `${name.replace('/', '+')}@`;
  for (const entry of readdirSync(store).filter((e) => e.startsWith(prefix)).sort()) {
    const dir = path.join(store, entry, 'node_modules', name);
    if (existsSync(path.join(dir, 'package.json'))) return dir;
  }
  return null;
}

export function installedVersion(name: string, root = REPO_ROOT): string | null {
  const dir = findInstalledPackage(name, root);
  if (!dir) return null;
  return (JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string }).version;
}

function licenseText(dir: string): string | null {
  for (const f of ['OFL.txt', 'LICENSE', 'LICENSE.txt', 'LICENSE.md', 'OFL']) {
    const p = path.join(dir, f);
    if (existsSync(p)) return readFileSync(p, 'utf8');
  }
  return null;
}

const normalize = (s: string) => s.replace(/\r\n/g, '\n').trimEnd();

export function checkLicenses(root = REPO_ROOT): string[] {
  const problems: string[] = [];
  const ours = path.join(root, 'third_party', 'hyperframes', 'LICENSE');
  if (!existsSync(ours)) problems.push('third_party/hyperframes/LICENSE is missing');
  for (const f of ['NOTICE', 'MODIFICATIONS.md']) {
    if (!existsSync(path.join(root, 'third_party', 'hyperframes', f))) problems.push(`third_party/hyperframes/${f} is missing`);
  }
  const rootNotice = path.join(root, 'NOTICE');
  if (!existsSync(rootNotice)) problems.push('root NOTICE is missing');
  const notice = existsSync(rootNotice) ? readFileSync(rootNotice, 'utf8') : '';

  const core = findInstalledPackage('@hyperframes/core', root);
  if (!core) problems.push('@hyperframes/core is not installed');
  else if (existsSync(ours)) {
    const upstream = licenseText(core);
    if (!upstream || normalize(upstream) !== normalize(readFileSync(ours, 'utf8'))) {
      problems.push('third_party/hyperframes/LICENSE differs from the installed @hyperframes/core LICENSE');
    }
  }
  const hfVersion = installedVersion('hyperframes', root);
  if (hfVersion && !notice.includes(`HyperFrames ${hfVersion}`)) problems.push(`root NOTICE does not name the installed HyperFrames version ${hfVersion}`);

  for (const pkg of OFL_FONT_PACKAGES) {
    const dir = findInstalledPackage(pkg, root);
    if (!dir) {
      problems.push(`font package ${pkg} is not installed`);
      continue;
    }
    const text = licenseText(dir);
    if (!text || !/SIL Open Font License/i.test(text)) problems.push(`${pkg}: licence is not SIL OFL`);
    const version = installedVersion(pkg, root);
    if (version && !notice.includes(version)) problems.push(`root NOTICE does not name ${pkg} ${version}`);
  }
  const gsap = installedVersion('gsap', root);
  if (gsap && !notice.includes(`GSAP ${gsap}`)) problems.push(`root NOTICE does not name the installed GSAP version ${gsap}`);

  // IRANYekanX needs a commercial licence: it must never be committed or bundled.
  const offenders: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === '.next' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/iran\s*yekan/i.test(e.name) && /\.(ttf|otf|woff2?|eot)$/i.test(e.name)) offenders.push(path.relative(root, p));
    }
  };
  for (const d of ['apps', 'packages', 'deploy', 'third_party']) if (existsSync(path.join(root, d))) walk(path.join(root, d), 0);
  for (const o of offenders) problems.push(`commercial font file must not be bundled: ${o}`);
  return problems;
}
