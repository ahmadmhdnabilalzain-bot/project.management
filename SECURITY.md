# Security Policy

## Supported versions

This project is pre-release. Only the `main` branch is supported. Fixes land on `main`; no older versions receive security patches.

## Reporting a vulnerability

Please report security vulnerabilities privately using GitHub private vulnerability reporting:

<https://github.com/ahmadmhdnabilalzain-bot/project.management/security/advisories/new>

Never open a public issue, pull request, or discussion for a suspected vulnerability. We expect to acknowledge your report within 3 business days.

## Secrets policy

This repository is public. To keep it safe:

- Never commit secrets, tokens, private keys, credentials, or personal data.
- Load secrets from environment variables or a secrets manager. Commit only placeholder examples such as `.env.example`.
- CI runs a secret scanner on every pull request. A failing scan must be fixed before merge.
- If a secret is committed, rotate it immediately. Deleting the commit is not enough, because the value remains in git history, forks, and caches.
