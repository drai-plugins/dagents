// A hook that prints the cd prefix of the run bound to the session in its
// second argument, looked up from the checkout in its first, in native mode.
import { cdPrefix } from '../../../../../../plugins/dagents/scripts/lib/core/auto-run.mjs';

export function main(args) {
  process.stdout.write(cdPrefix({ root: args[0], session: args[1], native: true }));
  return 0;
}
