import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const actualFetch=globalThis.fetch;
globalThis.fetch=async (url, options) => {
  if (url !== 'https://api.resend.com/emails') return actualFetch(url,options);
  const message=JSON.parse(options.body);
  const code=message.text.match(/\b\d{6}\b/)?.[0];
  if (code) await writeFile(join(process.env.STATESYNC_TEST_MAIL_DIR,'otp-'+message.to[0]),code);
  return Response.json({id:'test-message'});
};
