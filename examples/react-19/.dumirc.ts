export default {
  mfsu: false,
  ssr: process.platform === 'win32' ? false : { builder: 'webpack' },
};
