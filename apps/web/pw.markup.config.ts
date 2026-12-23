import base from './playwright.config';
export default {
  ...base,
  use: { ...base.use, baseURL: 'http://127.0.0.1:5193' },
  webServer: {
    command: 'npx vite --port 5193 --strictPort',
    url: 'http://127.0.0.1:5193',
    reuseExistingServer: false,
    timeout: 90_000,
  },
};
