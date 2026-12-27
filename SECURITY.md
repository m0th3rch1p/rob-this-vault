# Security

**This project is unaudited and runs on Stellar testnet only. Do not put real money in it.**

## Reporting a problem

Use GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability"). Please do not open a public issue for a way to move funds, bypass a delay, or lock an honest owner out.

Include what you did, what happened, what you expected, and if possible a test or a testnet transaction. Use test keys only; never send a secret key.

This is a hackathon project with one maintainer. There is no bounty and no promised response time.

## In scope

- `contracts/`: authorization, the delay queue, freeze, recovery, vetoes.
- `sdk/`: what gets signed and submitted.
- `web/`: anything that leaks keys or misreports what was signed.

Known limits are listed in [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md). A way to make one of them worse is still worth reporting.
