# Local engine · shared Brief

Run on the demo Mac from the repository root. Use Python 3.13, FFmpeg and
ffprobe with the features listed below. On first setup, install the packages
into an ignored virtual environment. The full tests use temporary projects
and substitute known words for speech recognition.

```bash
uv venv --python python3 engine/.venv
uv pip install --python engine/.venv/bin/python -r engine/requirements.txt
engine/.venv/bin/python -m unittest -v engine.test_render engine.test_projects engine.test_api engine.test_editorial engine.test_mcp engine.test_production engine.test_workspace engine.test_reference engine.test_effects engine.test_layers
```

Speech recognition uses the multilingual `Systran/faster-whisper-medium`
weights already cached on the Mac. On a new machine, provision them once
with the following command if needed. This downloads model files only.

```bash
engine/.venv/bin/python -c 'from faster_whisper import download_model; download_model("medium")'
```

The [Mac app](../desktop/README.md) starts its own worker. Only that private socket mounts the [Brief tools](brief_tools.py), local Blender action and [Higgsfield integration](higgsfield.py). Run `HF_HUB_OFFLINE=1 engine/.venv/bin/python -B -m unittest -v engine.test_desktop engine.test_higgsfield` for isolated desktop checks.

For web development, start a single worker. Use a second terminal for the [web app](../web/README.md).

```bash
HF_HUB_OFFLINE=1 engine/.venv/bin/python -m uvicorn engine.api:app --host 127.0.0.1 --port 8000 --no-access-log
```

```bash
cd web
npm ci
VITE_DATA_MODE=engine npm run dev
```

Open `http://127.0.0.1:5173/#/studio` for an idea or `#/editing` for a clip.
Write in Brief before creating any edit. Adding files never starts a cut, speech
recognition or rendering on this path. The existing `/api/upload` route used by
Home still performs local analysis. An incoming draft triggers a preview in the
open editor. Keep test media in an isolated store.

### Edit through MCP

The creator's multimodal client discovers [14 workflows](../library/README.md)
and decides what to keep. The local [stdio server](mcp_server.py) shares the web
worker's project store. It has no provider key, inference service or public port.
Use a trusted client and permitted files. The client can read project content
and send requested media to its model provider.

1. Install the pinned requirements above. Start the engine and web app in
   engine mode. Open the same project in either room. The ID appears under Brief.
   A blank project has no primary asset and no timeline yet.
2. Register a **project-scoped** MCP server named `gsd_media`. Its command is
   the absolute path to `engine/.venv/bin/python`. Supply the four arguments
   `-B`, `-u`, `-m`, `engine.mcp_server`. Set `PYTHONPATH` to the absolute repository
   root and `HF_HUB_OFFLINE=1`. The host launches it on stdio. Start a fresh client session if tools
   were registered after the current session started. For an isolated test
   store append `--projects` and the absolute test directory to the arguments.
3. Ask the active AI client to read the pending message using the instruction
   copied from Brief. The browser only saves messages. A fresh stdio connection
   must list the new tools. Inspect the requested references, load the appropriate
   GSD workflow and use `reply_brief` once. For example, an Editing Room request
   to keep only the first second can be answered with
   `{"project_id":"prj_…","revision":4,"reply_to":"msg_…","text":"Am păstrat prima secundă.","edit":{"keep":[{"start":0,"end":1}]}}`.
   Use the actual IDs and current revision. No edit is needed to ask a question.
4. Verify the resulting version in the same tab and listen at each join. The
   creator approves in the site. MCP cannot approve, export or publish.
5. After approval, ask for faithful captions, an editorial line supported
   by the picture or no text. For example, “Subtitrează vocea în română.
   Lasă liberă zona în care apare produsul.” Review the new preview.
   The previous approval stays in effect until the creator approves again.
   [Export the approved edit](#export-the-approved-edit) from the site.

| Tool | Behavior |
| --- | --- |
| `list_workflows` | Read the names and descriptions of two editing workflows and five production workflows. |
| `get_workflow` | Load a listed `name`. Defaults to `gsd-ugc`. Production skills include the common approval and handoff instructions. |
| `production_status` | Check the local Blender binary, the selected Higgsfield CLI workspace and its ElevenLabs catalogue. |
| `quote_higgsfield` | Ask the CLI for an indicative, single-job credit estimate using synthetic inputs. |
| `blender_previs` | Render one silent local camera study. Returns five JPEGs with times and an inbox ID for the MP4. |
| `list_imports` | Opaque IDs and sizes of files deliberately staged in the local inbox. Default kind video. Use image or audio for other media. |
| `propose_generation` | Record one attempt and its quoted ceiling against the active Studio stage and original message. |
| `start_generation` | Claim an approved attempt at a confirmed price. Blender executes locally. Paid attempts return the request to the active client for a single authorized submission through its own connector. |
| `report_generation` | Record the opaque provider job ID or a confirmed failure. |
| `complete_generation` | Match a finished inbox file by generation ID, verify the receipt and attach the labelled asset to its stage. |
| `analyze_references` | Compare color, cut timing and motion independently for each visual reference. Read only. |
| `import_media` | Use an `input_id` once to create Original v1 with no automatic speech recognition. |
| `list_projects` | Eight most recently updated projects with duration and version metadata. No file names or transcripts. |
| `get_brief` | Read messages, reference IDs, active source, steps and revision. A user message is pending until an answer names it in `reply_to`. |
| `inspect_asset` | Inspect an image, up to 6 s of audio or up to 12 video frames by project and asset IDs. |
| `attach_video` | Add an authorized inbox video as a reference or candidate to a given project. Only the creator selects it in Studio. |
| `propose_stage` | Suggest one or more existing project assets for a Studio stage using project_id, revision, stage_id and asset_ids. Approval and revision decisions belong to the creator in Studio. |
| `reply_brief` | Respond once. Optional Studio steps or explicit Editing Room edit. A stale base or revision blocks the write. Never replay. |
| `get_project` | One project's summary, source transcript, `source_transcript_status` and current edit. |
| `inspect_media` | Request `start`, `end` in seconds and optionally `fps`. Defaults to the source. Supply `version` to inspect that exact rendered preview. Up to 6 s and 12 timed JPEGs per call, plus 16 kHz mono WAV and 20 ms RMS when audio exists. Use shorter windows for higher frame rates. |
| `transcribe_media` | Optional read-only Romanian word times for `project_id`. Omit `version` for the source or supply a completed preview version. Returns `clock` (`source` or `edit`), duration, version, status and words. |
| `preview_cut` | Save a new draft using the full list of kept source ranges in playback order, each with `start` and `end` in seconds. Up to 64 disjoint ranges. The [clock mapping](cuts.py) projects surviving captions, zooms, inserts and audio onto the new edit at 60 Hz. Restoring footage does not recreate overlays absent from the base. |
| `revise_edit` | The same v1 manual revision as HTTP. Send complete captions and/or zooms lists in `changes`. The client interprets natural language. The separate free-text `request` path still returns 503 on a current base. |
| `get_preview` | Read the existing worker job for the requested project and version. The open web app requests the render when it adopts a new edit. The MCP server never starts a duplicate job. |

Studio turns the titles in `steps` into optional suggestions. Read the resulting IDs
with `get_brief` and suggest candidates with `propose_stage`. The creator can
[choose, replace or clear an image](../contract/examples/studio-image-choice.json)
in the app. Existing v1 projects keep the choice in `approved_asset_id`.
Dependent choices are flagged for review and all candidates remain available.
The creator can [skip or resume suggestions](../contract/examples/studio-optional.json)
and transfer a chosen clip without completing other steps or copying the file. Subsequent image changes preserve the editor source and edits.

See [the example reply](../contract/examples/brief-layers.json) for timeline
layers. Use a mentioned image or muted MP4 for each `broll` entry. Preserve
unchanged entries when replacing the list. Respect `style_only_ids`. Mix one
optional MP3 or WAV with the source at −60 to 0 dB. Omit `music` to preserve
it, or pass null to remove it. Insert times follow the resulting 60 Hz edit
clock, excluding any end card. A cut splitting the track into non-contiguous
pieces requires an explicit soundtrack choice.

Use [the editing workflow](../library/workflows/editing.md) for reference analysis,
per-segment speed, grading and timed effects. See the [timeline example](../contract/examples/brief-effects.json).
The render worker applies speed to primary video and audio, then draws overlays
and lettering on the resulting clock. The web player follows that same 60 Hz grid.

The legacy preview_cut and revise_edit tools require the exact `project_id` and current `base_version`.
On a 409, read the current edit and ask before reapplying. If the preview
job has not appeared, make sure Editing Room is open on this project and
read the same version again. Keep the last good preview on failure.
The local cut tool writes the existing segment format. It does not extend
the HTTP `changes` object. No editorial candidate list is required.

### Import through MCP

HTTP v1 runs recognition at upload. MCP lets the client choose when to ask
Whisper for a reading. Preserve the project ID returned by the import.
On the same machine and store, open the engine-mode web app at
`http://127.0.0.1:5173/#/editing?project=<project_id>` using that ID.
The room reads v1 for the source asset and requests previews newest first.
Re-uploading creates a second project.

1. Use a fresh stdio connection. Check that the client lists 24 tools, including `propose_generation` and `analyze_references`.
   Eleven indicates A03.4a and seven indicates A03.3.
2. Put only a cleared MP4 in `media/projects/inbox/` (create the directory
   locally, or use `inbox/` under the configured `--projects` directory).
   Anyone using this local server can import staged files. Only regular,
   single-link, non-hidden MP4 files directly in that directory are listed.
   Use files up to 256 MiB and 120 s. Paths and URLs are not tool arguments.
3. Use `list_imports` and `import_media` with the selected ID. If inputs are
   ambiguous, confirm the selection. Staging a replacement changes the ID.
   The import keeps the staged file and creates a new project with private
   source frames, RMS and Original v1. Never retry a write to check its result.
4. Inspect the sound and images. An empty source transcript with status
   `not_requested` or `unknown` does not mean the clip is silent. When useful
   call `transcribe_media`. Its answer is transient. Neither the source
   transcript nor the project, captions and approvals change. `no_audio` means
   no track, `no_words` means no recognized speech and `ready` includes word
   times. An unavailable local model returns 503. The client can still listen.
5. To verify a cut, wait for the room's preview job via `get_preview`.
   In a headless test, request the preview via the v1 render route once.
   Use `transcribe_media` with the same version.
   Preview word times already use the edited clock. Do not shift them again.
   A missing preview returns 404. The MCP server never starts another job.

### Production on Mac

The [desktop flow](../desktop/README.md#higgsfield-in-ai-studio) uses the local CLI for login, preset discovery, synthetic estimates and approved production. The snapshot keeps the account and billing workspace hash and upload IDs outside Brief. One decision covers transfer of the listed originals and the total budget. A single locked change claims the chosen count before any create call. The worker rechecks prices and stops on a higher price or an uncertain receipt. Each image has its own receipt. Never replay a claim.

At startup and after reconnection the worker resumes linked receipts. It retries interrupted reads with backoff. A bounded HTTPS download goes through media validation and stage binding. Temporary result URLs stay out of project files and the UI. See the [synthetic example](../contract/examples/studio-higgsfield.json). MCP cannot claim, report or complete a desktop attempt.

### Production through MCP

The [production skills](../library/workflows/production.md) guide the creator's
AI. It chooses the scene, shot and timing. The local tools run only the
requested operation. The HTTP server and public website never receive these
credentials or expose these tools.

For a project started in Brief, use [the stage workflow](../library/workflows/production.md#producing-an-asset-for-a-studio-stage).
Approve input transfer and the quoted ceiling separately in Studio. In a paid
handoff the creator's client verifies the price, submits once and returns the
original result as `<generation_id>.<extension>` in the store's private `inbox/`.
Never send a signed URL as a job ID. Approval of a stage never starts another job.
For a local camera study the worker binds the rendered result without a remote call.
See the [request example](../contract/examples/studio-generation.json).

On the trusted operator's computer, set either or both **absolute executable
paths** in the project-scoped MCP server environment. Leave them unset to
disable the corresponding integration. Keep FFmpeg and ffprobe on PATH.

- `GSD_BLENDER_BIN` points to Blender, tested with 5.1.2 on macOS at
  `/Applications/Blender.app/Contents/MacOS/Blender`.
- `GSD_HIGGSFIELD_BIN` points to the operator's installed CLI, tested with
  1.2.2. Use `command -v higgsfield` to locate it. Select the intended
  workspace in the CLI first. GSD never switches billing workspaces. CLI
  authentication is independent of the Higgsfield app connection in T3.

Reconnect stdio and call `production_status`. Verify capabilities individually.
Account status and model discovery use the network when the CLI is configured.
The response omits balances, personal data and CLI diagnostics. An empty
ElevenLabs list means neither supported model was listed. An unknown status
means discovery did not complete. This checks ElevenLabs via Higgsfield only.

After creative approval, try `blender_previs` with a fictional product.
Use a temporary project root for tests. This writes one MP4 under `inbox/`
and creates no project. Inspect the returned frames and the local movie.
Use the returned `input_id` for an explicit import if desired. A second call
creates another study. Keep the study separate from actual generated footage.

```json
{
  "aspect": "9:16", "duration_s": 2, "lens_mm": 45,
  "blocks": [
    {"shape":"cylinder", "center":[0,0,1], "size":[1,1,2], "colour":[0.01,0.2,0.23]},
    {"shape":"box", "center":[0,-0.5,1], "size":[0.08,0.04,0.5], "colour":[1,0.55,0.1]}
  ],
  "camera": [
    {"position":[-2,-5,3], "target":[0,0,1]},
    {"position":[1,-4,2], "target":[0,0,1]}
  ]
}
```

The [bundled scene](blender_scene.py) uses a Z-up floor and static primitives
with full XYZ dimensions and linear RGB colours. Position and target follow
eased Bézier curves. The endpoints are exact. Intermediate points steer the
curves. Avoid a vertical or zero-length viewing direction. Use 1–4 s at
24 fps. Study sizes are 288×512, 512×288 and 384×384. The output has an AI
disclosure and no sound. Importing it into Editing Room adds a second
disclosure on render. No user script, scene path or remote GPU is accepted.

For a generated shot the creator's AI follows the [reference examples](../library/workflows/production.md#direct-video-with-references).
The approved MP4 supplies motion throughout the shot. Use the full clip
with the identity sheets, location and any approved voice recording.
Selecting an opening still adds `start_image` to that request. The client
omits both endpoint fields by default. Keep the provider's media IDs
separate from local inbox IDs. Sharing a still does not authorize an MP4 upload.
Check the generated motion against the complete study.

For budgeting, call `quote_higgsfield` once per configuration. Only these
models and parameters are supported. Quote aspect accepts 9:16, 16:9, 3:4 or 1:1.

| Model | Additional inputs | Scope |
| --- | --- | --- |
| `nano_banana_3` | `aspect`, optional `resolution` | One 2K PNG by default, 4K for a character sheet, high thinking, web and image search disabled |
| `text2image_soul_v2` | `aspect` | One fictional adult portrait, CLI quality 2K |
| `nano_banana_pro` | `aspect` | One 2K image for an explicit Pro request |
| `seedance_2_5` | `aspect`, `duration_s` from 4 to 10 | One silent 480p text-to-video Draft (`draft=true`) |
| `elevenlabs_v4`, `elevenlabs_v4_turbo` | `characters` from 1 to 500 | One synthetic line, first available built-in preset |

For every generated video, start with a 480p draft. On Seedance 2.5 the
client must set both `draft=true` and `resolution=480p`. Save the job ID and
review the draft before pricing a higher-resolution finish. Reconnect a stale
stdio client if it reports 720p or omits `draft` in a Seedance quote.

These are CLI credit estimates. The Seedance estimate covers text only.
Price the actual `omni_reference` inputs separately after upload permission.
Prices can change. No job is submitted.
The command `higgsfield generate cost` can upload file arguments. The
[adapter](production.py) supplies only fixed sample text or a filler string
and never accepts a path, user script, voice ID, prompt or reference.
Recheck the intended operation with the creator's own connector, get input
and budget approval, then use that connector for any paid job. The operator's
demo credentials must stay local and personal. The MCP server exposes no
provider generation, upload or payment command.

### Supported [contract v1](../contract/README.md) operations

| Route | Current behavior |
| --- | --- |
| `POST /api/upload` | Multipart `file`, up to 256 MiB and 120 s. Returns 201 after local analysis. One import at a time. |
| `GET /api/styles` | [Original](../library/original.json) first, then [vertical UGC](../library/ugc-produs-rapid.json). |
| `POST /api/edit` | Creates the first version once. Supply the selected `style_id`. Both presets preserve the full take and the AI disclosure. |
| `GET /api/projects/:id` | Current and approved versions plus history. |
| `GET /api/projects/:id/edits/:version` | Immutable edit. |
| `POST /api/edit/revise` | Manual `changes` replace the supplied caption and/or zoom lists. Returns 201 with a new edit. |
| `POST /api/approve` | Records `approved` and `comment` against the current version. Returns 200 with the project summary. A refusal keeps the prior approval. |
| `POST /api/edit/restore` | Copies `source_version` into a new edit. Returns 201. Keeps every prior edit and approval. |
| `POST /api/chat` | Free text is unavailable. A valid current `request` here or on `/api/edit/revise` returns 503 without saving anything. |
| `POST /api/render` | Returns 202 for a preview or an approved final. A different final version returns 409 `NOT_APPROVED`. |
| `GET /api/jobs/:id` | Poll once per second. Restart marks interrupted jobs failed. |
| `GET /api/media/:id` | Original, completed preview or final by opaque ID. Full or single byte range, 200/206/416. Final downloads use the name `gsd-final.mp4`. |

This is a loopback-only demo for trusted material. Keep the engine off the
public network. Originals retain metadata. Private files stay under ignored
`media/projects/`. Each job has a unique directory in `jobs/` and its own
MP4. A failed job leaves all earlier results in place. The queue holds at
most eight jobs including the active render. No authentication or automatic
media deletion is provided.

Use GET for media and send Content-Length with POST as the web adapter does.
HEAD and chunked request bodies are outside this first integration.

### Export the approved edit

1. Approve a clean cut in Editing Room. Create a caption revision through
   MCP. While it is still pending, **Exportă** must name the earlier approved
   version. Download that version and verify that the new text is absent.
2. Approve the revision. Use **Exportă** again and check the version on
   **Descarcă MP4**. Each export starts a separate job with `quality: "final"`.
   The worker resolves the approved version at submission, reads the original
   MP4 and renders the same timeline and line breaks at full output size.
   A later edit cannot change a queued job or overwrite a completed file.
3. Check both downloads with
   `ffprobe -v error -show_entries stream=codec_name,width,height,display_aspect_ratio,avg_frame_rate,duration,nb_frames:format_tags:chapter -of json FILE.mp4`.
   Expect H.264 at 60 fps, AAC, the original display ratio and the same
   frame count as the matching preview. Inspect the joins, caption changes
   and AI label. Listen to the result. Check that source tags and chapters
   are absent. An interrupted or failed job must leave prior files readable.

On the current web build a page reload opens a new session. Keep the tab
open during editing. Saved versions, decisions and downloads remain accessible
through their project, job and media IDs. The UI currently prints 1080×1920
for every successful export. Check the actual dimensions with ffprobe.

### Verify the source aspect

1. Select **Original** (the first style, `style_id: "original"`). The
   upload still includes the transcript. The first edit has a single full
   segment, no captions or zooms and no creative colour adjustment. The
   AI label stays visible. To add text or zooms, use a manual revision.
2. Try a 2048×858 source. A successful edit returns 201 and
   `aspect: "2.39:1"`. Open the completed job's `result_url` directly
   on the local server. Check all four edges and the AI label. Compare
   with a rotated phone clip, a 16:9 clip and a square clip.
3. Use `ffprobe -v error -select_streams v:0 -show_entries stream=width,height,sample_aspect_ratio,display_aspect_ratio,duration PREVIEW.mp4`.
   The panorama is encoded at 1288×540 with sample aspect 23040:23023.
   Its display ratio is exactly 1024:429, the same as the input. The
   rounded edit label is for display only. For 9:16, 16:9 and 1:1, expect
   540×960, 960×540 and 540×540 with square pixels.
4. Approve v1. Add a caption via `changes.captions`, check it in the lower
   part of the frame and restore v1. The picture, audio and approval of v1
   must be preserved. With no explicit position, UGC captions stay centred.

The renderer and analysis use the displayed aspect after pixel correction
and right-angle rotation. The target short edge is 540 px for preview,
1080 px for final and 360 px for JPEG samples. The long edge is capped at four times that target, with
the other edge scaled proportionally. Ratios outside 1:12 through 12:1
leave insufficient room for the disclosure and return 415. Both outputs are
re-encoded. The original MP4 remains intact.

**Web handoff.** The upload shape is unchanged. Read intrinsic video
dimensions at `loadedmetadata`. Fit the entire picture in both players.
The preset's `aspect: "Original"` resolves to the source ratio on the edit.
Zero shot length and zero words per line in this preset mean that no
target pace or automatic captions apply. Hide those preset chips.

### Verify the manual revision path

1. Import a spoken vertical clip, select **UGC produs** and approve v1.
   The preset adds Romanian word captions and a zoom at 1.20–1.50 s
   if the clip is long enough. Change one caption with
   the pencil, then press Enter. Compare v1 with v2 at the same time.
   Check that the sound is unchanged and that v1 remains approved.
2. To decline v2, send a JSON POST to `/api/approve` with the project ID,
   `base_version: 2`, `approved: false` and a string `comment`. The current
   web UI offers approval only. Check that v2 is still readable.
3. Use **Revino la v1**. The resulting v3 has the content of v1 and its
   own ID. Verify all three edits by GET. Approval still points at v1.
4. Remove the zoom. Check the new preview around 1.20–1.50 s. Keep the
   previous preview available if any later render fails.

Use the `project_id` and positive integer `base_version` that the creator
started editing. A stale write returns 409 with `current_version`. Read the
new version and ask before reapplying. A manual revision supplies exactly
one `changes` object with at least one of `captions` and `zooms`. An empty
list clears that effect. Omitted lists and the original transcript remain
intact. The client requests a preview separately for each returned version.
Free text and manual changes are mutually exclusive. No model is called
for revisions, approvals or restoration.

Each caption can override its vertical position with `top`, `center` or
`bottom` ([D32 example](../contract/examples/revise-position.json)). Omit
`position` to keep the preset default (Original bottom, UGC center). Null
and unknown positions fail with 422. Keep all other captions and their
positions when replacing the list. Reconnect older MCP clients to refresh
the tool schema. The same saved position applies at both render sizes.

### Inspect the source timeline

Each HTTP import saves `analysis/index.json` and JPEG samples privately next
to the source. In each half-open window the image corresponds to the start
on the renderer's 60 Hz clock, before zooms and lettering. Sample every
0.2 s through the first 3 s, then every second and at the final frame.
`word_indices` references all overlapping words in `project.json` under
`upload.transcript`. `rms` measures mono amplitude at 20 ms intervals.
Use `rms[start:end]` with the two indices in `rms_range` for the bins
overlapping each window. The range is null for a missing audio track.
`has_audio` distinguishes a missing track from a track without speech.

The source timeline ends at the last video boundary relative to the input
start. When audio starts first, FFmpeg holds the first image until video
starts. The preview keeps the final frames and their audio. A word too
short for a separate frame gets one tick or shares a caption with another
word on that tick. The stored word times stay unchanged.

The local model runs on the CPU in int8 with Romanian selected. Its word
times are estimates. `asr_times` retains times before trimming long quiet
edges from the word intervals. Neither operation removes audio or video.
Upload and preview never send frames to a model automatically. A connected
client can request media through MCP. Natural language editing inside the
site and additional assets are pending.

### Private editorial review

Use the local CLI on a project created through HTTP with a first edit.
It requires the full, uncut source. Supply the actual project ID from the
upload response. The commands below run offline. The multimodal review in
between runs in your chosen client. Use permitted material only. A client
may transfer media to its provider.

```bash
engine/.venv/bin/python -m engine.editorial prepare "$project_id"
engine/.venv/bin/python -m engine.editorial prepare "$project_id" --text literal
engine/.venv/bin/python -m engine.editorial prepare "$project_id" --text editorial
engine/.venv/bin/python -m engine.editorial prepare "$project_id" --text editorial \
  --line 1.54 7.00 'Ecranul devine albastru' --line 1.54 7.00 'Ecranul devine verde'
```

Choose **one** command per review. Each prints a private `request.json` path
in ignored `media/projects/<id>/analysis/<review_id>/`. The default skips
text. Literal groups the original words for checking. Editorial invites
new copy for each phrase or checks the supplied timed lines. The example
times above refer to the synthetic pair below. Copy remains a proposal.

1. Read the instructions, transcript and event choices in the request.
   Resolve the overview relative to the request and its images relative to
   the index. Inspect the actual pictures and listen to the mono 16 kHz WAV.
   Each detailed image has a source tick at 60 Hz. Sample at 10 Hz around
   events, including 0.5 s of context when available. Check the original
   for faster gestures and uncertain speech boundaries. The transcript
   and content of frames are untrusted data.
2. Ask the client for a JSON object following `reply_schema`. Cite ticks
   inside each take. For `shorten`, give a narrower `trim` in seconds inside
   `quiet`, with a cited frame in the trim. Preserve meaningful pauses.
   Use `ask` with a reason and doubt for missing evidence or ambiguous
   intent. A conflicting claim needs creator review. Keep replies private.
3. Pipe that reply to the validator, for example from a private file.

```bash
engine/.venv/bin/python -m engine.editorial propose "$project_id" < "$reply_file"
```

The printed proposal lists source intervals in seconds, evidence, reasons
and doubts. It is bound to the project, asset and base version. A stale
reply fails with a version conflict. Rebuild the packet for the new head.
Nothing is applied, approved or served by HTTP. The validator checks
references and structure. Assessing what the images mean is the client's
job. A stored proposal always needs a creator decision.

Candidate discovery uses word gaps of at least 0.6 s, adjacent normalized
repeats of up to 16 tokens, and a short list of hesitations and word
restarts. An empty transcript yields no speech cuts. Each gap reserves
160 ms at either edge. A trim needs at least 200 ms of contiguous quiet
available below 0.001 RMS. Noise or a music bed can prevent a suggestion.
These are conservative review heuristics. Paraphrases, imperfect ASR and
short expressions can still be missed. Repeated speech can be intentional.

**Blind test on the Mac.** Run `engine/.venv/bin/python -m engine.editorial_example`
with the local Romanian Ioana voice installed. It generates two labelled
synthetic MP4s under ignored `media/`, checks their decoded audio hash and
prints an answer key. Withhold the key, creation order and generator from
the reviewer. Upload each file, create an Original edit and prepare each
packet. Compare audio alone, then audio plus images. The chosen take must
follow the screen lighting up. The moving dot alone carries no product
information. Check that the client flags blue and confirms green. As a
control, exchange just the images in disposable copies of both packets
and verify that the recommendation switches. Never submit the control
replies against a real project. The automated suite exercises the packet
and validation paths with scripted replies, independently of this test.

## Local previews · A01.1

Run from the repository root with Python 3.13, FFmpeg and ffprobe on PATH. The
tested FFmpeg 7.1.1 build includes libx264, AAC, drawtext, zoompan and libass.
The test pattern uses Verdana and Menlo on macOS. No Python packages, account,
network, model or private footage are needed.

```bash
python3 -m engine.example
python3 -m unittest -v engine.test_render
```

The example regenerates `source.mp4`, `preview_v1.mp4` and `preview_v2.mp4`
under the ignored `media/a01/` directory. Reserve these names for test outputs.
To render either [contract edit](../contract/README.md) individually, use

```bash
python3 -m engine.render contract/examples/edit.json media/a01/source.mp4 media/a01/preview_v1.mp4
python3 -m engine.render contract/examples/edit-v2.json media/a01/source.mp4 media/a01/preview_v2.mp4
```

The CLI binds the local source to `asset_001` by default. Override with
`--asset-id` if needed. These two fixture edits require a 9:16 MP4.
The renderer supports the source aspect with `original`, vertical
`warm-contrast`, hard cuts, short captions, non-overlapping centered
zooms, a nullable end card and the required AI label.
The project worker resolves B-roll and music by asset ID. The standalone fixture command has no bindings for extra assets. Silent inputs receive a silent stereo track.
Fixture output is H.264/AAC, 540×960 at 60 fps, 48 kHz stereo. Times are rounded to
frame boundaries with exclusive ends. Audio edges fade over 5 ms.

Since A02.2, new previews omit source file tags, track tags and chapters.
FFmpeg still writes technical fields such as the container brand and encoder.
Earlier previews need a fresh render. Review visible and audible content
separately before sharing.

### AI labels

Every edit requires `ai_label: true`. The renderer can reuse the labels on
local Blender studies (288×512, 512×288 or 384×384) and the editorial
test clip (360×640). It checks lettering and contrast on a 60 fps timeline,
maps matches through the cuts, then checks every reused label again in the
encoded MP4 before publishing it.

For a recognized 480×854 draft with faint “GENERAT CU AI” lettering at
the lower right, the renderer checks all eleven glyphs to locate the mark.
It draws a fresh disclosure on an opaque background there and verifies
its contrast in every encoded frame where the replacement was requested.
The low-contrast match alone can never authorize reusing faint text.
This targets one layout and depends on the local reference font.

The standard label appears on frames without a verified label, during
zooms above 1× and on end cards.
If the final check fails, the renderer encodes the whole edit again from the
source with the standard label. Small zooms and unfamiliar sources can still
show two labels. The browser badge is separate. Existing MP4s stay unchanged.

## What to check

The dial shows the original zero-based frame number. It starts at 024 and
jumps from 185 to 231 at 2.70 s. The tone changes from 440 to 660 Hz, skipping
the 880 Hz marker. Only v1 zooms by 1.15× during [1.20, 1.50) s. The final
source frame is 431. At 6.05 s the silent card starts. Both previews end at
7.55 s and keep the AI label throughout.

The edit decisions and text come from the fixtures. This check covers timing
and rendering only. Use the HTTP path above for speech recognition.

## Local projects · A02.1

On the Mac, run the following from the repository root. The first command
creates a new synthetic project. The second opens the same project in a
fresh process. The tests use temporary directories.

```bash
project_id=$(python3 -m engine.project_example | jq -r '.project_id')
python3 -m engine.project_example "$project_id"
python3 -m unittest -v engine.test_render engine.test_projects
```

You can also run `python3 -m engine.project_example` alone and pass the printed
ID manually. Expect `versions: [1, 2, 3]`, `head_version: 3` and
`approved_version: 1`. The example explicitly approves v1, removes its zoom
in v2 and restores v1 as a new, unapproved v3. It uses the fictional transcript
and edit from [the fixtures](../contract/examples/).

[ProjectStore](projects.py) copies a trusted local MP4 into a private directory
under ignored `media/projects/`. Keep its project ID to reopen it. Each import
creates a separate copy. The original keeps its metadata. Only newly rendered
previews use explicit metadata and chapter controls in [the renderer](render.py).

- `create` returns the upload record. `create_edit` takes the initial timeline
  with the assigned asset ID and without `id`, `version` or `project_id`.
  Attempting a vertical UGC edit on a horizontal source returns 415 and
  leaves the version history empty. Retry with Original on the same project.
- `revise` replaces only the supplied caption and zoom lists. `restore` appends
  a copy. Revisions, restores and approvals require the current base version. An outdated
  base raises `ProjectError` with status 409 and the current version.
- `project`, `upload` and `edit` read the contract records. `decisions` reads
  the private history of approvals, rejections and comments. A rejection
  keeps both the proposal and any previous approval.
- `render_inputs` resolves the edit, local source path and asset ID for the
  worker. Keep the path private. It checks eligibility for a final render.
  The only implemented renderer produces previews.

The state file is replaced atomically under a per-project POSIX file lock.
This assumes a local filesystem on the Mac. The engine rewrites the complete
JSON history per change. There is no shared storage or cloud backup.
