import fs from 'fs';
import path from 'path';
import { execa } from 'umi/plugin-utils';

function expectBackdropFilters(cwd: string) {
  const dist = path.join(cwd, 'dist');
  const css = fs
    .readdirSync(dist)
    .filter((file) => file.endsWith('.css'))
    .map((file) => fs.readFileSync(path.join(dist, file), 'utf8'))
    .join('\n');

  const filters = (prefix: string) =>
    Array.from(
      css.matchAll(
        new RegExp(`[;{]\\s*${prefix}backdrop-filter:\\s*([^;}]+)`, 'g'),
      ),
      (match) => match[1].trim(),
    ).sort();

  // The mobile menu must also turn off the sticky header's blur.
  const standard = filters('');
  expect(standard).toContain('none');
  expect(standard).toContainEqual(expect.stringMatching(/^blur\(/));
  expect(filters('-webkit-')).toEqual(standard);
}

test('build with Mako and React 18', () => {
  const cwd = path.join(__dirname, '../examples/normal');

  execa.execaSync('node', [require.resolve('../bin/dumi'), 'build'], { cwd });
  expectBackdropFilters(cwd);
});

test('preserves Safari backdrop filters with utoopack', () => {
  const cwd = path.join(__dirname, '../examples/normal-utoopack');

  execa.execaSync('node', [require.resolve('../bin/dumi'), 'build'], { cwd });
  expectBackdropFilters(cwd);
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
  expectBackdropFilters(cwd);
});
