// A hook whose main throws: the hook's internal-error line.
export function main() {
  throw new Error('boom');
}
