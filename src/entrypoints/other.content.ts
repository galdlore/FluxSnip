import { otherAdapter } from '@/adapters/other/adapter';
import { startContent } from '@/core/bootstrap';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  excludeMatches: [
    'https://mail.google.com/*',
    'https://chat.google.com/*',
    'https://teams.microsoft.com/*',
    'https://teams.cloud.microsoft/*',
  ],
  allFrames: true,
  runAt: 'document_idle',
  main() {
    startContent([otherAdapter]);
  },
});
