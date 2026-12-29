import less from '@umijs/bundler-utils/compiled/less';
import path from 'path';

test('theme media queries respect breakpoint overrides with the bundled Less compiler', async () => {
  const { css } = await less.render(
    `@import "slots/Navbar/index.less";
     @import "slots/ContentFooter/index.less";`,
    {
      paths: [path.join(__dirname, '../src/client/theme-default')],
      modifyVars: {
        'dark-selector': `~'[data-prefers-color="dark"]'`,
        mobile: `~'only screen and (max-width: 600px)'`,
        tablet: `~'only screen and (min-width: 601px) and (max-width: 960px)'`,
        desktop: `~'only screen and (min-width: 961px)'`,
      },
    },
  );

  expect(css).toContain('@media only screen and (max-width: 600px)');
  expect(css).toContain(
    '@media only screen and (min-width: 601px) and (max-width: 960px)',
  );
  expect(css).toContain('@media only screen and (min-width: 961px)');
});

test('the table of contents preserves mixed units in the header offset', async () => {
  const { css } = await less.render('@import "layouts/DocLayout/index.less";', {
    paths: [path.join(__dirname, '../src/client/theme-default')],
    modifyVars: {
      'dark-selector': `~'[data-prefers-color="dark"]'`,
      's-header-height': '4rem',
    },
  });

  expect(css).toContain('top: calc(4rem + 30px);');
  expect(css).toContain('max-height: min(80vh, 100vh - calc(4rem + 30px));');
});
