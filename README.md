# SatGPT

**English** | [简体中文](README.zh-CN.md)

SatGPT is a remote sensing analysis application powered by Google Earth Engine (GEE). It combines an interactive map, static data layers, and an agent that can query datasets, run analyses, and present results as map layers and charts.

The application has two modes: **Static layers (Basic)** and **Intelligent analysis (Agent)**. Both share one persistent Mapbox map and the current view, while keeping their analysis state separate.

## Features

| Area | Capabilities |
| --- | --- |
| Basic analysis | Map exploration, flood-related layers, and grid selection. |
| Agent analysis | GEE dataset search, coverage and statistics queries, image previews, and interactive result layers through the DeepSeek Harness SDK and four bundled Skills. |
| Spatial context | Optional OSM road, building, and POI queries, flood exposure analysis, reusable indexed GeoJSON results, and location geocoding. |
| Conversations | Streamed answers, an ordered run timeline, saved conversation history, switching during a run, and stopping running or queued tasks. |
| Result layers | Per-conversation layer isolation, thumbnails, observation dates, sources, legends, visibility controls, location, and removal. |
| Charts | Interactive ECharts charts rendered after a response finishes, with configuration copying and PNG export. |
| Shared workspace | A full-size map across mode switches, resizable floating panels, narrow-screen sheets, a scale bar, and map screenshots. |

Grid selection resolves the clicked feature's `FID` against the original GeoJSON. The displayed selection and analysis request use the same complete geometry, independently of map zoom and tile clipping.

## Architecture

| Component | Technology and role |
| --- | --- |
| `frontend/` | React, Vite, Mapbox GL JS, Streamdown, and ECharts; shared map and Basic/Agent interfaces. |
| `basic/` | Basic Python module for analysis and question answering, integrated into the unified API. |
| `harness/` | Python FastAPI backend, shared DeepSeek Harness runtime, durable task queue, GEE/OSM/geocoding tools and workers, and server-sent events (SSE). |
| `scripts/` | Windows setup and startup scripts, plus Docker Compose deployment. |

The backend installs the bundled `flood-extent`, `flood-exposure`, `sentinel2-latest`, and `rainfall-analysis` Skills. Agent tasks enter a durable task queue and run up to the configured execution-slot limit; switching conversations leaves the original task running in the background and saves its results to the original conversation.

## Prerequisites

- **Python 3.12**. Check that `python --version` reports 3.12.
- **Node.js 22.12 or later** and npm. The setup script also accepts the supported Node.js 20.19+ release line.
- A Mapbox browser public token with access to the configured map style.
- A model API key for the selected Agent provider.
- A Google Cloud project registered for Earth Engine with the Earth Engine API enabled, and **service account JSON credentials** authorized to access the project and required GEE data.

Run the Windows commands below from PowerShell in the repository root.

## Quick start

### 1. Clone the release branch

```powershell
git clone --branch pro2.0 --single-branch https://github.com/BarberHu/SatGPT-app.git
cd SatGPT-app
```

### 2. Create the configuration file

```powershell
Copy-Item .env.example .env
```

Place the service account JSON at `.private-key.json` in the repository root, or set `GOOGLE_APPLICATION_CREDENTIALS` to its absolute path. Complete the root `.env` before starting the application.

### 3. Configure credentials and models

Set the shared GEE and map configuration, then configure the Agent model:

```dotenv
GOOGLE_APPLICATION_CREDENTIALS=.private-key.json
GEE_PROJECT_ID=your-google-cloud-project-id

REACT_APP_MAPBOX_ACCESS_TOKEN=your-mapbox-public-token
REACT_APP_MAPBOX_STYLE_URL=mapbox://styles/unuinweh/clsmw8jm201f201ql5wdgcifp

DSH_PROVIDER=deepseek-official
DSH_MODEL=deepseek-v4-flash
DEEPSEEK_API_KEY=your-deepseek-key
```

The model names above match the repository defaults. Confirm that the selected provider supports your chosen model. To use AIHubMix for the Agent, replace the Agent settings with:

```dotenv
DSH_PROVIDER=aihubmix
DSH_MODEL=your-model-id
AIHUBMIX_API_KEY=your-aihubmix-key
AIHUBMIX_BASE_URL=https://aihubmix.com/v1
```

The backend requires only the selected Agent model provider's key; leave the unused provider's key empty. Use a browser public Mapbox token, not a secret token.

For optional reasoning, output-length, port, network, OSM, local snapshot, and geocoding settings, see [`.env.example`](.env.example). OSM tools are disabled by default; enabling `SATGPT_OSM_TOOLS` uses the configured Overpass endpoint, while road/building snapshots and a Nominatim-compatible geocoding endpoint remain optional.

### 4. Install, validate, and start

```powershell
.\scripts\windows\satgpt.bat setup
.\harness\.venv\Scripts\python.exe satgpt_config.py check
.\scripts\windows\satgpt.bat dev
```

Setup creates or reuses the single `harness/.venv/` environment from the single root `requirements.txt`, installs frontend dependencies, and copies the configuration template if `.env` does not exist. Development mode supports frontend hot updates. Configuration validation checks local settings; it does not prove successful model or GEE authentication.

Open **[http://127.0.0.1:3001/](http://127.0.0.1:3001/)**.

| Service | Default address |
| --- | --- |
| Vite development frontend | [http://127.0.0.1:3001](http://127.0.0.1:3001) |
| Development Basic + Harness API | [http://127.0.0.1:8001](http://127.0.0.1:8001) |
| Production gateway | [http://127.0.0.1:3000](http://127.0.0.1:3000) |
| Production Basic + Harness API | [http://127.0.0.1:8000](http://127.0.0.1:8000) |

The Windows `dev` launcher starts Vite on port `3001` and its own backend on `8001`, both on `127.0.0.1`. Open `http://127.0.0.1:3001/` for Harness sessions. Development sessions and the Harness runtime use `harness/state/dev-multiuser/`.

Use `.\scripts\windows\satgpt.bat dev --frontend-only` to start Vite when the development backend is already running on `8001`. Production uses gateway port `3000` and the `AGENT_PORT` setting (default `8000`). Keep `AGENT_WORKERS=1` for each backend and remove the legacy `HARNESS_PORT` and `HARNESS_HOST` settings. To stop a Windows service, press `Ctrl+C` in its service window.

## Using SatGPT

1. In **Static layers**, use the grid toggle on the right side of the map and click a grid cell to select it. Choose a preset and click **Load layer** to load data for the complete original cell.
2. Switch to **Intelligent analysis** to ask the Agent about the current map area or another explicitly named location. Follow the streamed answer and run timeline.
3. Use conversation history to open another chat or start a new one during a run. Returning to a running chat restores its task subscription. New tasks remain subject to the shared execution queue.
4. Use the square **Stop response** button to cancel a running or queued task. The task is recorded as **Stopped**, its runtime is closed when applicable, and you can send a follow-up. Stopping does not require text in the input or an available map.
5. Inspect result layer cards for thumbnails, observation dates, sources, and legends. Toggle visibility, inspect details, locate a layer, or remove it. Unknown dates are marked explicitly; a failed thumbnail does not prevent use of the interactive layer.
6. Request a chart when useful. Valid lowercase `echarts` JSON blocks render after the answer finishes; chart options remain available for copying, and charts can be exported as PNG. Invalid options show their source and an error. The development-only preview is available at [http://127.0.0.1:3001/?review=echarts](http://127.0.0.1:3001/?review=echarts).
7. Use the screenshot button to save the current shared map view once the map is ready.

Mode switches preserve the map and camera without reloading the basemap or automatically locating a result. Agent layers are isolated by conversation. The scale bar follows map movement and zoom, switching between meters and kilometers.

Drag the right edge of Layer library or chat to resize it, or focus the handle and use the arrow keys. Double-click or press Enter to restore the default width. The history button opens conversations in the same panel. On narrow screens, collapse the sheet to reveal Current layers. Panel changes preserve the map extent, including the area behind the panel.

The interface uses English, `en-US` dates and numbers, and `m` / `km` distances. Basemap labels prefer English where available and retain the original name otherwise. Basic summaries, Agent answers, layer names, and legends default to English, while explicit requests for another language are respected. Existing messages, layer metadata, and user input are not automatically translated. **Settings** is currently a placeholder and does not accept or store personal API keys.

## Configuration and local data

- The root `.env` is the single configuration entry point, and [`.env.example`](.env.example) is its template. Precedence is **process environment > root `.env` > application defaults**. Explicit empty values also take precedence and fail validation when required.
- Frontend environment files, mode-specific `.env.*` files, and configuration JSON from other projects are not read. Values do not expand `${VAR}`; use single quotes for values containing `#`, spaces, or `$`.
- Relative credential paths resolve from the repository root regardless of the startup directory.
- Model keys and service account JSON remain on the backend. Git and Docker builds exclude real configuration. Vite exposes only the two explicitly selected `REACT_APP_MAPBOX_*` public settings.
- Agent conversations, session data, and previews are stored in `harness/state/`. Back up this directory to preserve history.
- Optional OSM and geocoding behavior is controlled by `SATGPT_OSM_TOOLS`, `SATGPT_OVERPASS_URL`, `SATGPT_ROAD_SNAPSHOT`, `SATGPT_OSM_SNAPSHOT_DIR`, and `SATGPT_GEOCODING_URL` in [`.env.example`](.env.example). Online OSM is tried first; configured road/building snapshots provide classified-failure fallback, while POIs have no snapshot fallback.

## Production deployment

For a local Windows production build and startup:

```powershell
.\scripts\windows\satgpt.bat deploy
```

Alternatively, run `satgpt.bat build` and `satgpt.bat prod` separately through the same script path.

For Docker Engine with Compose v2, configure the root `.env` and credentials first, then run from the repository root:

```powershell
docker compose --project-name satgpt --project-directory . --env-file .env -f scripts/docker/compose.harness.yml config --quiet
docker compose --project-name satgpt --project-directory . --env-file .env -f scripts/docker/compose.harness.yml up -d --build
```

Keep `--project-directory .` so build and credential paths resolve correctly. Only the frontend port is published on the host loopback address; the unified backend remains on the container network. The `harness_state` volume stores conversation data.

| Changed setting | Required action |
| --- | --- |
| Agent model | Restart the unified backend, including its SDK and worker processes. |
| GEE configuration or credentials | Restart the unified backend. |
| Service ports | Restart the backend and frontend/gateway. |
| Mapbox configuration | Restart Vite in development; rebuild the frontend and restart the gateway in production, or rebuild the Docker frontend image. |

Built browser assets do not read runtime `.env` values. Use `config --quiet` rather than printing expanded Compose configuration, which can contain secrets. See [PRODUCTION.md](PRODUCTION.md) for deployment details in Chinese.

The application currently targets trusted users. Public hosting requires authentication, user isolation, TLS, GEE/model limits, execution isolation for generated code, and auditing. Keep backend ports private. Multiple replicas require replacing local-file conversation storage.

## Health checks and troubleshooting

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:8000/api/harness/health
Invoke-RestMethod http://127.0.0.1:8001/readyz
Invoke-RestMethod http://127.0.0.1:3001/readyz
Invoke-RestMethod http://127.0.0.1:3000/readyz
```

Vite and the production gateway each use one backend upstream. `/readyz` checks both modules' local initialization; it returns 503 if either lifecycle is incomplete. `/health` retains Basic fields, adds Harness fields and separate `basic`/`harness` details. Readiness can be true while GEE is unavailable: external model authentication remains `not_checked`, and `gee_initialized` reports the result of Basic's GEE initialization. Harness initializes the shared SDK runtime during backend startup; GEE workers start on demand when a tool is called. Health does not claim those external calls succeeded. See [Harness multi-user runtime](docs/HARNESS_MULTIUSER.md) for ownership, concurrency, and cancellation semantics.

| Symptom | Check |
| --- | --- |
| Blank map | Mapbox public token, style access, and whether frontend configuration changes have been applied. |
| GEE authentication fails | Credential path, project ID, API registration/enabling, service account permissions, and network access to Google services. |
| Model returns 401 | The selected provider and its matching API key. |
| Port already in use | Stop previously started services before restarting. |
| Result tiles fail after a long idle period | GEE map links are temporary; rerun the query to obtain a usable link. |
| Stop button or conversation switching still behaves as before | Restart the unified backend and refresh the page after updating the code. |

`model_key_configured` and `gee_project_configured` report configuration presence only. `model_authentication=not_checked` and Harness `gee_authentication=not_checked` mean no remote authentication check has run. Basic `gee_initialized` reports initialization status. Use an actual query and the Agent's `gee_status` tool to verify remote access.

## Project layout

```text
frontend/             React frontend, shared map, Basic/Agent views, and charts
basic/                Basic router, map services and GEE components
harness/app/          Agent API, controller, SDK adapter, and Python worker
harness/integrations/ GEE tools and streaming integration
scripts/windows/      Windows setup, development, and production commands
scripts/docker/       Docker Compose configuration
satgpt_backend.py     Unified FastAPI app and composed lifecycles
satgpt_config.py      Shared configuration validation and API launcher
requirements.txt      Unified direct and transitive dependencies, pinned to tested versions
.env.example          Root configuration template
```

## Backend migration and limits

The Basic package has been renamed to `basic/`; Python imports now use `basic`. API paths (including `/api/agent-raster-*`) and `AGENT_PORT` remain unchanged. The Compose service name `agent` still identifies the unified backend.

The root `Dockerfile` is the only backend image definition (`docker build -f Dockerfile .`). The frontend retains its own `frontend/Dockerfile`. Python components import shared configuration directly from `satgpt_config.py`; configuration forwarding files are no longer needed.

Run `scripts\windows\satgpt.bat setup` once to merge dependencies into `harness/.venv/`. For Python only: `harness\.venv\Scripts\python.exe -m pip install -r requirements.txt`, then `-m pip check`. Per-module dependency lists have been removed; run installation from the repository root. Direct and transitive dependencies are pinned together in this one file, including platform-specific markers. Update it intentionally and run regression checks when upgrading dependencies. Do not run two backend launchers together.

The canonical backend command is `harness\.venv\Scripts\python.exe satgpt_config.py backend`. Old `satgpt_config.py basic` / `harness` and `cd harness; python -m app` delegate to the unified backend with a migration warning. Replace direct `python basic/server.py` and `uvicorn server:app` / `uvicorn app.server:app` commands with the canonical launcher (or `python -m uvicorn satgpt_backend:app --workers 1` from the root). The two `server.py` modules export routers and lifecycle hooks without creating applications; `satgpt_backend.py` owns the only FastAPI application. Tests use this same unified application. Module files are no longer executable service entry points. Remove `BASIC_SERVICE_HOST` / `HARNESS_SERVICE_HOST`; gateways now use `SATGPT_SERVICE_HOST` and `AGENT_PORT` only.

Existing `.env`, credentials, `harness/state/`, browser layer records and `basic-venv/` are preserved. After stopping all old services and verifying the unified setup, you may remove only the obsolete `basic-venv/` directory yourself. Keep `harness/.venv/` and `harness/state/`. For Compose upgrades, stop the old stack first without `-v`, then use the same project name and `harness_state` volume; see [PRODUCTION.md](PRODUCTION.md).

Harness keeps multi-turn local sessions and uses a durable task queue with `SATGPT_AGENT_TASKS` concurrent execution slots. One shared runtime keeps up to `SATGPT_AGENT_RESIDENT_SESSIONS` native sessions resident. GEE tool calls use the on-demand worker pool configured by `SATGPT_GEE_WORKERS` and `SATGPT_GEE_QUEUE_LIMIT`; catalog refresh and thumbnail work use their own bounded background resources. Basic limits synchronous GEE requests and runs them off the HTTP event loop. The browser loads rendered preset tiles from Earth Engine and road and building tiles from Mapbox.

The HTTP process, thread resources, memory, and failure boundary are shared. A backend restart interrupts both modes. Accepted task receipts and conversation records use the configured [PostgreSQL or SQLite store](docs/POSTGRES_CHAT.md). Active runtime work stays process-local. PostgreSQL also persists saved areas, business layers and workspace settings for each anonymous browser. To import older data from the original site, open **Intelligent analysis → Saved areas → Import browser data** and select only your own records. One HTTP worker and one backend replica are required because the local runtime and state are not coordinated across processes. This consolidation does not promise faster model/GEE responses or lower memory usage.

## Further documentation

- [Production deployment and public-hosting requirements](PRODUCTION.md) (Chinese).
- [Deployment scripts](scripts/README.md) (Chinese).
- [Harness multi-user runtime, queue, tools, and diagnostics](docs/HARNESS_MULTIUSER.md) (Chinese).
- [Shared map architecture](frontend/src/map/README.md) (English).
- [Chart integration and third-party attribution](frontend/src/harness/echarts/README.md) (English).

The chart integration includes third-party validator code with its [license](frontend/src/harness/echarts/vendor/LICENSE) and [notice](frontend/src/harness/echarts/vendor/NOTICE). Keep these attribution files when redistributing that code.
