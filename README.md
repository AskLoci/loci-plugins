# Loci for agents

Use models running on your Mac for summaries, rewriting, classification, structured output and batch processing. Compatible Loci app versions also provide file processing, document extraction, folder search and audio transcription.

Requires an Apple silicon Mac, macOS 26.2 or later, and the [Loci direct-download app](https://askloci.ai/api/mac-download). Available tools depend on your app version.

## Codex

Add the Loci marketplace:

```sh
codex plugin marketplace add AskLoci/loci-plugins
```

In the desktop app, open the Plugins Directory, select **Loci**, and install the **Loci** plugin. If the marketplace does not appear, restart the desktop app. Start a new chat and ask: “Help me set up Loci.”

[Download the Codex plugin (0.1.13)](https://github.com/AskLoci/loci-plugins/releases/download/v0.1.13/loci-0.1.13-macos-arm64.zip).

## Claude Code

Requires [Node.js 22 or later](https://nodejs.org/).

Add the marketplace and install Loci:

```sh
claude plugin marketplace add AskLoci/loci-plugins
claude plugin install loci@askloci
```

Start a new conversation and ask: “Help me set up Loci.” [Setup and data handling](./loci-claude/README.md).

## Cursor

Open **Customize → Plugins** and add `https://github.com/AskLoci/loci-plugins` as a repository source. Install **Loci**, start a new conversation, and ask: “Help me set up Loci.” [Setup and data handling](./loci-cursor/README.md).

[Download the Cursor plugin (0.1.13)](https://github.com/AskLoci/loci-plugins/releases/download/v0.1.13/loci-cursor-0.1.13-macos-arm64.zip).

## Gemini CLI

With [Node.js 22 or later](https://nodejs.org/) on your PATH, install the extension:

```sh
gemini extensions install https://github.com/AskLoci/loci-plugins --ref main
```

Start a new Gemini CLI session on your Mac and ask “Help me set up Loci.” Run `/mcp` to see which Loci tools are available. If you already configured a manual server named `loci`, Gemini uses it first. To switch to the extension, remove that entry with `gemini mcp remove loci --scope user` or `--scope project`, matching where you added it, then restart Gemini CLI.

## Antigravity

[Set up Loci in Antigravity](./.antigravity-plugin/README.md).

## Hermes Agent

Requires Hermes Agent 0.23.0 or later running on the same Mac as Loci.

```sh
hermes plugins install https://github.com/AskLoci/loci-plugins/tree/main/loci-hermes --no-enable
hermes plugins enable loci
```

Ask “Help me set up Loci.” [Setup and data handling](./loci-hermes/README.md).

## Other MCP clients

Use the Loci MCP bundle with a local macOS client that supports MCPB, or configure the signed connector as a local stdio server. No Node.js or Python runtime is required.

[Download packages](https://github.com/AskLoci/loci-plugins/releases)

## Connect Loci

Open Loci and enable **Settings → Advanced → Agent Access**. Keep Loci running while using the plugin. The setup tool checks the connection and helps choose an installed model or a compatible download. Existing models are shared with the app.

If the saved connection is stale or refused, setup gives a connection-repair step before any model work. App and plugin updates are separate; each client can have a different plugin version.

### Mac credential migration

The Node connector in this checkout supports both the original discovery file and schema 2. Claude Code, Gemini CLI and Antigravity use this connector. Update the connector before switching the app to schema 2. The connector verifies the local listener, retrieves the app credential from macOS Keychain and checks the listener again before sending a request. Never paste an access token into a command, configuration or chat.

Each running connector shares one Keychain lookup across requests to the same protected connection. A new connector process or a changed connection can prompt again. If access is denied or times out, restart the connector when you’re ready to retry. Legacy connections continue to read the owner-only file.

The signed Codex and Cursor executables and MCP bundle have independent releases. The [native connector source](https://github.com/AskLoci/loci-agent/blob/main/src/endpoint.rs) lives in AskLoci/loci-agent. Before updating the app, confirm the packaged connector reports `2` in `agent_discovery_schemas` from `--build-info`. The current [Hermes manifest](./loci-hermes/plugin.json) requires the original token field. A schema 2 app needs a compatible Hermes integration.

## Data and file access

Model inference runs on your Mac. Prompts, paths and returned results shared in your assistant conversation follow that assistant’s data policies. File tools can read paths you authorize; summaries, extracted values, quotes and search passages can reveal information from those files.

The connector reads Loci’s owner-only connection file and sends its credential only over loopback. It has no separate analytics or external reporting endpoint. Loci’s data practices are described in its privacy policy.

[Support](https://askloci.ai/support) · [Privacy](https://askloci.ai/privacy) · [Terms](https://askloci.ai/terms)

### Switching an existing connection

Update all clients first. For the native connector, check that `--build-info`
reports `agent_tls_pinning` as true and lists discovery schemas 1 and 2.
Finish active requests. In **Settings → Connections**, find **Let other
apps use Loci** and choose **Protected access → Switch**. This rotates the token and changes the listener
address. Reconnect manually configured clients. If an integration requires a
static token or plain HTTP, keep the existing profile unchanged until the
integration supports the protected connection.

Protected profiles use TLS 1.3 and the current listener certificate from
`tls_certificate_der`. Each restart issues a new certificate. If a listener
runs continuously for nearly a year, restart Agent Access between tasks to
renew it. Never add this certificate to the system trust store.
