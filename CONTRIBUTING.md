# Contributing

Bug reports, fixes and better words are welcome. For a new feature
[open an issue](https://github.com/drai-plugins/dagents/issues) first, so that we agree on
what it does before you write it.

1. Branch from `main`. You need Git, bash, `jq`, Node.js 22 or newer and Claude Code.
2. Read [AGENTS.md](AGENTS.md): where things are, the rules, and how to check a change. It is
   written for people and for coding agents alike.
3. Make the change, with its test and the page that tells of it.
4. Run `node scripts/check.mjs`, and `node scripts/test-mod.mjs` when you touched
   `plugins/dagents/hooks/cockpit`. They use no model and leave your own settings alone.
5. Open a pull request. Say what changed and why, what you checked, and what you did not.
   Commits have the form `fix(plan-lint): what is different now`, with no AI attribution.

A security problem goes the private way that [SECURITY.md](SECURITY.md) names, not into an
issue. What you contribute is under the [MIT License](LICENSE).
