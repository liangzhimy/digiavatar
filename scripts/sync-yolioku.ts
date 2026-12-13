import { loadEnvFile } from '../server/env.js';
import { syncYoliokuFromRemote } from '../server/yolioku/yoliokuService.js';

loadEnvFile();

async function main() {
  const args = process.argv.slice(2);
  const downloadFull = args.includes('--full');
  const cookieArgIdx = args.indexOf('--cookie');
  const cookie =
    (cookieArgIdx >= 0 ? args[cookieArgIdx + 1] : undefined) ||
    process.env.YOLIOKU_SESSION_COOKIE ||
    '';

  console.log(
    `[yolioku:sync] Starting sync (${cookie ? 'with session cookie' : 'public mode'}, downloadFull=${downloadFull})...`
  );

  let lastLog = 0;
  const meta = await syncYoliokuFromRemote({
    cookie,
    downloadThumbs: true,
    downloadFullImages: downloadFull,
    onProgress: (done, total) => {
      const now = Date.now();
      if (done === total || now - lastLog > 1500) {
        lastLog = now;
        console.log(`[yolioku:sync] Cached images: ${done}/${total}`);
      }
    },
  });

  console.log('[yolioku:sync] Completed:', JSON.stringify(meta, null, 2));
  if (meta.limited) {
    console.log(
      '[yolioku:sync] Notice: Response was limited (guest mode). Pass --cookie "<your yolioku cookie>" or enable Chrome remote debugging to collect all',
      meta.remoteTotal,
      'items.'
    );
  }
}

main().catch((err) => {
  console.error('[yolioku:sync] Failed:', err);
  process.exit(1);
});
