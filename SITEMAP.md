# Artha — Workspace Sitemap

> Last updated: 2026-05-31 (Sentry crash reporting activated — project DSN wired into `DEFAULT_SENTRY_DSN`)

## Root

| Path | Purpose |
|------|---------|
| `package.json` | Root monorepo manifest — workspaces, electron-builder config, dev scripts |
| `package-lock.json` | Lockfile |
| `SITEMAP.md` | This file |
| `README.md` | Public-facing overview (install, usage, contributing) |
| `Dockerfile.hub` | Interim container build for the org hub — wraps the Electron app in `xvfb` so the LAN server runs headlessly until the Phase 2 native-headless service ships |
| `assets/` | App icons (mandala अ mark) — `icon.icns` (macOS), `icon.ico` (Windows), `icon.png` (Linux); `entitlements.mac.plist` — hardened-runtime entitlements for macOS signing/notarization |
| `scripts/sign-license.mjs` | Offline seller-side CLI — `--genkeys` mints the Ed25519 keypair once; `--tier/--seats/--org/--days` issues a signed license token. Private key stays in `~/.artha-license-key.pem` (gitignored) and never ships |
| `.github/workflows/ci.yml` | CI: typecheck + lint + test on push/PR |
| `.github/workflows/release.yml` | Release: build DMG/EXE/DEB, code-sign + notarize macOS (via `CSC_*`/`APPLE_*` secrets), and publish to `artha-apps/artha` GitHub Releases on tag push |
| `docs/architecture/ARTHA_PLATFORM_VISION_AND_EXECUTION_MODES.md` | Phase 0 decision record — platform thesis (user control), local-first definition, four execution modes (Local/BYOK/Cloud-deferred/Hybrid), BYOK vs BYOC terminology, three external-provider paths, execution profiles, long-term module map, descoped items, engineering principles, honesty boundaries |
| `docs/architecture/ARTHA_AUTOMATION_OBJECT_MODEL.md` | Phase E foundation decision record — the ONE shared task-and-automation object model (Task=agent_runs, Capability=skills, Schedule, Routine, Workflow, Tag, Artifact, Approval, usage ledger) that Scheduler/Routines/Workflows/Dispatch/Cowork are views over; additive-migration table evolution plan |
| `docs/deploy/org-hub.md` | Runbook for standing up the org hub (Team/Business) — dedicated-host (Option A, recommended) + interim Docker (Option B), sizing, network, updates, backups, license issuance, member quick-connect, shared context packs (GET /packs, /chat packId) |
| `docs/architecture/ARTHA_MONETIZATION_TECHNICAL_FOUNDATION.md` | Technical foundation for metering/cost/budgets/entitlement gating — current license+Stripe state, Phase B `usage_ledger` design, price registry, budgets, provisional entitlement map, three-path economics, Phase H cloud gate. NOT pricing; GTM docs unchanged |
| `docs/architecture/ARTHA_PROVIDER_AND_RUNTIME_ARCHITECTURE.md` | Phase 0 decision record — current provider coupling audit, shared provider/runtime SDK boundaries (injectable ports), provider roster + gateway strategy, capability registry, execution-profile schema, headless-core process boundary (D-P7), browser substrate decision (D-P8: WebContentsView + CDP, no bundled Playwright), local-runtime seams, mock-provider test strategy |
| `docs/architecture/ARTHA_PHASED_ROADMAP.md` | Phase 0→H roadmap with acceptance gates, Phase A commits 4–10 plan, 46-row feature-group traceability matrix (status/code/work/DB/security/tests/phase), residual-assumptions register (Ollama/localhost/local-planner/single-model/Electron-host), preserved future commitments |
| `docs/architecture/ARTHA_SECURITY_THREAT_MODEL.md` | Security threat model — assets, trust boundaries (IPC/MCP/browser/LAN/cloud/desktop/Sentry/update), normative credential-storage + tag-enforcement policy, control classification table, browser-agent & prompt-injection layered mitigations, 10 threat scenarios; marks planned controls Phase A/B/C |
| `docs/testing/PHASE_A_MANUAL_TEST_MATRIX.md` | Rendered-UI half of the Phase A smoke strategy — 14 founder-required scenarios (onboarding paths, discovery, switching, restart, keychain-absent, upgrade migration) with steps/expected/automation status; `ARTHA_FORCE_NO_KEYCHAIN=1` usage |
| `docs/user-guide.md` | Non-technical end-user guide: quick-start (install → first task) + Part 2 "every feature, step by step" (numbered steps + Try-this per feature). Mirrors the in-app guide copy |
| `docs/user-guide-slides.html` | Self-contained HTML slide deck of the user guide — one feature per slide, keyboard/click/swipe nav, print-to-PDF. Same copy as `user-guide.md` |

---

## `packages/app` — Electron main process

| Path | Purpose |
|------|---------|
| `src/main.ts` | Entry point — BrowserWindow creation, IPC setup, auto-updater, tray. `initTelemetryBeforeReady()` opens the DB + inits Sentry BEFORE the Electron `ready` event (@sentry/electron requires pre-ready init); `createWindow` (post-ready) refreshes the ollama tag + runs migrations |
| `src/preload.ts` | Context bridge — exposes `window.artha.*` API to renderer (zero Node access in renderer) |
| `src/notify.ts` | `sendNotification()` — Electron native notifications with focus-on-click |
| `src/controlOverlay.ts` | "Artha is in control" screen overlay — a frameless, transparent, click-through, always-on-top full-screen window (glowing border + pill) shown while desktop-control tools drive the real cursor/keyboard. `noteDesktopControlActive()` (called from the orchestrator before each desktop tool) shows it + arms a debounced auto-hide; `hideControlOverlay()` |
| `src/sentry.ts` | Sentry init (opt-out, PII-scrubbed `beforeSend`/`beforeBreadcrumb`), release/env + `artha.ollama_connected`/`artha.mcp_server_count` tags, `withTransaction` (migration spans), `addBreadcrumb`, `captureException`, cron `startCheckIn`/`finishCheckIn`, runtime kill-switch (`setSentryRuntimeEnabled`, wired via `settings:setSentry` IPC). **ACTIVE**: `DEFAULT_SENTRY_DSN` points at the `artha` Sentry project (org `noopur-trivedi`, US); shipped builds report crashes by default (still user opt-out). `ARTHA_SENTRY_DSN` env overrides; set DSN back to `''` to ship dormant |
| `src/sentryScrub.ts` | The privacy backstop `scrubEvent`, extracted as a pure, electron-free function (so it's unit-testable): strips absolute paths→basenames, drops user/request/server_name/device + frame-local vars, keeps only `artha.*` breadcrumbs. Wired as Sentry's `beforeSend`. Tested by `sentryScrub.test.ts` |
| `tsconfig.json` | TypeScript config for main process (CommonJS, Node 20 types) |
| **db/** | |
| `src/db/schema.ts` | SQLite schema + `getDb()` singleton — all `CREATE TABLE` + additive `ALTER TABLE` migrations; opens/migrates the DB on first call |
| `src/db/scopes.ts` | Per-chat scope helpers — `getSessionScopes`/`getSessionAllowedRoots`/`getSessionPrimaryFolder`/`recomputePrimaryProject` + `findOrCreateFolderWorkspace` (one workspace/RAG index per folder, shared by scopes IPC + Context Packs); backs the folder/file sandbox + context |
| `src/db/health.ts` | DB health heartbeat — `startHealthCheckpointing()` writes a `db_health.checkpointed_at` row + Sentry breadcrumb every 30 min (disaster-recovery forensics) |
| **agent/** | |
| `src/agent/orchestrator.ts` | `AgentOrchestrator` — ReAct loop, clarification flow, memory + @-mention + Context Pack + live-environment context injection (date/time/timezone/OS/user), session skill fallback chain (pack skill → project default), tool dispatch |
| `src/agent/historyDedupe.ts` | `dropEchoedGoal()` — strips the trailing copy of the current user request from session history so the ReAct prompt carries the goal once, not twice (pure; `historyDedupe.test.ts`) |
| `src/agent/toolResultBudget.ts` | `clampToolResult()` — caps the model-facing copy of a tool result (~12k chars) with an explicit truncation marker; audit/UI keep the full text (`toolResultBudget.test.ts`) |
| `src/agent/folderTree.ts` | `buildShallowTree()` — renders a shallow, noise-filtered directory tree for the working-scope context block |
| `src/agent/mentionResolver.ts` | `resolveMentionBlock()` — expands `@chat:"title"` / `@memory:"name"` composer tokens into a REFERENCED CONTEXT prompt block at send time (condensed transcript / memory content, NOTE line for unresolved refs) |
| `src/agent/mentionResolver.test.ts` | Vitest — mention grammar, 3-ref cap, transcript reversal/clipping, unresolved-NOTE, DB-error degradation |
| `src/agent/contextPacks.ts` | Context Packs — save/apply/list/delete/detach named context sets (scopes copied on apply; skill + pinned memories injected by reference via `chat_sessions.context_pack_id`); `getPackContextBlock`/`getPackSkillId` for the orchestrator |
| `src/agent/contextPacks.test.ts` | Vitest — pack save defaults/overrides, apply warnings (missing pack/path/skill/memory), UNIQUE-merge, PINNED CONTEXT rendering |
| `src/agent/contextGather.ts` | `gatherContext()` — pre-`<think>` local context assembly: top-5 memories by semantic similarity scored against CACHED per-row embeddings (`memory_entities.embedding`, 1 query embed per turn; keyword fallback) + last-3-turn recap + active scopes → `<context>` block + `contextScore`. Excludes the recency-preamble top-20 (no double injection). Exports `embedText`/`memoryEmbeddingText`/`backfillMemoryEmbeddings` for the memory write paths |
| **bodhi/** (intelligence layer — internal, never surfaced to users) | |
| `src/bodhi/index.ts` | Bodhi namespace barrel — the single import surface unifying orchestration, context, memory, router, planning, capabilities, and tasks. Re-exports existing modules (staged refactor: physical relocation is a later mechanical step) |
| `src/bodhi/capabilities.ts` | Universal `invoke(capability, input, context)` contract + `Capability` type + `CapabilityRegistry` (wraps `SkillRegistry`, so Skills = capabilities today and Agents implement the same interface later). Pure projections (`skillToCapability`) are unit-tested |
| `src/bodhi/tasks.ts` | `Task` = the existing `agent_runs` row, given a first-class read/write API (`getTask`/`listTasks`/`getTaskSteps`/`setTaskStatus`). Makes durable, async/resumable runs the core unit of work |
| `src/bodhi/executor.ts` | `OrchestratorCapabilityExecutor` — the concrete `invoke(capability, input, ctx)` impl; runs a capability through `AgentOrchestrator.runCapability()` (silent, tracked as a Task) so every surface executes via the same engine as Chat |
| `src/bodhi/operator.ts` | Delegation Operator playbook — the operator-mode system instructions injected into every Delegate run (act don't advise; hand off for login via `browser_request_user` then continue; verify before claiming done) with full tool access. `buildOperatorSkill()` folds in a matched capability's playbook |
| `src/bodhi/capabilities.test.ts` | Vitest — skill→capability projection, registry list/get/select via a fake `SkillSource`, executor-contract shape check |
| `src/bodhi/tasks.test.ts` | Vitest — `rowToTask` projection (incl. forked-lineage) |
| **skills/** | |
| `src/skills/registry.ts` | `SkillRegistry` singleton — loads/creates/toggles YAML skill files, resolves `/slug` + auto-match, filters tool schemas per skill |
| `src/skills/util.ts` | Pure skill helpers — slug normalisation, `/slug` parsing, import parsing, tool-allowlist filtering (unit-tested) |
| **bundles/** | |
| `src/bundles/bundle.ts` | Skill-bundle import/export — SHA-256 integrity checksum on the manifest (unkeyed: detects modification, does NOT prove authorship; keyed signing planned), golden-content hashing, `ENV:` secret stripping |
| **router/** | |
| `src/router/benchmark.ts` | Model capability probes (plan / synthesis heuristics; `tool_args` is a REAL structured tool call scored by `scoreToolCallReply`, `benchmark.probe.test.ts`) that score local Ollama models for the model router; `benchmarkModel()` probes ONE model (post-install Model Fit fill-in), `runBenchmark()` sweeps the fleet |
| `src/router/agentRouter.ts` | Agent-role router (founder decision 2026-09-05): picks the model for the tool-calling loop by RAM tier + tool-call eligibility; user pick honoured when it fits, cloud never auto-selected, pin = "use my pick anyway" (`agentRouter.test.ts`) |
| `src/router/modelProvisioner.ts` | Artha installs its own agent model (slice 2, v0.4.27): `planProvision()` decides from route source / installed tags / consent (`settings_json.autoModelManagement`, default on) / free disk / 24 h backoff; `ensureAgentModel()` pulls the tier default in the background, registers it (not active), runs the real tool-call probe, and emits `agent:modelProvision` + `llm:pullProgress` (`modelProvisioner.test.ts`) |
| `src/llm/ollamaPull.ts` | Shared streaming `/api/pull` client (`pullOllamaModel`, `isModelInstalled`) — handles Ollama's 200-with-error-line and verifies via `/api/tags`; used by the provisioner |
| `src/agent/escalation.ts` | Act-loop recovery when a turn produced nothing (slice 3): `nextEscalation()` restores withheld MCP tools after a discarded turn, else steps up one rung on `escalationLadder()` (larger eligible local models, user's oversized local pick last, never cloud); each remedy once per run (`escalation.test.ts`) |
| `src/agent/autoApprove.ts` | Plan approval by blast radius, not category: reversible plans (no deletes) run without the modal when `settings_json.autonomousActions` ≠ false; the run card/toast says so and Undo covers it (`autoApprove.test.ts`) |
| `src/mcp/toolBudget.ts` | Which MCP tools a run is offered: hides MCP tools that shadow a built-in (`move_file` vs `fs_move_file`), offers a server's tools only when the goal names it / it already worked in this chat / the skill allowlists it; the full set is kept for escalation (`toolBudget.test.ts`) |
| **ipc/** | |
| `src/ipc/handlers.ts` | All `ipcMain.handle(...)` registrations (chat, llm, mcp, memory, artifacts, scheduler, ide, lan, cloud, …) |
| **llm/** | |
| `src/llm/client.ts` | `getActiveLLMClient()` — returns an OpenAI-compat client for the active model; respects context_window |
| `src/llm/numCtx.ts` | `pickNumCtx()` — sizes Ollama `num_ctx` from the actual request (prompt estimate + reply budget, stable buckets) so a big tool-using prompt is never silently truncated (`numCtx.test.ts`) |
| `src/llm/ollamaRuntime.ts` | Ollama lifecycle — `ensureModelReady()` (auto-start the server if down + pre-warm the active model at matching num_ctx on launch, emitting `model:status`), `ensureEmbedModel()` (background-pulls `nomic-embed-text` when missing so semantic memory/RAG never silently degrade to keyword), `unloadActiveModel()` (keep_alive 0 on quit), `stopOllamaIfStarted()` (only a server WE spawned). Prefers the Artha-managed runtime binary when installed (`setManagedRuntimeRoot` injected by main.ts); `switchToManagedRuntime()` makes it the :11434 server — stopping an Ollama Artha did NOT start only with `allowStopExternal` (the consent click; durable via `settings_json.ollama_runtime_managed`, re-applied at launch); `getRuntimeReport()` feeds the engine card. Never instructs the user to run terminal commands |
| `src/llm/streamMerge.ts` | Merges streamed tool-call deltas (id+name on first chunk, args appended after) into complete tool calls |
| `src/llm/modelCatalog.ts` | Curated Browse-tab pull catalog — `getModelCatalog()` fetches `artha.space/model-catalog.json` (anonymous GET, 6h cache, strict entry validation) with `BUNDLED_CATALOG` as the offline/failure fallback, so new models ship without an app release. Fallback-path + validation unit-tested (`modelCatalog.test.ts`) |
| `src/llm/ollamaVersion.ts` | Pure Ollama version helpers — `parseVersion`/`compareVersions`/`versionSatisfies` (catalog `minOllamaVersion` gate BEFORE a pull), `isOutdatedPullError` (recognises Ollama's 412 "requires a newer version" text), `getServerVersion` (GET /api/version). Unit-tested (`ollamaVersion.test.ts`) |
| `src/llm/ollamaRuntimeManager.ts` | Artha-managed Ollama runtime — install/update Ollama THROUGH Artha: curated pin (`artha.space/ollama-runtime.json`, bundled fallback `BUNDLED_PIN_VERSION`, forward-only), official GitHub release asset per platform/arch, SHA-256 verified against the release's `sha256sum.txt` BEFORE extraction, unpacked with the OS `tar` into `<userData>/ollama-runtime/versions/<v>/`, `current.json` pointer (must stay inside the root), one previous version kept for rollback. Never touches the user's own Ollama install. End-to-end tested with a fake release (`ollamaRuntimeManager.test.ts`) |
| **mcp/** | |
| `src/mcp/registry.ts` | `MCPRegistry` — manages MCP server processes, tool schemas, invocations; injects decrypted connector credentials via `spawnEnv` (augmented PATH) and records per-server `conn_status`; tracks per-server call health and quarantines a server that failed `MCP_QUARANTINE_AFTER` calls with no successes (`onQuarantine` → OS notification, Retry reconnects); `getBuiltInToolSchemas()` / `getMcpServerTools()` feed the tool budget |
| `src/mcp/registry-catalog.ts` | 22 curated MCP marketplace entries (filesystem, web, productivity, …) |
| `src/mcp/envTokens.ts` | `parseEnvTokens` — dependency-free parser for the `ENV:KEY=value` install convention (the single source of truth, replacing the former `serverUri.ts`) |
| **security/** | |
| `src/security/secrets.ts` | Connector-credential secret store — encrypts API keys/tokens at rest via Electron `safeStorage` (OS keychain) with a base64 fallback + availability flag |
| **tools/** | |
| `src/tools/filesystem.ts` | Built-in fs tools (list/search/read/move/copy/delete) — hard sandbox confines reads/writes to the chat's attached scopes when present |
| `src/tools/web.ts` | `webSearchImpl` — three-tier search chain (Brave → SearXNG → DuckDuckGo) + citation collection |
| `src/tools/brave.ts` | Brave Search API client (free-tier tier of the search chain) |
| `src/tools/searxng.ts` | SearXNG JSON search client (self-hosted / public-instance tier) |
| `src/tools/duckduckgo.ts` | DuckDuckGo HTML scraper (zero-config fallback tier) |
| `src/tools/readability.ts` | Mozilla Readability wrapper — strips boilerplate, returns clean markdown |
| `src/tools/docs.ts` | `DOCS_TOOL_SCHEMAS` + `invokeDocsTool` — the `docs_generate` tool; resolves output path + gathers context, then delegates to the generator |
| `src/tools/docPath.ts` | `resolveDocOutPath()` — picks a safe output path for generated docs (blocks system dirs, defaults to the chat's primary folder) |
| `src/tools/memory.ts` | `MEMORY_TOOL_SCHEMAS` + `invokeMemoryTool` + `getMemoryContext` — SQLite entity graph |
| `src/tools/rag.ts` | `rag_search` / `rag_list_indexes` — vector search over local docs; confined to the chat's folder indexes when scoped (else all) |
| `src/tools/ragFormat.ts` | Formats `rag_search` hits + index lists into model-readable text (with snippet truncation) |
| `src/tools/browser.ts` | `BROWSER_TOOL_SCHEMAS` + `invokeBrowserTool` — exposes the embedded browser controller as agent tools |
| `src/tools/desktop.ts` | `DESKTOP_TOOL_SCHEMAS` + `invokeDesktopTool` — mouse/keyboard/screenshot via nut-js + desktopCapturer (opt-in) |
| `src/tools/email.ts` | `email_compose` — prepares an email and opens it pre-filled (default mail client or Gmail/Outlook/Yahoo web compose); never sends, reports drafted-not-sent |
| `src/tools/gmailSend.ts` | `email_send` — actually sends: browser-first (rides existing Gmail login in the embedded browser, zero setup) with Gmail-API fallback; always-confirm approval floor + `external_actions` write-ahead log (no double-send) + honest sent/outcome_unknown reporting |
| `src/tools/gmailBrowserSend.ts` | `sendViaBrowser` — zero-setup "Cowork" send: opens pre-filled Gmail compose in the embedded (logged-in) browser, clicks Send, confirms Gmail's "Message sent"; injectable webContents for testability |
| **browser/** | |
| `src/browser/controller.ts` | `BrowserController` singleton — owns the embedded WebContentsView; attach/detach/bounds + agent⇄user driving handoff |
| `src/browser/actions.ts` | Low-level browser action primitives (navigate/click/type/readDom/screenshot/back/forward/reload/getUrl/waitForSelector) |
| `src/browser/recovery.ts` | Crash/hang recovery policy — decides auto-reload vs crash-loop overlay |
| **net/** | |
| `src/net/ssrfGuard.ts` | `assertPublicURL()` — SSRF guard for agent-driven fetch/navigate; http(s)-only + rejects private/loopback/link-local/metadata IPs (resolves DNS, catches rebinding), with a user allowlist for local dev hosts |
| `src/net/rateLimiter.ts` | `createRateLimiter()` — tiny in-memory token-bucket limiter (lazy refill), used to throttle the LAN `/chat` route per client IP |
| **rag/** | |
| `src/rag/indexer.ts` | `RagIndexer` — walks a folder, extracts + chunks + embeds files (via the resolved EmbeddingProvider), persists the index; records per-index embedding model+dim (D-B2) and refuses cross-vector-space queries (D-B3) |
| `src/rag/extract.ts` | Text extraction from files (txt, pdf via pdf-parse, docx via mammoth) for indexing |
| `src/rag/chunk.ts` | Splits document text into overlapping chunks with stable ids for embedding |
| `src/rag/indexFormat.ts` | `Chunk` type + on-disk index (v2) read/write helpers |
| `src/rag/vectorIntegrity.ts` | Phase A invariant: never store/compare a knowingly invalid embedding — `isValidVector`, `partitionByVectorValidity`, typed `EmbeddingUnavailableError` |
| `src/rag/embeddingProvider.ts` | EmbeddingProvider port — local Ollama + cloud OpenAI-compat embedders, `embedderMatchesIndex` guard + `EmbedderMismatchError` (D-B3), `probeCloudEmbedding` test-before-activate probe |
| `src/rag/embeddingConsent.ts` | D-B1 privacy gate in code — cloud embedder resolves ONLY with an explicit consent record + openable BYOK key; every gap fails closed to local. grant/revoke/read consent |
| `src/rag/embeddingResolver.ts` | Main-process composition: `resolveActiveEmbedder()` = consent gate + `usableApiKey` KeyOpener over saved llm_models rows (URL always from the row, never the renderer) |
| **docs/** | |
| `src/docs/generator.ts` | `generateDocument()` — renders DOCX (`docx`), PPTX (`pptxgenjs`), XLSX (`xlsx`), PDF (`pdf-lib`) from a spec |
| **scheduler/** | |
| `src/scheduler/scheduler.ts` | `SchedulerService` — cron / one-shot task runner via `node-schedule`; marks never-run past one-shots `missed` |
| `src/scheduler/scheduler.test.ts` | Missed one-shot tests with a fake database and fake `node-schedule` |
| **types/** | |
| `src/types/nut-js.d.ts` | Ambient module shim for the lazily-loaded `@nut-tree-fork/nut-js` optional native dep |
| `src/types/rag-extractors.d.ts` | Ambient shims for the pdf-parse internal entry + mammoth (avoids debug-mode fixture read / missing types) |
| **license/** | |
| `src/license/entitlements.ts` | `Tier` (`free` \| `pro`=Personal \| `team` \| `enterprise`=Business), `Entitlements` (team flags + solo caps: docsPerMonth/scheduler/maxContextPacks/skillTemplates), `TIER_ENTITLEMENTS` matrix, `FREE_ENTITLEMENTS` fallback. Single source of truth for what each SKU unlocks |
| `src/license/verify.ts` | Ed25519 verification + cached `getEntitlements()` — parses the signed token, rejects tampered/expired, falls back to Free on any failure; cache re-checks expiry on every hit so annual keys lapse mid-session. Uses Node built-in `crypto`; no network call |
| `src/license/current.ts` | `getRawLicenseKey()`/`currentEntitlements()` (shared by IPC handlers AND tool modules) + `docsGeneratedThisMonth()` for the Free doc cap |
| `src/license/seats.ts` | `usedSeats()` — seat cap = team_members ∪ unbound enabled api_keys (a member-bound key shares the member's seat) |
| `src/license/lanPrivacy.test.ts` | Vitest — LAN `is_shared` filters on the memory preamble + pack pins (real runWithContext), seat-union arithmetic |
| `src/license/public-key.ts` | Bundled PEM public verification key. Placeholder shipped; rotated via `scripts/sign-license.mjs --genkeys` |
| `src/license/verify.test.ts` | Vitest suite — mints a keypair in-process and tests valid/tampered/expired/wrong-key/garbage paths + entitlement derivation |
| **scripts/** (app-scoped) | |
| `scripts/hub-entrypoint.sh` | Container entrypoint for `Dockerfile.hub` — boots `xvfb` and seeds the license token from `ARTHA_LICENSE_KEY` on first run |

---

## `packages/renderer` — React frontend (Vite + Tailwind)

| Path | Purpose |
|------|---------|
| `src/index.tsx` | React entry point |
| `src/App.tsx` | Root component — view router, IPC event wiring (clarify, update-available) |
| `src/components/ModelStatusBanner.tsx` | Quiet bottom-left notice for the local-model startup flow — subscribes to `model:status`; shows "Starting/Warming…" while Artha auto-starts Ollama + warms the model, auto-dismisses on ready, persistent "install Ollama" (now installs THROUGH Artha via `OllamaRuntimeUpdater`; ollama.com is the secondary link) / error+retry states |
| `src/components/OllamaRuntimeUpdater.tsx` | Install/update the Ollama engine through Artha — drives `ollama:runtimeInstall` (download progress with cancel, SHA-256 verify, unpack) then the consent-gated `ollama:runtimeSwitch`; `card` variant = the Models → Browse "Ollama engine" card, `inline` variant = startup banner + onboarding. Shows "done" only after the :11434 server reports the new version |
| `src/components/WorkingIndicator.tsx` | "Artha is working…" cue — window-edge accent glow + a bottom-center pill while the agent is acting (`isStreaming`). Pre-first-token phase shows the orchestrator's live `agent:status` line ("Planning the steps…", "Plan: a → b → c") instead of a generic spinner. Pill is `z-[90]` so it stays visible over modals. The baseline in-app signal; desktop control + browser pane add their own specific cues |
| `src/components/TabBar/ModelPicker.tsx` | Inline searchable model switcher (the top-bar chip). "Find model…" filter over all installed Ollama models + configured cloud models; click to switch (`llm:setActiveModel` upserts any model) and pre-warm via `ensureModel`. Replaces the old click-to-open-Settings chip |
| **stores/** | |
| `src/stores/chat.ts` | Zustand store — `ActiveView` + `ActiveTab` unions, messages, pending attachments, clarify state, per-chat `scopes`, `Project` (incl. `default_skill_id`) |
| `src/stores/browser.ts` | Zustand store for the embedded browser pane — URL, driving mode (agent/user), handoff state |
| `src/stores/delegate.ts` | Zustand store for the Delegate room — single-task lifecycle (status/goal/plan/result), drives plan→approve→execute, persists the current task to localStorage; updates from an abandoned run are ignored |
| `src/stores/delegate.test.ts` | Tests that late plan, stage, step, result and error updates from an abandoned Delegate run change nothing |
| **services/** | |
| `src/services/delegateService.ts` | Delegate types + pluggable `DelegateEngine`. `ipcDelegateEngine` (Electron) plans heuristically for the approval UX, then EXECUTES non-blocking via `delegate.start` + polls `delegate.status` (Bodhi → orchestrator) so long runs stay observable; `mockDelegateEngine` is the non-Electron/test fallback. `delegateEngine` auto-selects |
| **lib/** | |
| `src/lib/delegateStages.ts` | Pure stage-state logic for the Delegate progress timeline (done / active / paused / failed / review / pending) |
| `src/lib/delegateStages.test.ts` | Stage states for every Delegate status, and for a failure on each stage |
| `src/lib/qrcode.ts` | Dependency-free QR encoder (byte mode + Reed-Solomon, v1–10) — `generateQrMatrix` / `qrToSvg` |
| `src/lib/tabTheme.ts` | Per-tab accent colours (Artha/Workflows/Code/Delegate) as raw values for dynamic inline styles; mirrors the `artha-tab-*` Tailwind/CSS tokens |
| `src/lib/newChat.ts` | `createChat()` — the ONE new-chat flow (create session → attach project root scope → activate); shared by Sidebar, ProjectHome, CommandPalette, and SkillsPanel rerun so every entry point starts a chat with the same context |
| **components/Chat/** | |
| `ChatWindow.tsx` | Composer with send, attach image/PDF, voice mic, per-chat scope chips (add folder/file), Context Pack chips (save/apply/detach), "Continue with context" scope-inheritance chip, `@chat:`/`@memory:` reference tokens, expected-wait hint (benchmark-derived, task-shaped input on a slow model), cloud-escalation "Retry on ☁ X" in the failure banner (per-message modelOverride, audit-logged); message bubble list |
| `ClarificationModal.tsx` | Pre-flight Q&A modal (pauses the agent until user answers or skips) |
| `PlanApproval.tsx` | Approval UI for the ReAct plan before execution |
| `ToolCallInline.tsx` | Inline, collapsible tool-call + result display within the chat stream |
| `Citations.tsx` | Source citations rendered under an agent message |
| **components/Browser/** | |
| `BrowserPane.tsx` | Host for the embedded browser viewport + close control; width driven by the store, syncs native BrowserView bounds |
| `BrowserResizer.tsx` | Draggable divider that resizes the chat\|browser split (detaches the native view mid-drag) |
| `BrowserToolbar.tsx` | URL bar + nav controls + agent/user driving toggle |
| `HandoffBanner.tsx` | Banner shown when the agent hands the browser to the user (resume / cancel) |
| **components/Delegate/** | |
| `DelegateTab.tsx` | Canvas for the Delegate room — switches between the goal-entry hero (idle) and the working view (timeline + plan + result) |
| `DelegateTaskInput.tsx` | Goal entry hero — textarea ("What would you like Artha to take care of?") + "Delegate" CTA + clickable example goals |
| `DelegatePlanView.tsx` | Renders the generated plan — summary, ordered steps (tools/agent/status), expected output, and the approval gate when paused |
| `DelegateProgressTimeline.tsx` | Vertical stage tracker (understand → context → plan → run → review → complete) derived from the task status; a failed task keeps its finished stages and marks the one it failed on |
| `DelegateResultView.tsx` | Final output — prose summary, generated files, suggested next actions |
| **components/ExecutionLog/** | |
| `ExecutionLog.tsx` | Live step-by-step view of the ReAct loop's actions |
| `Settings/GuidePanel.tsx` | "How to use Artha" — Workspace Settings ▸ User Guide. Feature list; selecting one floats that feature's card (steps + example prompt). Opened by the TabBar `?` button and once after onboarding |
| `Settings/AboutPanel.tsx` | Workspace Settings ▸ About — version/release + Electron/Chromium/Node/platform (via `system:appInfo`), check-for-updates, release-notes link, Open Source Notices viewer (bundled `THIRD-PARTY-NOTICES.md` via `system:openSourceNotices`), Shree Labs credit |
| **components/Onboarding/** | |
| `Onboarding.tsx` | First-run setup — persona picker (Individual vs Organization admin), then Ollama+model flow for individuals with optional Pro-license paste; routes organization admins to `OrgSetup` |
| `OrgSetup.tsx` | Three-step admin sub-flow — paste org license, start the LAN/hub server, provision seats (mints a `team_members` row + bound API key per teammate, renders copyable connection cards) |
| **components/Sidebar/** | |
| `Sidebar.tsx` | Flat chat-session list + New Chat; nav icons — Chat, Models, MCP, Skills, Web, RAG, Provenance, Artifacts, Marketplace, Memory, IDE, Cloud, LAN Server, Desktop, Team, Settings (folders are attached per chat in the composer) |
| **components/ProjectHome/** | |
| `ProjectHome.tsx` | Project Context Hub — Chat tab's empty state for an active project: inline-editable rolling summary (`projects:updateSummary`), pinned memories (pin/unpin via `memory:setProject`), per-project default skill picker, RAG index status + rebuild, recent chats |
| **components/Settings/** | |
| `ModelsPanel.tsx` | Configure LLM models — browse/install + uninstall Ollama models, cloud BYOK keys, context window slider, Model Fit cards (measured-here speed + per-task quality from `model_profiles`, plain-language label, ⭐ Recommended pick, auto-benchmark after install) |
| `MCPToolsPanel.tsx` | MCP servers + tool schemas + tool-audit-log tabs; add / remove servers |
| `SkillsPanel.tsx` | Create / edit / delete agent skill files; Starter-templates gallery (curated legal/finance/operations playbooks, one-click install as editable skills) |
| `WebPanel.tsx` | Web search config — Brave key, SearXNG instances, provider status |
| `RAGPanel.tsx` | Index local documents for RAG retrieval |
| `SchedulerPanel.tsx` | Create / edit / toggle / delete scheduled tasks |
| `ArtifactsPanel.tsx` | Browse generated artifacts — open, delete |
| `MarketplacePanel.tsx` | MCP plugin marketplace — search, category filter, install |
| `MemoryPanel.tsx` | Browse agent memory entities — type badges, project-pin badges + scope filter (All/Global/per-project), delete, clear-all |
| `IDEIntegrationPanel.tsx` | Generate `.vscode/mcp.json` or `.cursor/mcp.json` for a project folder |
| `CloudIntegrationsPanel.tsx` | Connect Google Workspace (Gmail/Calendar/Drive) via OAuth — client-id setup, connect/disconnect |
| `LANServerPanel.tsx` | Start/stop the LAN collaboration server — copyable URL, inline QR, curl/fetch examples, autostart |
| `DesktopControlPanel.tsx` | Toggle desktop control (mouse/keyboard/screenshot), test-screenshot preview, tool list |
| `TeamPanel.tsx` | Team mode — members, LAN API keys, shared memories, shared context packs (LAN-published, Team/Business-gated) |
| `LicensePanel.tsx` | Apply / replace / clear the offline-signed license key; renders current tier, seats, org, expiry. Surfaces under Workspace Settings → Team → License |
| `SettingsPanel.tsx` | App settings — notifications toggle |
| `ProvenancePanel.tsx` | Source attribution for agent answers (`.artha-receipt.json` sidecar) |
| `TimeTravelPanel.tsx` | Session replay / history — fork a run from any past step |
| `RouterPanel.tsx` | Model router config — benchmark + manual overrides |
| `BundlesPanel.tsx` | Skill bundle management — integrity-checksummed export / import (SHA-256; authenticity signing planned) |
| `vite.config.ts` | Vite config — React plugin, build output to `dist/` |
| `tailwind.config.js` | Tailwind config — artha colour palette |
| `tsconfig.json` | TypeScript config for renderer (ESNext, bundler resolution) |

---

## `packages/landing` — Marketing site (Next.js 14 + Tailwind)

| Path | Purpose |
|------|---------|
| `app/layout.tsx` | Root layout — metadata (OG, Twitter), Google Fonts (Inter) |
| `app/page.tsx` | Home page — Hero, How it works, Features grid, Privacy callout, Download CTA, Footer |
| `app/globals.css` | Tailwind base + custom utilities (`gradient-text`, `glow`) |
| `components/NavBar.tsx` | Fixed nav — logo, section links, Download CTA |
| `components/DownloadButton.tsx` | OS-detecting download button — fetches latest release assets from GitHub API; shows platform-specific links |
| `components/FeatureCard.tsx` | Feature grid card |
| `vercel.json` | Vercel deployment config (`output: export`, `outputDirectory: out`) |
| `next.config.ts` | Next.js config — static export, trailing slash, unoptimized images |
| `tailwind.config.ts` | Tailwind config — artha colour palette matching app |
| `tsconfig.json` | TypeScript config for Next.js |
| `public/logo-mark.png`, `logo-mark-512.png` | Mandala अ brand mark (used by landing header/footer via `next/image`) |
| `public/logo-wordmark.png`, `logo-wordmark-72.png`, `logo-full.png` | ARTHA wordmark / full lockup |
| `public/favicon-16.png`, `favicon-32.png`, `favicon-256.png`, `apple-touch-icon.png` | PNG favicons + Apple touch icon |
| `public/og-image.png` | Open Graph / Twitter card image |
| `public/model-catalog.json` | Remote model catalog consumed by installed apps (`packages/app/src/llm/modelCatalog.ts`) — editing it updates every app's Browse tab within ~6h, no release needed. Mirror meaningful changes into `BUNDLED_CATALOG` |
| `public/ollama-runtime.json` | Curated Ollama release pin consumed by installed apps (`packages/app/src/llm/ollamaRuntimeManager.ts`) — bumping it rolls every app's "Update Ollama" target forward (never below the bundled pin) without an Artha release |
| `app/api/stripe/checkout/route.ts` | (live `landing/`) POST — creates a Stripe Checkout subscription session for one of the four plans (personal-annual / personal-6mo / team / business, seat qty clamped), returns the session URL; `from: 'subscribe'` routes cancels back to `/subscribe` |
| `app/api/stripe/webhook/route.ts` | (live `landing/`) POST — verifies Stripe signature on `checkout.session.completed`, generates a signed Pro license key, emails it via Resend |
| `app/api/stripe/price/route.ts` | (live `landing/`) GET — returns the authoritative Pro price (and test/live mode) from the Stripe Price so the pricing card never hardcodes an amount |
| `app/success/page.tsx` | (live `landing/`) post-checkout thank-you page — looks up the Stripe session server-side (`?session_id=`) to name the plan, seats, and inbox; degrades to generic copy if Stripe is unavailable |
| `app/subscribe/page.tsx` | (live `landing/`) `/subscribe` — dedicated checkout page (metadata + server wrapper); deep-linkable via `?plan=personal-annual\|personal-6mo\|team\|business&seats=N&email=` for the in-app License screen and renewal emails |
| `app/subscribe/SubscribeClient.tsx` | (live `landing/`) client UI for `/subscribe`: plan radio cards, Personal annual/6-mo toggle, Team/Business seat stepper, optional email, sticky order summary → POST `/api/stripe/checkout` (`from: 'subscribe'`), comparison table + FAQ mirrored from `docs/gtm/pricing_page_copy.md` |
| `app/components/Mark.tsx` | (live `landing/`) shared mandala-अ brand mark (`next/image`) used by the landing page and `/subscribe` header/footer |
| `lib/license-gen.ts` | (live `landing/`) server-side Ed25519 license-key signer (uses `ARTHA_LICENSE_PRIVATE_KEY`); matches the app's `packages/app/src/license/verify.ts` |

---

## Key external dependencies

| Package | Used in | Purpose |
|---------|---------|---------|
| `electron` (41.x) | app | Desktop runtime — pinned to 41.x: it is the newest Electron whose V8 the SQLite driver compiles against (42 is not yet supported by better-sqlite3) |
| `better-sqlite3` (12.x) | app | Synchronous SQLite driver (native module — rebuilt against Electron's ABI via the root `postinstall` hook) |
| `@modelcontextprotocol/sdk` | app | MCP client/server protocol |
| `openai` | app | OpenAI-compatible LLM client |
| `node-schedule` | app | Cron + one-shot scheduling |
| `electron-updater` | app | Auto-update via GitHub Releases |
| `docx` / `pptxgenjs` / `xlsx` / `pdf-lib` | app | Document generation |
| `@mozilla/readability` + `jsdom` | app | Web page content extraction |
| `react` + `react-dom` | renderer | UI framework |
| `zustand` | renderer | State management |
| `tailwindcss` | renderer, landing | Utility CSS |
| `react-markdown` | renderer | Markdown rendering in chat bubbles |
| `lucide-react` | renderer | Icon library |
| `next` (14.x) | landing | Marketing site framework |
| `vite` (8.x) | renderer | Dev server + bundler |

---

## Data locations (runtime, macOS)

| Data | Path |
|------|------|
| SQLite database | `~/Library/Application Support/Artha/artha.db` |
| Skill YAML files | `~/Library/Application Support/Artha/skills/` |
| MCP server configs | `~/Library/Application Support/Artha/mcp.json` |
| Generated artifacts | `~/Library/Application Support/Artha/artifacts/` |
| App logs | `~/Library/Logs/Artha/` |
