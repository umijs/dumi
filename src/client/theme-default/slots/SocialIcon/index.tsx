import { SocialTypes } from '@/client/theme-api/types';
import { ReactComponent as IconFacebook } from '@ant-design/icons-svg/inline-svg/outlined/facebook.svg';
import { ReactComponent as IconGitHub } from '@ant-design/icons-svg/inline-svg/outlined/github.svg';
import { ReactComponent as IconGitlab } from '@ant-design/icons-svg/inline-svg/outlined/gitlab.svg';
import { ReactComponent as IconLinkedin } from '@ant-design/icons-svg/inline-svg/outlined/linkedin.svg';
import { ReactComponent as IconWeiBo } from '@ant-design/icons-svg/inline-svg/outlined/weibo.svg';
import { ReactComponent as IconX } from '@ant-design/icons-svg/inline-svg/outlined/x.svg';
import { ReactComponent as IconYuque } from '@ant-design/icons-svg/inline-svg/outlined/yuque.svg';
import { ReactComponent as IconZhihu } from '@ant-design/icons-svg/inline-svg/outlined/zhihu.svg';
import React, { FunctionComponent, SVGProps, useMemo, type FC } from 'react';
import { useIntl } from 'react-intl';
import './index.less';

export type SocialIconProps = {
  icon: SocialTypes;
  link: string;
};

export type PresetSocialIcon = {
  Icon: FunctionComponent<SVGProps<SVGSVGElement> & { title?: string }>;
  titleIntlId: string;
};

const presetIconMap: Record<SocialTypes, PresetSocialIcon['Icon']> = {
  github: IconGitHub,
  weibo: IconWeiBo,
  twitter: IconX,
  x: IconX,
  gitlab: IconGitlab,
  facebook: IconFacebook,
  zhihu: IconZhihu,
  yuque: IconYuque,
  linkedin: IconLinkedin,
};

const SocialIcon: FC<SocialIconProps> = (props: SocialIconProps) => {
  const { icon, link } = props;

  const intl = useIntl();
  const label = intl.formatMessage({ id: `header.social.${icon}` });

  const preset = useMemo(
    () => ({ Icon: presetIconMap[icon], link }),
    [icon, link],
  );

  return (
    <a
      className="dumi-default-icon"
      aria-label={label}
      data-dumi-tooltip={label}
      data-dumi-tooltip-bottom
      target="_blank"
      href={preset.link}
      rel="noreferrer"
    >
      <preset.Icon aria-hidden="true" />
    </a>
  );
};

export default SocialIcon;
