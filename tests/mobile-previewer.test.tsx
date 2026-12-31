import { JSDOM } from 'jsdom';
import React, { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { useLocale } from '../src/client/theme-api/useLocale';
import MobilePreviewer from '../suites/theme-mobile/src/builtins/Previewer';

const intl = { locale: 'en-US' };

vi.mock('dumi', () => ({
  useLocale: () => useLocale(),
  useIntl: () => intl,
  useRouteMeta: () => ({ frontmatter: {} }),
  useSiteData: () => ({
    locales: [{ id: 'en-US' }, { id: 'zh-CN' }],
    themeConfig: {},
  }),
}));
vi.mock('dumi/theme-default/builtins/Previewer', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock(
  'dumi/theme/slots/Device',
  () => import('../suites/theme-mobile/src/slots/Device'),
);

test('mobile previews track URL and display options across renders', () => {
  const { window } = new JSDOM();
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const frame = () => host.querySelector('iframe')!;
  const render = (demoUrl: string, options = {}) => {
    act(() => {
      root.render(
        <MobilePreviewer
          key={intl.locale}
          asset={{
            id: 'demo',
            type: 'BLOCK',
            refAtomIds: [],
            dependencies: {},
          }}
          demoUrl={demoUrl}
          {...options}
        >
          {null}
        </MobilePreviewer>,
      );
    });
    return new URL(frame().src, 'https://dumi.test');
  };

  try {
    render('/first');
    const original = frame();
    const url = render('/next?routeId=a%26b');
    expect(frame()).toBe(original);
    expect(url.pathname).toBe('/next');
    expect(url.searchParams.get('routeId')).toBe('a&b');
    expect(url.searchParams.get('locale')).toBe('en-US');

    const observer = new window.MutationObserver(vi.fn());
    observer.observe(original, { attributeFilter: ['src'] });
    render('/next?routeId=a%26b', { title: 'Updated' });
    expect(frame()).toBe(original);
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();

    render('/next');
    const compact = render('/next', { compact: true });
    expect(compact.searchParams.has('compact')).toBe(true);
    const colored = render('/next', { compact: true, background: '#abc' });
    expect(colored.searchParams.get('background')).toBe('#abc');
    expect(render('/next').search).toBe('?locale=en-US');

    // The locale provider remounts its children when the language changes.
    intl.locale = 'zh-CN';
    expect(render('/next').searchParams.get('locale')).toBe('zh-CN');
    expect(frame()).not.toBe(original);
  } finally {
    act(() => root.unmount());
    intl.locale = 'en-US';
    window.close();
    vi.unstubAllGlobals();
  }
});
