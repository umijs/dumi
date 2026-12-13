import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

test('production worker processes share one atomically published transform', async () => {
  const cwd = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dumi-production-workers-')),
  );
  const helperPath = path.join(__dirname, 'shareProductionTransform.ts');
  const esbuildPath = require.resolve('@umijs/bundler-utils/compiled/esbuild');
  const cachePath = require.resolve('file-system-cache');
  const code = `
    const fs = require('fs');
    const path = require('path');
    const Module = require('module');
    const delay = require('util').promisify(setTimeout);
    const { transformSync } = require(${JSON.stringify(esbuildPath)});
    const helper = new Module(${JSON.stringify(helperPath)});
    helper._compile(transformSync(
      fs.readFileSync(helper.filename = ${JSON.stringify(helperPath)}, 'utf8'),
      { loader: 'ts', format: 'cjs' },
    ).code, helper.filename);
    const { shareProductionTransform, publishProductionEntry } = helper.exports;
    const cache = require(${JSON.stringify(
      cachePath,
    )}).default({ basePath: path.join(process.cwd(), 'cache') });
    const key = 'transform';
    fs.writeFileSync(process.argv[1] + '.ready', '');
    (async () => {
      while (!fs.existsSync('first.ready') || !fs.existsSync('second.ready')) await delay(5);
      const result = await shareProductionTransform(
        path.join(process.cwd(), 'pending'),
        () => cache.getSync(key),
        async () => {
          fs.appendFileSync('transforms', process.argv[1] + '\\n');
          await delay(100);
          const result = { content: 'shared production output' };
          publishProductionEntry(cache, key, result);
          return result;
        },
      );
      console.log(JSON.stringify(result));
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;

  try {
    const results = await Promise.all(
      ['first', 'second'].map((id) =>
        execFileAsync(process.execPath, ['--eval', code, id], {
          cwd,
          timeout: 10000,
        }),
      ),
    );

    expect(results.map(({ stdout }) => JSON.parse(stdout))).toEqual([
      { content: 'shared production output' },
      { content: 'shared production output' },
    ]);
    expect(
      fs.readFileSync(path.join(cwd, 'transforms'), 'utf8').trim().split('\n'),
    ).toHaveLength(1);
    expect(fs.existsSync(path.join(cwd, 'pending'))).toBe(false);
    expect(fs.readdirSync(path.join(cwd, 'cache'))).toHaveLength(1);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test('cold Markdown workers keep the TS context hook without loading server utilities', async () => {
  const cwd = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'dumi-md-worker-')),
  );
  const customStackPath = path.join(cwd, 'custom-stack.ts');
  const contextPath = path.join(cwd, 'loader-context.cjs');
  const utilsPath = require.resolve('@umijs/utils');
  const esbuildPath = require.resolve('@umijs/bundler-utils/compiled/esbuild');

  try {
    fs.writeFileSync(
      customStackPath,
      `export default class CustomStack {
        name: string = 'cold-worker';
        isSupported() { return false; }
        transformCode(code: string) { return code; }
      }`,
    );
    fs.writeFileSync(
      contextPath,
      `require(${JSON.stringify(
        utilsPath,
      )}).register.register({ implementor: require(${JSON.stringify(
        esbuildPath,
      )}) });
      exports.techStacks = [new (require(${JSON.stringify(
        customStackPath,
      )}).default)()];`,
    );
    const code = `
      const fs = require('fs');
      const path = require('path');
      const Module = require('module');
      const esbuild = require(${JSON.stringify(esbuildPath)});
      const resolveFilename = Module._resolveFilename;
      Module._resolveFilename = function(request, ...args) {
        if (request.startsWith('@/')) {
          request = path.join(${JSON.stringify(
            path.join(__dirname, '../..'),
          )}, request.slice(2));
        }
        return resolveFilename.call(this, request, ...args);
      };
      Module._extensions['.ts'] = (mod, filename) => {
        const { code } = esbuild.transformSync(fs.readFileSync(filename, 'utf8'), {
          loader: 'ts', format: 'cjs', target: 'node18',
        });
        mod._compile(code, filename);
      };
      const load = Module._load;
      const serverUtilities = [];
      Module._load = function(request, ...args) {
        // The shared loader also runs without Utoopack on Node 14.
        if (request === 'timers/promises' || request === 'node:timers/promises') {
          throw new Error('timers/promises is unavailable on Node 14');
        }
        if (request === 'umi/plugin-utils' || request === '@umijs/server' ||
            request === '@umijs/bundler-utils/compiled/express') {
          serverUtilities.push(request);
        }
        return load.call(this, request, ...args);
      };
      process.env.DUMI_CACHE = 'none';
      process.env.NODE_ENV = 'production';
      const { default: loader } = require(${JSON.stringify(
        path.join(__dirname, 'index.ts'),
      )});
      const ctx = require(${JSON.stringify(contextPath)});
      const { register, winPath } = require(${JSON.stringify(utilsPath)});
      const hookCompiledCustomStack = register.getFiles().includes(${JSON.stringify(
        customStackPath,
      )});
      register.restore();
      setImmediate(() => console.log(JSON.stringify({
        serverUtilities,
        loaderType: typeof loader,
        customStack: ctx.techStacks[0].name,
        hookCompiledCustomStack,
        normalizedPath: winPath('docs' + String.fromCharCode(92) + 'index.md'),
      })));
    `;
    const { stdout } = await execFileAsync(process.execPath, ['--eval', code], {
      cwd,
      timeout: 10000,
    });

    expect(JSON.parse(stdout)).toEqual({
      serverUtilities: [],
      loaderType: 'function',
      customStack: 'cold-worker',
      hookCompiledCustomStack: true,
      normalizedPath: 'docs/index.md',
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
