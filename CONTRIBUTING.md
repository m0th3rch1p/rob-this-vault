# Contributing

Thank you for looking. Keep changes small and say what problem they solve.

## Set up

Node 22.12 or newer. Docker for the contracts.

```sh
npm ci
npm run typecheck && npm run lint && npm test && npm run build
./demo.sh contracts
node scripts/check-repo.mjs
```

All of these run in CI and must pass.

## Rules

- [docs/SPEC.md](docs/SPEC.md) defines the contract interface and behaviour. Change the spec in the same pull request if you change either.
- A change to who can do what needs a test for the refusal as well as the success.
- No secrets, keys, personal data or private paths in the repository.
- Plain English in the app and the documents.
- Contributions are accepted under the [Apache-2.0](LICENSE) licence.

Security problems go through [SECURITY.md](SECURITY.md), not a public issue.
