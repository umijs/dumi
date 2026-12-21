import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { DumiDemo } from '.';

const context = vi.hoisted(() => ({
  locale: 'en-US',
  historyType: 'browser',
  routeId: 'components/button & sample',
}));

vi.mock('dumi', () => ({
  useAppData: () => ({ basename: '/docs/' }),
  useDemo: () => ({
    asset: { id: 'sample' },
    component: () => <span>{context.locale}</span>,
    routeId: context.routeId,
  }),
  useLocale: () => ({ id: context.locale }),
  useSiteData: () => ({ historyType: context.historyType }),
}));

vi.mock('dumi/theme/builtins/Previewer', () => ({
  default: ({ demoUrl }: { demoUrl: string }) => <iframe src={demoUrl} />,
}));

vi.mock('dumi/theme/builtins/Container', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../useRenderer', () => ({
  useRenderer: () => ({ canvasRef: { current: null } }),
}));

function renderDemo(previewerProps = {}) {
  return renderToStaticMarkup(
    <DumiDemo demo={{ id: 'sample' }} previewerProps={previewerProps} />,
  );
}

beforeEach(() => {
  context.locale = 'en-US';
  context.historyType = 'browser';
  context.routeId = 'components/button & sample';
});

test.each(['en-US', 'zh-CN'])('passes %s to an iframe demo URL', (locale) => {
  context.locale = locale;
  const src = renderDemo({ iframe: true }).match(/src="([^"]+)"/)![1];
  const url = new URL(src.replace(/&amp;/g, '&'), 'https://dumi.test');
  expect(url.pathname).toBe('/docs/~demos/sample');
  expect(url.searchParams.get('locale')).toBe(locale);
  expect(url.searchParams.get('routeId')).toBe(context.routeId);
});

test('keeps the locale query inside the hash for hash routing', () => {
  context.historyType = 'hash';
  context.routeId = '';
  expect(renderDemo({ iframe: true })).toContain(
    'src="#/docs/~demos/sample?locale=en-US"',
  );
});

test('preserves a custom iframe URL', () => {
  expect(
    renderDemo({ iframe: true, demoUrl: '/custom?language=de' }),
  ).toContain('src="/custom?language=de"');
});

test('preserves inline rendering', () => {
  expect(
    renderToStaticMarkup(
      <DumiDemo demo={{ id: 'sample', inline: true }} previewerProps={{}} />,
    ),
  ).toBe('<span>en-US</span>');
});
