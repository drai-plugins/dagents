// A command whose main assigns a number to the environment and reads it back.
export function main() {
  process.env.X = 1;
  process.stdout.write(`${typeof process.env.X} ${process.env.X}\n`);
  return 0;
}
