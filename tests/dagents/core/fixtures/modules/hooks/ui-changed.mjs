// A hook that lists the UI files changed in the checkout of its first argument
// against its second, with a deadline already past, and prints whether the
// call timed out.
import { uiuxChanged } from '../../../../../../plugins/dagents/scripts/lib/core/ui-ux.mjs';

export function main(args) {
  try {
    uiuxChanged(args[0], args[1], { deadline: Date.now() - 1, native: true });
    process.stdout.write('{"timedOut":false}\n');
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ timedOut: error.timedOut === true })}\n`);
  }
  return 0;
}
