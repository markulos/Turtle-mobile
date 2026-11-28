/**
 * Nothing in the app reads a name it never declared.
 *
 * ── Why this is a test ──────────────────────────────────────────────────────
 *
 * 2026-11-28: an update shipped in which ClaudeConsole called `useCallback`
 * and imported only `useRef, useEffect, useState`. The Claude tab answered
 * "Turtle couldn't load — Property 'useCallback' doesn't exist" on every
 * phone that took it. Nothing had objected on the way out:
 *
 *   Metro      bundles a file that reads an undeclared name without a word —
 *              in JavaScript that is a legal program that throws when the
 *              line runs.
 *   jest       only ran the pure helper the same commit added. The component
 *              was never rendered, so the line never ran.
 *
 * It is the second time (the first was a missing `Easing` after a file was
 * split), and both were found by a person tapping a tab. So the question is
 * asked of every source file, by the parser, on every run: is each name this
 * file READS either declared in it, imported into it, or a real global?
 *
 * Scope-aware (Babel's own binding analysis), so a parameter, a destructured
 * prop, a hoisted function and a catch binding all count as declared, and a
 * name that merely appears as an object key or a member is not a read.
 *
 * If this fails on a file you just edited: you used something you did not
 * import. If it fails on a name that really is provided by the runtime, add
 * it to GLOBALS with a word on where it comes from.
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const ROOT = path.resolve(__dirname, '..', '..');

/** Names the JavaScript runtime, React Native or Hermes puts in scope. */
const GLOBALS = new Set([
  // the language
  'undefined', 'NaN', 'Infinity', 'globalThis', 'arguments',
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Function', 'Math', 'JSON', 'Date', 'RegExp',
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'AggregateError',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Proxy', 'Reflect', 'Intl',
  'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array',
  'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'escape', 'unescape',
  // React Native's global scope
  'global', 'window', 'self', 'console', 'process', '__DEV__', 'navigator', 'performance', 'alert',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
  'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'queueMicrotask',
  'fetch', 'Headers', 'Request', 'Response', 'FormData', 'Blob', 'File', 'FileReader', 'URL', 'URLSearchParams',
  'XMLHttpRequest', 'WebSocket', 'AbortController', 'AbortSignal', 'TextEncoder', 'TextDecoder', 'atob', 'btoa',
  'crypto', 'structuredClone', 'ErrorUtils', 'HermesInternal', 'nativePerformanceNow',
  // Reanimated's worklet runtime
  '_WORKLET', '_log',
  // CommonJS, for the config files and the few modules that use it
  'require', 'module', 'exports', '__dirname', '__filename', 'Buffer',
  // web-only branches (Platform.OS === 'web') still have to parse as reads
  'document', 'location', 'localStorage', 'Image', 'Event', 'EventTarget',
]);

/** Folders that are not the app's own source. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.worktrees', '.expo', 'dist', 'ios', 'android', 'coverage', 'web-build', 'assets', 'docs',
  // Tests name jest's globals and its hoisted `mock…` variables; a typo there
  // fails the test that holds it, which is the alarm this file exists to be.
  '__tests__', '__mocks__',
]);

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.(js|jsx)$/.test(entry.name) && !/\.test\.(js|jsx)$/.test(entry.name) && !/^jest\./.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every name `source` reads without declaring, as "name (line N)". */
function undeclared(source) {
  const ast = parser.parse(source, { sourceType: 'unambiguous', plugins: ['jsx'] });
  const hits = [];
  traverse(ast, {
    Program(programPath) {
      for (const [name, node] of Object.entries(programPath.scope.globals)) {
        if (!GLOBALS.has(name)) hits.push(`${name} (line ${node.loc ? node.loc.start.line : '?'})`);
      }
      programPath.stop();
    },
  });
  return hits;
}

describe('undeclared identifiers', () => {
  test('the audit sees the bug it was written for', () => {
    // The shape of the 2026-11-28 crash: a hook used, never imported.
    const broken = [
      "import React, { useRef, useEffect, useState } from 'react';",
      'export default function Console() {',
      '  const [n, setN] = useState(0);',
      '  const more = useCallback(() => setN((v) => v + 1), []);',
      '  return more;',
      '}',
    ].join('\n');
    expect(undeclared(broken)).toEqual(['useCallback (line 4)']);
    expect(undeclared(broken.replace('useState }', 'useState, useCallback }'))).toEqual([]);
  });

  test('declared is declared, however it got there', () => {
    const fine = [
      "import { a } from './a';",
      'function hoisted() { return later; }',
      'const later = 1;',
      'export function f({ prop, ...rest }, [x] = []) {',
      '  try { return a + prop + x + rest.key + hoisted(); } catch (err) { return err.message; }',
      '}',
      'export const el = <View style={{ flex: 1 }} />;',
    ].join('\n');
    // `View` is read and never imported — a JSX tag is a read like any other.
    expect(undeclared(fine)).toEqual(['View (line 7)']);
  });

  test('no source file reads a name it never declared', () => {
    const files = sourceFiles(ROOT);
    // A scan that found nothing to scan would pass for the wrong reason.
    expect(files.length).toBeGreaterThan(200);
    const problems = [];
    for (const file of files) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/');
      let hits;
      try { hits = undeclared(fs.readFileSync(file, 'utf8')); } catch (e) { hits = [`does not parse: ${e.message}`]; }
      if (hits.length) problems.push(`${rel}: ${hits.join(', ')}`);
    }
    expect(problems).toEqual([]);
  }, 180000);
});
