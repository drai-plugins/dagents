// A command whose main throws: the internal-error line.
export function main() {
  throw new Error('boom');
}
