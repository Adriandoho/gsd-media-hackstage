# Judging build · verification

This repository is a standalone source snapshot for HackStage 2026. Its default browser mode is local examples. The [judging build](../web/build-jury.mjs) selects the examples adapter explicitly and disables automatic environment file and public folder discovery. The application and demo use the same React shell. The public demo does not need accounts, a Python server or private media.

## Reproduce the checks

Use Node.js 22.12 or newer, npm and Chrome. For the native and engine tests, prepare [the Python environment and local tools](../engine/README.md) on macOS first. The desktop suite also requires a graphical session. The Blender test needs Blender installed.

```sh
npm --prefix web ci
npm --prefix desktop ci
npm --prefix web test
npm --prefix web run build:jury
node web/verify-jury.mjs
HF_HUB_OFFLINE=1 engine/.venv/bin/python -B -m unittest discover -s engine -t .
HF_HUB_OFFLINE=1 GSD_TEST_BLENDER=1 npm --prefix desktop test
```

The local browser check uses request interception to serve the compiled files with their response headers. To check the hosted release instead, run `node web/verify-jury.mjs --live`. Both paths use the synthetic FREQ project.

## Checked on 13 December 2026

- TypeScript and 237 web tests. The public source produced the same static files as the deployed judging build.
- 164 Python tests on temporary projects and 19 Electron tests with simulated providers, including local Blender rendering and approved export.
- Chrome at 1280 × 720, 1440 × 900, 390 × 844 and 320 × 640. Checks include shot selection, playback, comparison, simulated approval and export, reload, network filters, topology, navigation and response headers.
- [Ten network results](network/README.md#teste) recorded by Răzvan inside Cisco Packet Tracer. The web page displays these observations without contacting any simulated hosts.

The narrow screen checks use Chrome viewports. No physical phone, live paid generation or failover on production networking equipment was part of these tests. The FREQ approval and export are demonstrations. Actual video export runs in the local app.
