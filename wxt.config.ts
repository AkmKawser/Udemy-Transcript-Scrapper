import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  outDir: 'dist',
  modules: ['@wxt-dev/auto-icons'],
  manifest: {
    name: 'Udemy Transcript Scrapper',
    description: 'Download and scrape course transcripts, lecture resources, and non-video article contents as Markdown / Zip.',
    version: '1.14.0',
    // unlimitedStorage: several big course lists do not fit Chrome's 10 MB
    permissions: ['storage', 'unlimitedStorage', 'activeTab', 'downloads', 'notifications'],
    host_permissions: [
      'https://*.udemy.com/*',
      'https://*.udemycdn.com/*',
      'https://*.amazonaws.com/*',
      'https://*.cloudfront.net/*',
    ],
    // No popup: the toolbar icon opens the side panel, which stays open
    action: {},
  },
});
