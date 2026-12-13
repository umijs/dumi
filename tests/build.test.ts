import fs from 'fs';
import path from 'path';
import { execa } from 'umi/plugin-utils';

test('build with Mako and React 18', () => {
  const bin = require.resolve('../bin/dumi');

  execa.execaSync('node', [bin, 'build'], {
    cwd: path.join(__dirname, '../examples/normal'),
  });
});

test('build with webpack and React 19', () => {
  const cwd = path.join(__dirname, '../examples/react-19');

  execa.execaSync('node', [require.resolve('../bin/dumi'), 'build'], { cwd });

  const html = fs.readFileSync(path.join(cwd, 'dist/index.html'), 'utf8');
  const expectedMarkup =
    process.platform === 'win32'
      ? /<div id="root">/
      : /<button[^>]*>React 19\.\d+\.\d+ counter: 0<\/button>/;
  expect(html).toMatch(expectedMarkup);
});
