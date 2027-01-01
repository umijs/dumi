import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { useNavData } from './useNavData';
import { useFullSidebarData } from './useSidebarData';
import { useRouteDataComparer } from './utils';

const locale = { id: 'zh-CN', base: '/' };

function doc(
  path: string,
  title: string,
  nav: string,
  group?: string,
  order = 0,
) {
  return {
    id: path,
    path,
    parentId: 'DocLayout',
    meta: { frontmatter: { title, nav, group, order } },
  };
}

vi.mock('dumi', () => ({
  useIntl: () => ({ locale: locale.id }),
  useLocale: () => locale,
  useSiteData: () => ({ locales: [locale], themeConfig: {} }),
  useFullSidebarData: () => useFullSidebarData(),
  useAppData: () => ({
    routes: [
      doc('advanced/a', '示例', '课程 10'),
      doc('intro/a', '第 10 章', '课程 2', '单元 2'),
      doc('intro/b', '第 2 章', '课程 2', '单元 2'),
      doc('intro/c', '第 20 章', '课程 2', '单元 2', -1),
      doc('intro/d', '附录', '课程 2', '单元 10'),
      doc('intro/e', '概述', '课程 2'),
    ],
  }),
}));

test('sorts numbers in generated navigation, groups and document titles', () => {
  function Menu() {
    const nav = useNavData();
    const groups = useFullSidebarData()['/intro'];
    expect(nav.map((item) => item.title)).toEqual(['课程 2', '课程 10']);
    expect(groups.map((group) => group.title)).toEqual([
      undefined,
      '单元 2',
      '单元 10',
    ]);
    expect(groups[1].children.map((item) => item.title)).toEqual([
      '第 20 章',
      '第 2 章',
      '第 10 章',
    ]);
    return null;
  }

  renderToStaticMarkup(<Menu />);
});

test('uses the locale and numeric segments after comparing path depth', () => {
  function Tree() {
    const compare = useRouteDataComparer<{ path: string; title: string }>();
    const items = [
      { path: '/a/b', title: '阿 1.1' },
      { path: '/c', title: '阿 2.11' },
      { path: '/d', title: '北 1' },
      { path: '/e', title: '阿 2.3' },
      { path: '/f', title: '阿 10.1' },
    ];
    expect(items.sort(compare).map((item) => item.title)).toEqual([
      '阿 2.3',
      '阿 2.11',
      '阿 10.1',
      '北 1',
      '阿 1.1',
    ]);
    return null;
  }

  renderToStaticMarkup(<Tree />);
});
