# GSD Media for Mac

The local Electron app opens Acasă, AI Studio, Editing Room and Conexiuni. It starts one private Python worker and closes it when you quit. No separate browser, Vite server or API port is needed.

## Run from the repository root

Use macOS, Node.js 22.12 or later and npm. Set up [the engine](../engine/README.md) with Python 3.13 in `engine/.venv`, FFmpeg and ffprobe. The worker checks the inherited PATH and the two standard Homebrew bin directories. Offline transcription needs the cached Whisper model.

Install the JavaScript dependencies once on a fresh checkout. Run the last command to rebuild the shared interface and open the development app.

```sh
npm --prefix web ci
npm --prefix desktop ci
npm --prefix desktop start
```

## Open the local Mac bundle

Build again after changes to the interface or Electron files. On Apple silicon, double-click the resulting app in Finder or use the second command.

```sh
npm --prefix desktop run package:mac
open "desktop/dist/GSD Media-darwin-arm64/GSD Media.app"
```

Leave the app in its build folder. This ad hoc signed development bundle locates the Python environment and engine relative to that folder. Distribution, notarization and an independent installer are future work.

## Projects and Brief

The default desktop profile keeps projects under `~/Library/Application Support/GSD Media/projects`. It leaves the web store and demo media in place. Rebuilding the app preserves this profile.

On Acasă, start with a Brief or **Importă MP4**. Click Clac to replay the one-shot gesture. A remembered project offers one resume action. Choose **Proiect nou** in the shared sidebar for a fresh Brief. Click a project to return to its last room. A project with no saved view starts in Editing Room if it has a source, otherwise in AI Studio. Only the room path is stored for that preference.

The logo returns home. Use **⌘ B** to fold the sidebar, **⌘ K** to search and **⌥ N** outside text fields for a new project. Search ignores case and diacritics. The **…** menu offers rename, pin, archive, restore and move to Trash. **Arhivă** sits above **Conexiuni**. An activity indicator remains available while the list is folded.

Use the paperclip for **Materiale**, **@** for references and **Etape** for the optional plan and clips. In Editing Room, **Versiuni** opens materials, versions and manual controls. **Brief** toggles the conversation and revision history. The player toolbar offers approval for the current ready draft. Export always names the approved version, including when a newer draft exists.

Unsent text survives switches in memory until quit. Saved messages, assets, names, stage choices and edits belong to the project. Each project keeps its own preview and export job IDs. Already submitted generations continue in the worker while another project is open. Only one Codex turn runs at a time. Return to the original project to respond to a permission request or stop a turn.

To clear a project, choose **Șterge** and confirm **Mută în Coș**. The app groups the project directory, its local render jobs and its Codex thread pointers in one **GSD Media - …** folder in macOS Trash. The folder preserves their paths relative to the app profile. To recover it, quit GSD Media and move the individual entries back into their matching profile subfolders. Original files outside GSD, CLI login, external history and provider settings stay in place.

Brief starts in local mode. To use Codex directly, install Codex CLI on the Mac (protocol checked against 0.177.1). The app looks on PATH, in `~/.local/bin` and in the usual Homebrew locations. In Conexiuni choose **Conectează Codex**. The app checks the CLI's default ChatGPT session. If signed out, choose **Autentifică-te cu ChatGPT** to open the CLI's sign-in page in your system browser. Select the model and reasoning effort in Brief in either room. The available levels come from the selected model in the CLI catalog. Both rooms use the same saved choice on this Mac. Disconnecting in GSD leaves the CLI login intact.

Once connected, Enter in either room saves your message and starts a turn. Shift+Enter inserts a newline. Previously saved messages require an explicit choice. Messages and project metadata go to OpenAI under your account limits or credits. GSD includes the current request, project metadata and timeline structure. It omits file paths, file names and other pending messages. In a Studio project with only still-image mentions and no selected source, Enter uses image IDs only. Choose **Trimite și analizează** to allow OpenAI to inspect the listed images for one request. For other media, measurements, transcripts and captions Brief asks for permission during the active turn. The scope includes the named assets, chosen source and current preview when present. Selected material can remain in the conversation history. The CLI keeps its local conversation history. The Electron profile stores the model selection, a hashed account identifier and the conversation ID per project and account under `brief-codex/`.

The app registers 13 [project tools](../engine/brief_tools.py) with the local Codex app-server. No MCP setup is required. The [14 workflows](../library/README.md) include seven automatically selected Studio recipes. A session with an older tool schema gets a new tool-enabled conversation on the next explicit request. Old messages remain visible in Brief and are never replayed automatically.

- In AI Studio accept an idea to prepare the first output together with the plan. The quantity selector in Brief can also request a proposal for a subsequent image stage. All stages are suggestions. **Cere o variantă** targets any stage. **Sari peste etapă** sets a suggestion aside and **Reia etapa** brings it back. Skipping preserves its candidates and retires unsent requests. A direct video request can use just the selected references, without a starting still. Only the creator can choose images, approve other stage outputs and select the source.
- For a local study, review the scene, choose **Autorizează randarea locală**, then **Randează cu Blender**. The resulting AI-labelled MP4 is a reference. The default executable is `/Applications/Blender.app/Contents/MacOS/Blender`. Override it with `GSD_BLENDER_BIN` in the launch environment.
- For a rough budget, allow a synthetic estimate in Brief after connecting Higgsfield. The estimate uses sample inputs. To produce a specific asset, follow the Studio flow below.
- In Editing Room name the source intervals or effects you want. Use aliases for inserts and label style references **Doar stil**. A successful response can create one unapproved version. Inspect the preview, then decide whether to approve and export.

Use **Oprește** to interrupt. Reloading the interface follows an active response. Quitting ends the local process. Reopening the project restores saved messages, and the next explicit request resumes its Codex thread. Check the history before trying again after a failure. Another attempt can use more of your allowance. No automatic replay.

The optional [external MCP client](../engine/README.md#edit-through-mcp) can use production and editing tools with the same projects directory. Its server accepts `--projects "$HOME/Library/Application Support/GSD Media/projects"` in a shell. Use the expanded absolute path in a client argument list. The desktop app does not change client settings.

## Higgsfield in AI Studio

The personal Mac build uses the creator's own [Higgsfield CLI](https://higgsfield.ai/blog/higgsfield-cli) session. The worker looks for `higgsfield` on PATH, including `~/.npm-global/bin`, `~/.local/bin` and the Homebrew locations. An absolute `GSD_HIGGSFIELD_BIN` overrides discovery. This flow targets CLI 1.2.2. Codex and Higgsfield have separate accounts and usage limits.

1. In **Conexiuni** choose **Conectează Higgsfield**. If needed, **Autentifică-te cu Higgsfield** starts the CLI's browser sign-in. Check the masked account and billing workspace. GSD never switches workspaces. It stores a hash of this pair in the project store's `.higgsfield` file. After a restart a saved connection is rechecked on use. Disconnecting stops local tracking and keeps the CLI session and submitted jobs intact.
2. For a character, select a single clean Soul 2.0 portrait, then a separate 2K Nano Banana 3 flat lay. A character sheet uses Nano Banana 3 at 4K with the selected identity and wardrobe in one three-panel image. Codex proposes the prompt, settings and ordered references. For voice, select a preset. For images, select 1–4 variants. The initial estimate uses sample text and no local files.
3. Review the total and the listed materials. **Generează** authorizes both the transfer and the displayed ceiling. Each distinct asset uploads once for the group. The worker rechecks the account, workspace and price with the actual inputs. A higher total requires a fresh decision before the first submission. During a group, a higher unit price or an uncertain receipt stops further submissions. Higgsfield controls final billing.
4. Results appear below the reply. The worker resumes tracking known receipts after restart and retries interrupted reads. If there is no receipt, check the operation in Higgsfield before making a new request. GSD never automatically repeats an upload or submission. Changing a stage cannot cancel an external job.
5. Click an image in Brief or **Etape** to choose it. Click another to switch, or use **Deselectează** to clear the choice. This also works for images approved in older projects. Dependent stages show **De revizuit**. All alternatives stay available and nothing regenerates automatically. A clip already sent to Editing Room stays in place.
6. To enlarge an image without choosing it, use the expand button in the upper right of the Brief thumbnail. Enter a name such as **suzi**, choose **Salvează numele** and type **@** in either room to pick it again. A request such as “Character sheet @suzi” refers to the same image. Name an outfit too and request **Character sheet @suzi cu @outfit1**.

## Check the build

Run these checks in a logged-in Mac session. The last command requires the local bundle above. The Electron tests use a temporary profile, synthetic clips, the real worker, [simulated Codex](test/fake-codex.cjs) and a [simulated Higgsfield CLI](test/fake-higgsfield.cjs). No sign-in or model use is required. Set `GSD_TEST_BLENDER=1` on either Electron test command to include a local one-second Blender render.

```sh
npm --prefix desktop test
HF_HUB_OFFLINE=1 engine/.venv/bin/python -B -m unittest -v engine.test_desktop engine.test_project_library engine.test_higgsfield
(cd desktop && GSD_TEST_BUNDLE=1 node --test test/*.test.mjs)
```
