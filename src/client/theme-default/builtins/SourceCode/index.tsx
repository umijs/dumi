import { ReactComponent as IconCheck } from '@ant-design/icons-svg/inline-svg/outlined/check.svg';
import { ReactComponent as IconCopy } from '@ant-design/icons-svg/inline-svg/outlined/copy.svg';
import classNames from 'classnames';
import { usePrefersColor, useSiteData } from 'dumi';
import Highlight, {
  defaultProps,
  type Language,
  type PrismTheme,
} from 'prism-react-renderer';
import dracula from 'prism-react-renderer/themes/dracula';
import duotoneDark from 'prism-react-renderer/themes/duotoneDark';
import duotoneLight from 'prism-react-renderer/themes/duotoneLight';
import github from 'prism-react-renderer/themes/github';
import nightOwl from 'prism-react-renderer/themes/nightOwl';
import nightOwlLight from 'prism-react-renderer/themes/nightOwlLight';
import oceanicNext from 'prism-react-renderer/themes/oceanicNext';
import okaidia from 'prism-react-renderer/themes/okaidia';
import palenight from 'prism-react-renderer/themes/palenight';
import shadesOfPurple from 'prism-react-renderer/themes/shadesOfPurple';
import synthwave84 from 'prism-react-renderer/themes/synthwave84';
import ultramin from 'prism-react-renderer/themes/ultramin';
import vsDark from 'prism-react-renderer/themes/vsDark';
import vsLight from 'prism-react-renderer/themes/vsLight';
import 'prism-themes/themes/prism-one-light.css';
import React, {
  useEffect,
  useRef,
  useState,
  type FC,
  type ReactNode,
} from 'react';
import { CopyToClipboard } from 'react-copy-to-clipboard';
import './index.less';

/**
 * all built-in themes of prism-react-renderer
 * @see https://github.com/FormidableLabs/prism-react-renderer#theming
 */
const HIGHLIGHT_THEMES: Record<string, PrismTheme> = {
  dracula,
  duotoneDark,
  duotoneLight,
  github,
  nightOwl,
  nightOwlLight,
  oceanicNext,
  // React cannot set the !important suffix in prism-react-renderer 1.3.5.
  okaidia: {
    ...okaidia,
    styles: [
      ...okaidia.styles,
      { types: ['attr-name'], style: { color: '#a6e22e' } },
    ],
  },
  palenight,
  shadesOfPurple,
  // In 1.3.5 the gradient is in backgroundColor and the operator hex lacks #.
  synthwave84: {
    plain: {
      color: synthwave84.plain.color,
      textShadow: synthwave84.plain.textShadow,
      backgroundColor: '#2a2139',
      backgroundImage: synthwave84.plain.backgroundColor,
    },
    styles: [
      ...synthwave84.styles,
      { types: ['operator'], style: { color: '#ffffffee' } },
    ],
  },
  ultramin,
  vsDark,
  vsLight,
};

/**
 * define DSL which can be highlighted as similar language
 */
const SIMILAR_DSL: Record<string, Language> = {
  acss: 'css',
  axml: 'markup',
  vue: 'markup',
};

export interface ISourceCodeProps {
  children: string;
  lang: Language;
  highlightLines?: number[];
  extra?: ReactNode;
  textarea?: ReactNode;
  title?: string;
}

const SourceCode: FC<ISourceCodeProps> = (props) => {
  const { children = '', lang, highlightLines = [] } = props;
  const timer = useRef<number>();
  const [isCopied, setIsCopied] = useState(false);
  const [text, setText] = useState(children);
  const { themeConfig } = useSiteData();
  const [color] = usePrefersColor();
  // fallback to the default color mode while rendering on the server side,
  // because the real color mode is only available on the client side
  const highlightThemeName =
    themeConfig.codeHighlight?.[
      color ?? (themeConfig.prefersColor?.default === 'dark' ? 'dark' : 'light')
    ];
  const highlightTheme =
    highlightThemeName &&
    Object.prototype.hasOwnProperty.call(HIGHLIGHT_THEMES, highlightThemeName)
      ? HIGHLIGHT_THEMES[highlightThemeName]
      : undefined;

  useEffect(() => {
    if (
      process.env.NODE_ENV !== 'production' &&
      highlightThemeName &&
      !highlightTheme
    ) {
      console.warn(
        `[dumi] code highlight theme "${highlightThemeName}" is not found, available themes: ${Object.keys(
          HIGHLIGHT_THEMES,
        ).join(', ')}`,
      );
    }
  }, [highlightThemeName, highlightTheme]);

  useEffect(() => {
    const isShell = /shellscript|shell|bash|sh|zsh/.test(lang);
    if (isShell) {
      const text = children.replace(/^(\$|>)\s/gm, '');
      setText(text);
    }
  }, [lang, children]);

  const code = (
    <Highlight
      {...defaultProps}
      code={props.textarea ? children : children.trim()}
      language={SIMILAR_DSL[lang] || lang}
      theme={highlightTheme}
    >
      {({ className, style, tokens, getTokenProps }) => (
        <pre
          className={className}
          style={style}
          data-highlight-theme={highlightTheme && highlightThemeName}
        >
          {tokens.map((line, i) => (
            <div
              key={String(i)}
              className={classNames({
                highlighted: highlightLines.includes(i + 1),
                wrap: themeConfig.showLineNum,
              })}
            >
              {themeConfig.showLineNum && (
                <span className="token-line-num">{i + 1}</span>
              )}
              {/* Inherit text styles from pre so the background is only painted once. */}
              <div
                className={classNames({
                  'line-cell': themeConfig.showLineNum,
                })}
              >
                {line.map((token, key) => (
                  // getTokenProps 返回值包含 key
                  // eslint-disable-next-line react/jsx-key
                  <span {...getTokenProps({ token, key })} />
                ))}
              </div>
            </div>
          ))}
        </pre>
      )}
    </Highlight>
  );

  return (
    <div className="dumi-default-source-code">
      {Boolean(lang) && (
        <span className="dumi-default-source-code-language">{lang}</span>
      )}
      <CopyToClipboard
        text={text}
        onCopy={() => {
          setIsCopied(true);
          clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setIsCopied(false), 2000);
        }}
      >
        <button
          type="button"
          className="dumi-default-source-code-copy"
          data-copied={isCopied || undefined}
        >
          {isCopied ? <IconCheck /> : <IconCopy />}
        </button>
      </CopyToClipboard>
      {props.textarea ? (
        <div className="dumi-default-source-code-scroll-container">
          <div className="dumi-default-source-code-scroll-content">
            {code}
            {props.textarea}
          </div>
        </div>
      ) : (
        code
      )}
      {props.extra}
    </div>
  );
};

export default SourceCode;
