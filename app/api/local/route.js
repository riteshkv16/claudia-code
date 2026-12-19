/* Local-only API for real files, commands and web requests. All checks live in lib/server/local.js. */
import { handle } from '../../../lib/server/local';

export async function POST(request) {
  return handle(request);
}
