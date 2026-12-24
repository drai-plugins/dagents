// A command whose main throws: entry.mjs's internal-error line.
export function main() {
  throw new Error('boom');
}
