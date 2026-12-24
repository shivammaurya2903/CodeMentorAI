# CodeMentorAI VS Code Extension (foundation)

This is a separate extension package that calls the CodeMentorAI V2 API. It does not bundle secrets and never applies edits automatically.

## Features

- **CodeMentorAI: Review Selection** — posts the selected code to `POST /api/v1/analysis/review` and renders the validated result state, score (only when returned), and issues with verified-line markers.
- **CodeMentorAI: Explain Selection** — calls `POST /api/v1/analysis/explain`.
- **CodeMentorAI: Ask Mentor** — creates a durable `ChatSession` and sends a message. Uses `scope: "repo"` when `codementorai.defaultRepositoryId` is configured, otherwise general knowledge scope.
- **CodeMentorAI: Set Session Cookie** — stores your browser `cm_session=...` cookie in VS Code `SecretStorage` (never written to settings/logs).

## Configuration

- `codementorai.apiBaseUrl` (default `http://localhost:5000`)
- `codementorai.defaultRepositoryId` (optional V2 repository id)

## Development & tests

```bash
cd vscode-extension
npm test
```

The client (`src/client.js`) is dependency-free and tested with `node:test`; `extension.js` is a thin VS Code wrapper.

## Auth limitation

There is no hosted OAuth redirect handler for VS Code yet, so the extension currently requires copying the `cm_session` cookie from a signed-in browser session. The cookie is protected by CSRF tokens for mutating requests. A future version should use a device/PKCE-style flow for the GitHub App login.
