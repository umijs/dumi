import dracula from 'prism-react-renderer/themes/dracula';
import github from 'prism-react-renderer/themes/github';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import SourceCode from '.';

const mocks = vi.hoisted(() => ({
  useSiteData: vi.fn(),
  usePrefersColor: vi.fn(),
}));

vi.mock('dumi', () => mocks);
vi.mock('@ant-design/icons-svg/inline-svg/outlined/check.svg', () => ({
  ReactComponent: () => null,
}));
vi.mock('@ant-design/icons-svg/inline-svg/outlined/copy.svg', () => ({
  ReactComponent: () => null,
}));

function renderCode(
  codeHighlight?: { light?: string; dark?: string },
  color?: 'light' | 'dark',
) {
  mocks.useSiteData.mockReturnValue({
    themeConfig: { codeHighlight, prefersColor: { default: 'dark' } },
  });
  mocks.usePrefersColor.mockReturnValue([color]);
  return renderToStaticMarkup(
    <SourceCode lang="jsx" highlightLines={[1]}>
      {'const field = <input id="example" />;'}
    </SourceCode>,
  );
}

describe('SourceCode highlight theme', () => {
  const themes = { light: 'github', dark: 'dracula' };

  test('uses the configured default until the active color is known', () => {
    const html = renderCode(themes);
    expect(html).toContain('data-highlight-theme="dracula"');
    expect(html).toContain(dracula.plain.backgroundColor);
    expect(renderCode(themes, 'dark')).toBe(html);
  });

  test('uses the active color instead of the configured default', () => {
    const html = renderCode(themes, 'light');
    expect(html).toContain('data-highlight-theme="github"');
    expect(html).toContain(github.plain.backgroundColor);
  });

  test('keeps the default CSS when the active mode has no theme', () => {
    const html = renderCode();
    expect(html).not.toContain('data-highlight-theme');
    expect(html).not.toContain('background-color');
    expect(renderCode({ light: 'github' }, 'dark')).toBe(html);
  });

  test('applies the synthwave84 gradient once behind highlighted lines', () => {
    const html = renderCode({ dark: 'synthwave84' });
    expect(html.match(/background-image:linear-gradient/g)).toHaveLength(1);
    expect(html).toContain('color:#ffffffee');
  });

  test('renders the okaidia attribute color as a valid inline style', () => {
    const html = renderCode({ dark: 'okaidia' });
    expect(html).toContain('color:#a6e22e');
    expect(html).not.toContain('!important');
  });

  test.each(['missing', 'constructor', '__proto__'])(
    'falls back to the default CSS for %s',
    (dark) => {
      expect(renderCode({ dark })).toBe(renderCode());
    },
  );
});
