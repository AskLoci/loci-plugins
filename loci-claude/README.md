# Loci for Claude Code

Use models on your Mac for summaries, rewriting, classification, structured output and batch processing. With a compatible Loci app, you can also process selected files, extract document records, search folders and transcribe audio files. The plugin checks which tools your installed app provides.

## Requirements

An Apple silicon Mac with macOS 26.2 or later, Claude Code running locally, and the [Loci direct-download app](https://askloci.ai/api/mac-download). The Mac App Store version does not provide Agent Access. [Node.js 22 or later](https://nodejs.org/) must be available as `node` on Claude Code’s PATH. No additional npm packages are required.

If startup reports `node` not found, `ENOENT`, or an outdated Node version, install an LTS version from [nodejs.org](https://nodejs.org/) and restart Claude Code. If Node is already installed, check that `node --version` reports 22 or later in your terminal, then start Claude Code from that terminal. A missing Node runtime does not mean Loci needs reinstalling.

## Install

In Claude Code, run:

```text
/plugin marketplace add AskLoci/loci-plugins
/plugin install loci@askloci
```

## Get started

1. Install the Loci plugin and start a new conversation.
2. Ask: “Help me set up Loci.”
3. If needed, [download Loci](https://askloci.ai/api/mac-download), open the disk image, open **Install Loci**, and follow its prompts.
4. Open Loci, complete first-time setup, and enable **Settings → Advanced → Agent Access**.
5. Return to your assistant. It checks your existing models and helps you choose a compatible download if needed. Keep Loci running during use.

A model download uses disk space and bandwidth. Existing Loci models are shared with the plugin. If a download is paused or fails, resume or retry it in Loci’s Models screen.

## Try it

- “Which Loci models are ready on my Mac?”
- “Use Loci to classify these messages as positive, negative or neutral.”
- “Use Loci to summarize these selected files.”

File, extraction, search and transcription tools are available only when the connected app advertises them. The plugin does not expose Loci conversations, memories, email accounts or internal app tools.

## Data and permissions

Model inference runs on your Mac. The assistant receives the prompts, paths and results used in your conversation, under that assistant’s data policies. Summaries, extracted values, evidence quotes, search passages and transcripts can disclose information from selected files.

The connector communicates only with Loci over local loopback. It reads Loci’s owner-only connection file. For schema 2, it verifies the local listener before retrieving the credential from macOS Keychain and checks the listener again afterward. Older apps can still supply schema 1. Never paste a token into a command, configuration or chat. Model downloads use the model sources configured by Loci. The connector has no separate analytics or external reporting endpoint; Loci’s own data practices are described in its privacy policy.

Each running connector shares one Keychain lookup across requests to the same protected connection. A new connector process or a changed connection can prompt again. If access is denied or times out, restart the connector when you’re ready to retry. Legacy connections continue to read the owner-only file.

If the connection is unavailable, open Loci and check Agent Access. For damaged connection settings, first identify the intended Loci app. Let active work and downloads finish before turning Settings → Advanced → Agent Access off and on. Then ask your assistant to check the connection again. Reopen that same app only if needed and safe.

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
