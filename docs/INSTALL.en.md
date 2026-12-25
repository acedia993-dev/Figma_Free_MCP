# Connect FF_MCP

[Русский](INSTALL.ru.md) · [Repository](https://github.com/acedia993-dev/Figma_Free_MCP)

## Install with an assistant

Paste the prompt into Codex or a ChatGPT session with terminal and file access **on the computer running Figma**. For a browser-only chat or a cloud workspace, switch to a local client or run the commands below on your computer. Importing the plugin requires Figma Desktop.

```text
Install FF_MCP from https://github.com/acedia993-dev/Figma_Free_MCP (main) using docs/INSTALL.en.md. Check local access, Node.js 20+ and Figma Desktop. Before installing, ask me a short multiple-choice quiz and wait for my answers. Ask about new layers, existing layers, styles and variables, and deletion with confirmation. Separately ask about editing Codex config and which actions may run without prompts. Use --codex and --trust only with explicit consent. Download and review the code, then apply only my choices. Preserve my settings. Never request or display keys. Import the plugin in Figma or explain the remaining step. Check status without edits and report what you actually verified.
```

## Permission quiz

Present these questions together, using buttons when available. Wait for the user to choose. Skip questions 2–4 for read-only access.

1. **What can FF_MCP do in Figma?** Read and export only (`read`), or also create and edit new layers (`write`).
2. **Edit existing layers and components?** No or yes (`existing`).
3. **Edit file styles and variables?** No or yes (`resources`). Shared resources can affect several screens.
4. **Allow deletion?** No or require separate confirmation inside Figma (`remove`).
5. **How should the client connect?** Print manual settings or add the server to my personal Codex config (`--codex`).
6. **Which groups can Codex run without prompts?** None, reads (`--trust read`), writes (`--trust write`), or both (`--trust read,write`). In read-only mode, offer just the first two options.

Figma permissions and Codex approvals are independent. Even when both groups are trusted, the installer sets `prompt` for deletion and for tools marked as destructive. Workspace policies may require further approvals. Panel switches affect the current session. Each new launch uses the permissions selected at build time.

## Commands for agents and manual setup

Use a permanent private directory outside shared repositories and cloud sync. Check that [Node.js 20+](https://nodejs.org/) and [Figma Desktop](https://www.figma.com/downloads/) are available. No npm dependencies are required.

```sh
node --version
git clone --branch main --single-branch https://github.com/acedia993-dev/Figma_Free_MCP.git
cd Figma_Free_MCP
git rev-parse HEAD
```

Without Git, download the [main ZIP](https://github.com/acedia993-dev/Figma_Free_MCP/archive/refs/heads/main.zip), extract it and open a terminal in the folder containing `setup.cjs`. If a folder already exists, verify its origin and local changes first. Keep the existing installation and private settings intact.

Review `setup.cjs`, `prepare.cjs`, `server.cjs`, `broker.cjs` and the `plugin` directory before running code. The following installation tests use temporary files.

```sh
node --test test/setup.test.cjs
```

**Choose one setup method.** Run `node setup.cjs --lang en` for an interactive terminal quiz and manual connection settings. If you have approved a Codex config edit, use `node setup.cjs --lang en --codex`. The installer asks for confirmation before applying the choices.

If an agent already collected your answers, it should assemble a single command using these flags.

| Choice | Flags |
| --- | --- |
| Read and export only | `--lang en --allow read` |
| New layers | `--lang en --allow write` |
| New and existing layers, styles and variables | `--lang en --allow write,existing,resources` |
| All four Figma permissions, including confirmed deletion | `--lang en --allow write,existing,resources,remove` |
| Register with Codex | Append `--codex` only with consent |
| Skip approval prompts | Append the chosen `--trust` value only with consent |

For example, this command allows work on new and existing layers, registers the server in Codex and skips prompts only for reads.

```sh
node setup.cjs --lang en --allow write,existing --codex --trust read
```

Without `--codex`, the installer prints a TOML block for Codex and a JSON example for clients supporting local MCP over stdio. Pick the format for your client. Set approval rules separately in other clients. The client launches the server using an absolute path, so keep the installation in place.

`--codex` adds only the `ff_mcp` section and its tools to `~/.codex/config.toml`, or to `$CODEX_HOME/config.toml` when configured. Before changing an existing file, the installer creates a private `config.toml.ff_mcp.*.bak` backup. A matching entry stays unchanged. On conflict, compare your entry to the output without `--codex`. Get consent for any manual edits and preserve other permissions. Keep configuration files, backups and the contents of `.local` private.

## Import and verify

1. Restart your MCP client to reload settings when ready. Save the current task before restarting an active agent session.
2. Open an editable Figma Design file in the desktop app. Choose **Plugins → Development → Import plugin from manifest…** and select the absolute path to `.local/manifest.json` printed by the installer. On macOS, use `⌘⇧G` to reach a hidden folder.
3. Switch to the target page. Run **Plugins → Development → FF_MCP** and keep the panel open. Perform this step yourself if the assistant has no access to the Figma window.
4. Ask the client “Call `ff_mcp.status`. Report the file, page and active permissions. Make no changes.” The client may list this as `status` under the `ff_mcp` server. Compare the response to the open page. Only a successful response verifies the connection.

After switching pages, reopen the plugin and call `status` again. If the panel says “Waiting for MCP”, check that the client launched the server from the same directory, the correct manifest is imported, and no competing installation occupies port `17174`. That local port connects the Figma panel to the server. The MCP client uses stdio. No API key or public port is needed. The client can share data returned by tools with its model.

## Update, change permissions or disconnect

Close the panel. For a Git installation, check `git status --short` and `git remote get-url origin`. Save local changes before updating. Confirm you are on `main` and the origin matches this repository. Then run the following in the plugin directory.

```sh
git pull --ff-only origin main
node --test test/setup.test.cjs
node setup.cjs --build-only
```

For a ZIP installation, replace the source files with a reviewed update in the same folder and keep `.local` intact. Run the two Node.js commands above. Rebuilding keeps the keys and permissions and leaves Codex config untouched. Newly added tools prompt by default. To change the initial Figma permissions, run `node setup.cjs --lang en` again. To change Codex approvals, compare the output to your personal config and edit only the agreed `approval_mode` entries under `ff_mcp`. Restart the client and check `status` again.

**Pause temporarily** with the panel's Pause button or close it. **Disable the server** by setting `enabled = false` in `[mcp_servers.ff_mcp]` above its tool tables. To disconnect completely, remove only the unchanged block from `# BEGIN FF_MCP (setup.cjs)` through `# END FF_MCP (setup.cjs)`, including the marker lines. Preserve any manually added settings for other servers. Restart the client and remove the imported FF_MCP development plugin from Figma. Restore a full config backup only if no subsequent edits would be lost.

[Codex MCP settings](https://developers.openai.com/codex/mcp/) · [Configuration reference](https://developers.openai.com/codex/config-reference/) · [Figma plugin development](https://developers.figma.com/docs/plugins/plugin-quickstart-guide/)
