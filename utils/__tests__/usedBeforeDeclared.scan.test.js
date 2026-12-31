/**
 * A NAME USED WHILE THE PAGE IS BEING DRAWN MUST ALREADY EXIST.
 *
 * On 2026-12-31 a `useMemo` near the top of MediaGallery called `getFullUrl`,
 * a const declared 480 lines further down. The release build turns `const` into
 * `var`, so the call read `undefined` and the whole Library page was replaced by
 * "undefined is not a function". Nothing caught it: no test mounts that page,
 * the bundler does not look, and the name is not undefined, only not yet.
 *
 * Inside an effect or a press handler the same code is fine, because it runs
 * after everything is declared. So this looks only at what runs at once: the
 * component's own body and the callbacks of useMemo, useState and the array
 * methods. A name standing alone in a dependency list is let be; it reads
 * `undefined` there and breaks nothing.
 */
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const ROOT = path.resolve(__dirname, '../..');
const RUNS_NOW = new Set(['useMemo', 'useState', 'map', 'filter', 'forEach', 'reduce', 'some', 'every', 'find', 'findIndex', 'sort', 'flatMap']);

function files(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== '__tests__') files(rel, out); } else if (/\.jsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** Does the function this path is in run at once, all the way up to `scope`? */
function runsAtOnce(p, scope) {
  let fn = p.getFunctionParent();
  while (fn && fn.scope !== scope && fn.scope.block !== scope.block) {
    const call = fn.parentPath;
    if (!call || !call.isCallExpression()) return false;
    const { callee } = call.node;
    const name = callee.name || (callee.property && callee.property.name);
    if (callee !== fn.node && !RUNS_NOW.has(name)) return false;
    fn = call.getFunctionParent();
  }
  return !!fn;
}

export function usedTooSoon(src) {
  const found = [];
  traverse(parse(src, { sourceType: 'module', plugins: ['jsx'] }), {
    Identifier(p) {
      if (!p.isReferencedIdentifier()) return;
      const binding = p.scope.getBinding(p.node.name);
      if (!binding || !['const', 'let'].includes(binding.kind)) return;
      if (!binding.scope.getFunctionParent() || binding.path.node.start <= p.node.start) return;
      if (p.parentPath.isArrayExpression()) return;
      if (runsAtOnce(p, binding.scope.getFunctionParent())) found.push(`${p.node.loc.start.line} ${p.node.name}`);
    },
  });
  return found;
}

test('the scan sees it', () => {
  const page = (body) => `function Page() { ${body} const later = () => 1; return null; }`;
  expect(usedTooSoon(page('const a = useMemo(() => list.map((x) => later(x)), []);'))).toHaveLength(1);
  expect(usedTooSoon(page('const a = later();'))).toHaveLength(1);
  expect(usedTooSoon(page('useEffect(() => { later(); }, [later]);'))).toHaveLength(0);
  expect(usedTooSoon(page('const press = () => later();'))).toHaveLength(0);
});

test('no page uses a name before it exists', () => {
  const bad = ['screens', 'components', 'context', 'utils', 'services', 'hooks']
    .filter((d) => fs.existsSync(path.join(ROOT, d)))
    .flatMap((d) => files(d))
    .flatMap((f) => usedTooSoon(fs.readFileSync(path.join(ROOT, f), 'utf8')).map((x) => `${f}:${x}`));
  expect(bad).toEqual([]);
});
