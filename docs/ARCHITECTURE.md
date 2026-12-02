# SoftSensor — Architecture

## System Overview

SoftSensor is a smart monitoring platform for industrial soft sensor management and AI model analytics. It is a full-stack TypeScript monorepo with a NestJS API and a Next.js frontend.

```
Browser
  └─▶ Next.js (port 3000)
        └─▶ NestJS / Fastify (port 8000)
              └─▶ PostgreSQL (via Prisma)
```

---

## Backend Architecture (`apps/backend`)

### Layer Model

Strict three-layer separation — no business logic leaks across boundaries.

```
HTTP Request
  └─▶ Controller     — route declaration, DTO validation, no logic
        └─▶ Service  — all business logic, orchestration
              └─▶ PrismaService  — database queries only
```

Every layer communicates only with the layer directly below it. Controllers never call PrismaService directly.

### Naming Conventions

| Class type | Suffix       | Example                  |
| ---------- | ------------ | ------------------------ |
| Controller | `Controller` | `AuthAdminController`    |
| Service    | `Service`    | `NodesAuthorizedService` |

### Module Layout

Each feature lives under `src/api/v1/<feature>/` and is split into access tiers:

```
src/api/v1/<feature>/
├── <feature>.module.ts
├── public/           # No auth — open endpoints
│   ├── <feature>.public.controller.ts
│   ├── <feature>.public.service.ts
│   └── dto/
├── authorized/       # JwtAuthGuard required
│   ├── <feature>.authorized.controller.ts
│   ├── <feature>.authorized.service.ts
│   └── dto/
└── admin/            # JwtAuthGuard + RolesGuard (ADMIN)
    ├── <feature>.admin.controller.ts
    ├── <feature>.admin.service.ts
    └── dto/
```

Not every feature needs all three tiers — create only what is needed.

### HTTP Adapter

Fastify (`NestFastifyApplication`), not Express.

- Plugins via `app.register()` — never `app.use()`
- Request/response types: `FastifyRequest` / `FastifyReply`
- CORS restricted via `CORS_ORIGINS` env (comma-separated)

### Auth Flow

```
POST /api/v1/public/auth/login
  ├─▶ verify argon2 password
  ├─▶ sign 15-min JWT (payload: id, email, firstName, lastName, company, role)
  ├─▶ generate 128-char hex refresh token → stored in RefreshToken table
  ├─▶ set HttpOnly refresh_token cookie (7 d)
  └─▶ return { data: { accessToken } }

POST /api/v1/public/auth/refresh
  ├─▶ read refresh_token cookie
  ├─▶ validate token in DB
  ├─▶ rotate: delete old, issue new refresh token
  └─▶ return new accessToken

POST /api/v1/authorized/auth/logout
  ├─▶ delete all RefreshToken rows for user
  ├─▶ write AuthLog LOGOUT entry
  └─▶ clear cookie
```

Token issuance canonical block: `apps/backend/src/api/v1/auth/public/auth.public.service.ts:100-127`.

### Error Convention

Always throw `AppException` from `@softsensor/common`. Never use NestJS built-ins (`BadRequestException`, etc.).

```ts
throw new AppException({ statusCode: 404, message: 'Not found', type: 'ERROR' })
```

### Pagination Pattern

Admin list endpoints use a shared Zod pagination schema extended with optional filters. Service returns `{ items, total, page, limit }` wrapped in the standard envelope. Canonical: `auth/admin/auth.admin.service.ts`.

---

## Frontend Architecture (`apps/client`)

### Rendering Strategy

Default to React Server Components (RSC). Only add `"use client"` when hooks or event listeners are required. Never add `"use client"` to layouts unless unavoidable — layout role gates must run server-side.

```
Server Component (default)
  → no directive, runs on server, no hooks
Client Component
  → 'use client' directive, runs in browser, can use hooks
```

### Route Groups

```
app/
├── (auth)/          # Login, register, reset-password — no nested layout
├── (default)/       # Main app — workspace list, canvas, settings
└── admin/           # ADMIN-only — layout.tsx enforces role gate server-side
```

### Data Flow

```
Server Component → fetch() with revalidation tags (static/ISR data)
Client Component → fetchClient() via service layer → API
Client State     → Jotai atoms (store/)
```

All API calls route through `fetchClient()` in `lib/fetcher.ts`. Never call fetch directly from components or hooks — always wrap in a service (`services/`).

### HTTP Client (`lib/fetcher.ts`)

- Base URL: `NEXT_PUBLIC_API_URL` (never `NEXT_PUBLIC_BACKEND_URL`)
- Injects `Authorization: Bearer <accessToken>` from session
- On 401: calls `signOut()` and throws
- Returns `response.json()` unconditionally

### Auth (NextAuth v5)

```
authorize()
  └─▶ POST /api/v1/public/auth/login
        ├─▶ parse refresh_token from Set-Cookie header
        └─▶ store in encrypted JWT (token.refreshToken)

jwt() callback
  ├─▶ if token valid → return unchanged
  └─▶ if expired → POST /api/v1/public/auth/refresh
        ├─▶ update token.accessToken, token.refreshToken, token.expiresAt
        └─▶ on failure → token.error = 'RefreshTokenExpired'

middleware (proxy.ts)
  └─▶ redirect to /login on unauthenticated or RefreshTokenExpired
```

Config: `lib/auth/index.ts`. Session fields: `id`, `email`, `role`, `accessToken`, `firstName`, `lastName`.

### State Management

Jotai atoms in `store/`. `workspacesAtom` is persisted to localStorage via `atomWithStorage`.

```ts
const workspaces = useAtomValue(workspacesAtom)
const createWorkspace = useSetAtom(createWorkspaceAtom)
const clearWorkspaces = useSetAtom(clearWorkspacesAtom)
```

### Component Rules

- `components/ui/**` — generated by shadcn/ui, **immutable**, add via `npx shadcn@latest add`
- Custom components: `components/` — break large components into sub-components
- `cn()` from `lib/utils.ts` for all conditional Tailwind classes
- Colors: CSS variables only (`bg-primary`, `text-destructive`) — no hardcoded hex

### Route Segment Requirements

Every route segment must have `page.tsx`, `loading.tsx`, and `error.tsx`.

### Providers

`AppProviders` lives in root `app/layout.tsx` only. Never add `SessionProvider` inside segment layouts.

```tsx
<ThemeProvider>
  <JotaiProvider>
    <TooltipProvider>
      <SessionProvider>
        {children}
        <Toaster />
      </SessionProvider>
    </TooltipProvider>
  </JotaiProvider>
</ThemeProvider>
```

---

## Database (`packages/prisma`)

Shared `@Global()` PrismaModule — import once in `AppModule`, inject `PrismaService` anywhere.

Schema: `packages/prisma/prisma/schema.prisma`. Never edit generated files under `src/generated/`.

After any schema change: `pnpm db:migrate:dev` (creates migration + regenerates client).

Use `prisma.$transaction([...])` for all multi-step writes.

### Core Models

| Model          | Purpose                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `User`         | Auth identity — email, argon2 password, role (USER/STAFF/ADMIN)                                        |
| `Account`      | OAuth provider links                                                                                   |
| `Workspace`    | User workspaces with icon + color                                                                      |
| `Model`        | ML models inside a workspace                                                                           |
| `RefreshToken` | Active refresh tokens (rotated on each use)                                                            |
| `AuthLog`      | Login/logout audit trail                                                                               |
| `WorkspaceLog` | Workspace Activity log: who did what, written in the action's own transaction (`lib/workspace-log.ts`) |
| `ModelImport`  | A model file a user uploaded into a draft: stored bytes, checksum, check result, admin approval, input read (see [Uploaded Models](#uploaded-models-model-import)) |

---

## Object Storage Retention (MODEL-SERVE-007)

One MinIO bucket (`S3_BUCKET`, `datasets` locally). Every object written by
`apps/python` carries an object tag `retention=<class>`, set from its key by
`class_for_key` (`apps/python/intergrations/object_store.py`, mirrored as
`classForKey` in `apps/backend/src/lib/artifact-keys.ts`).

| Class        | What                                                                                                                       | Can tooling enforce it?                        |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `sweepable`  | Dataset artifacts and drafts, `tmp/`, feature presets, batch predictions                                                   | **Yes** — a tag-filtered lifecycle rule        |
| `permanent`  | `inference/` window records, `serving-logs/`                                                                               | **Yes** — by the ABSENCE of any matching rule  |
| `referenced` | Model run outputs (`models/…`, `drafts/{id}/runs/{id}/…`), CSV source files (`csv-sources/{sourceId}/{uploadId}/data.csv`) | **NO. Not expressible as any lifecycle rule.** |

**`referenced` is the one that is not enforced by storage.** "Still referenced"
is a reference check, and a bucket lifecycle rule cannot perform one — only
application-level cleanup is authoritative for it (`ArtifactCleanupService`,
plus MODEL-FLOW-011-T05's run-level guard). The tag is a label for humans and
audits. A lifecycle rule written against it would delete on schedule, reference
or no reference. This limit is recorded rather than papered over: a retention
scheme that merely looks fully enforced is more dangerous than one that admits
where it is not.

Existing tag-filtered rule: `ds-lake-009b-tmp-expiry` expires objects tagged
`lifecycle=tmp` after 7 days. That tag is separate from and narrower than
`retention=sweepable`; `tag_retention` refuses tmp keys so it can never
overwrite it.

### Operational notes

- **Objects written before this feature are untagged** and no tag-filtered rule
  reaches them. Intentional — it fails in the safe direction (nothing is
  reclaimed by surprise). There was no backfill.
- **There are three write paths, not one.** `put_object_stream` (covering
  `put_frame` / `put_object_bytes`) and `put_json` tag at write time;
  `copy_prefix` mints objects with `copy_object`, which carries the SOURCE's
  tags, so it tags from the DESTINATION key instead — a copy out of `drafts/`
  into a dataset's own namespace is a root change and therefore possibly a
  class change.
- **Presigned uploads cannot be tagged at write time.** Trainer run outputs,
  batch prediction outputs and an inference window's `predictions.parquet` are
  PUT straight to MinIO by a container. They get their class from
  `store.tag_retention(key)` on the first server-side touch afterwards, in
  `artifact_service.presign_run_object` / `presign_prediction_job_object` /
  `presign_inference_window_object`. Remove those calls and those objects go
  permanently untagged.
- **Bucket creation is manual.** `ensure_bucket()` has no runtime caller and
  MinIO is not in `docker-compose`; the local instance (`minio-local`, ports
  9000/9001) was created by hand.
- **`S3_BUCKET_MODEL` in `.env` is unused.** No code reads it, and the `models`
  bucket it names is empty — every model run output lives under `models/` or
  `drafts/` inside `S3_BUCKET`. Delete it or give it a caller; leaving it is how
  the next reader concludes the store is split when it is not.
- **Trainer image changes need a manual rebuild.** Nothing in CI builds
  `images/trainer`, so `run_manifest.json`'s new `gold_bucket` /
  `gold_artifact_id` fields do not appear until the image is rebuilt and its tag
  bumped.

---

## Object Storage Backends (AZURE-BLOB-001)

`ObjectStore` (`apps/python/intergrations/object_store.py`) is the only way into storage. It owns Parquet, key layout and retention. The SDK calls sit behind `StorageBackend`, chosen by `STORAGE_BACKEND`:

- `minio`: local development.
- `azure`: production. Signs in with Microsoft Entra ID, so the app holds no account key. Containers receive user delegation SAS URLs limited to one blob.

Rules on Azure:

- The account must keep a flat namespace, or tags stop driving lifecycle.
- The service identity needs `Storage Blob Data Owner`. Contributor cannot set blob index tags.
- The `lifecycle=tmp` expiry rule is declared in `infra/modules/storage.bicep`, not set at runtime.
- A presigned PUT must send `x-ms-blob-type: BlockBlob`. The trainer sends it from image 1.0.28.

Deployment setup is in `infra/README.md`. Where containers run on Azure is undecided: see `AZURE-HOST-001` in `docs/feature_list_azure_storage.json`.

## Container Job Queue (CONTAINER-QUEUE-001)

Train, score, batch, scheduled-inference and inspect (uploaded-model input read)
containers start only when the host has room. `ContainerDispatchService` (`api/v1/trainning-container/authorized`)
runs two BullMQ queues on Redis.

- **The DB row is the source of truth.** Launch writes the row (`QUEUED`,
  `PENDING`, or `scoringQueuedAt` for score) and adds a job. Job data holds ids
  only, never a token. Losing Redis loses no work: a 60-second sweep re-adds
  waiting rows, and the inference tick re-requests its windows.
- **A job covers admission, not the container's lifetime.** It completes once
  the container has started, so a long training is never seen as a stalled job.
  `concurrency: 1` makes check-then-spawn safe, so nothing slow may run inside
  it. `inference-prep` runs the PI fetch for that reason.
- **Admission** (`lib/container-budget.ts`) compares each mode's reservation
  with the running containers listed from Docker. Host full pauses the queue, so
  the highest-priority job is never overtaken. A workspace at its cap delays
  only its own job. A job bigger than the whole budget fails with the reason.
- **Priority:** live inference and inspect (a person is waiting on Step 1), score,
  batch, train, backfill windows. Train and batch cannot use the slice held for
  inference.
- **Single backend replica and one Docker host**, like every sweep here.

| Setting                                                                | Default                           |
| ---------------------------------------------------------------------- | --------------------------------- |
| `REDIS_URL`, `REDIS_PASSWORD`                                          | required; server-only             |
| `TRAINING_MEMORY_BYTES`, `TRAINING_NANO_CPUS`                          | 4 GiB, 2 CPUs                     |
| `CONTAINER_{SCORE,BATCH}_MEMORY_BYTES`, `CONTAINER_INFER_MEMORY_BYTES` | 2 GiB, 1 GiB                      |
| `CONTAINER_{SCORE,BATCH,INFER}_CPUS`                                   | 1                                 |
| `CONTAINER_INSPECT_CPUS`, `CONTAINER_INSPECT_MEMORY_BYTES`             | 1, 1 GiB                          |
| `CONTAINER_BUDGET_CPUS`, `CONTAINER_BUDGET_MEMORY_BYTES`               | Docker's totals minus the reserve |
| `CONTAINER_HOST_RESERVE_CPUS`, `CONTAINER_HOST_RESERVE_MEMORY_BYTES`   | 1, 1.5 GiB                        |
| `CONTAINER_HELD_CPUS`, `CONTAINER_HELD_MEMORY_BYTES`                   | 1, 1 GiB                          |
| `CONTAINER_MAX_ACTIVE_PER_WORKSPACE`                                   | 2 (train + batch)                 |
| `CONTAINER_QUEUE_MAX_WAIT_MS`                                          | 24 hours                          |

Redis has its own compose network and a password, because training containers
run untrusted code on `monorepo_network`. With Redis down, launches still
succeed and rows wait, but **no container starts** until it returns.

## Uploaded Models (MODEL-IMPORT)

A user can bring a scikit-learn Pipeline trained elsewhere (`.joblib` / `.pkl` /
`.pickle`) into Create Model and deploy it like a platform-trained one. The
six-step flow and its one persistence rule are unchanged: **Save Model is the
only step that creates a `Model`.** Everything before it works on the draft.

```
Step 1  upload bytes ─▶ inspect container reads the input names (a hint)
        pick the PI source + the reference JSON ─▶ raw dataset from its rows
Step 3  check container loads the file, refuses it with a reason or scores it
        on every reference row; reported metrics shown beside measured ones
Step 5  Evaluation, unchanged (reads the same run state a training run writes)
Step 6  Save Model ─▶ version 1 (STAGING)
        admin approves the file ─▶ promote ─▶ schedule ─▶ served
```

- **An imported run is an ordinary run** with `algorithm = 'imported'`. It reuses
  claim, token, container, completion and the manifest, so Evaluation and
  monitoring read it unchanged. `TrainingAlgorithmEnum` does not list it: the
  public draft-run route refuses it, and only the import service launches one.
- **Raw inputs end to end.** The model's own Pipeline preprocesses, so the
  dataset has an identity feature spec (`rawInput: true`), PSI references and
  live drift aggregates are in raw units, and serving and batch pass values
  through without platform scaling (`softsensor_scaling.takes_raw_input`).
- **Container modes.** `imported` (scores the file) and `inspect` (reads its input
  names and count) run in the trainer image like any other mode. The trainer
  refuses a `MODE` it does not know instead of training. `inspect` writes only
  the `ModelImport.inspect*` columns, never `status`, `validation` or approval:
  it is a hint, and the Step 3 check stays the authority.
- **Reference file, no fetch (MODEL-IMPORT-007).** The upload comes with a JSON
  reference file (`docs/model-import-reference.schema.json`, example beside it):
  `schemaVersion`, `target`, `inputs`, `metrics` (`r2`/`rmse`/`mae` required),
  `rows` (`timestamp` + every input and the target, `null` when missing). Step 1
  no longer picks tags or a time range: `POST /model-drafts/:id/import/reference`
  saves the rows through `/v1/preprocess/materialize` (`rows` source, same
  converter as a SQL result) as the import dataset, so the identity spec, PSI
  reference, residual baseline and Save are unchanged. The PI source is still
  picked: the deployed model reads these tags live, and Step 1 checks they exist
  on it. The run is launched with `scoreAllRows` (trainer ≥ 1.0.30), so every
  labelled row is scored. The file's own metrics are kept in the dataset's
  `pipelineConfig.referenceMetrics` and shown in Step 3; the model is saved and
  monitored with the measured ones, never the reported ones. The fetch route
  (`/import/dataset`) still exists but the UI no longer calls it.
- **Evaluation period instead of rows (MODEL-IMPORT-011).** The reference file
  may give `evaluationPeriod` (`start`, `end`, ≤ 366 days, in the past) and an
  optional `interval` in place of `rows`. The backend then reads `inputs` +
  `target` from the picked PI source over that period through the same
  draft-materialize fetch, so the dataset, identity spec, PSI reference,
  check-every-row run and same-rows comparison are identical to the rows path.
  `pipelineConfig.referencePeriod` records it. Example:
  `docs/model-import-reference.period.example.json`.
- **Engineered inputs (MODEL-IMPORT-014).** A reference file may carry a
  `features` recipe (lag / rolling / delta / arith / ratio / log). The PI read is
  then the raw tags behind `inputs`; `/v1/preprocess/artifacts/import-features`
  computes the recipe into a SILVER child (raw + derived columns, unscaled) and
  writes a `rawInput: true` spec that RECORDS the recipe, and that child is the
  FINAL. Live inference already replays a version's recipe before serving, and
  serving/infer skip scaling for `imported`, so nothing else changes. Every
  import dataset now also records `baseTags` + `sourceFetchConfigs`, which a
  live schedule needs (`resolveSourceBinding`); before this an uploaded model
  could not be scheduled. `scripts/model-import/convert_bundle_to_platform.py`
  turns an external bundle (dict + PerBaseSensorFilter + `_lag24h` style
  names) into a plain model + reference JSON with the recipe.
- **Model's own feature names (MODEL-IMPORT-015).** A recipe step may carry
  `output`: `softsensor_scaling.feature_column_name` then names the column
  exactly as the uploaded model was trained (`FIC307.PV_lag24h`), at check
  time, live and in comparisons alike (no saved recipe has the field, so
  their names are unchanged). Step 1 reads the recipe off the model's input
  names when none is given (`_lag{N}h`, `_rmean/_rstd/_rmin/_rmax{N}h`,
  `_diff`, `A_minus_B`; hours → rows of `interval`), so such a model needs
  no renaming; only its base tags are read from PI.
- **Range control (MODEL-IMPORT-016).** A reference file may give `ranges`
  (`{tag: {min, max}}`, inputs or base tags). Input drift is graded on the
  ends of a tag's `psiRefEdges`, so `feature_spec_service.apply_range_control`
  rewrites those edges to the stated range (inner edges kept when they fit,
  `refCounts` recounted, `source: "uploader"`) when the import spec is written;
  every consumer (backend grading, live window aggregates, serving histograms)
  then uses it with no further change.
- **Input order.** A model that recorded its column names is fed in its own
  order, whatever order the reference file lists them in. One fitted on a plain
  array records only a count, so the file's `inputs` order is the model's order
  and cannot be checked.
- **New versions.** An uploaded model is improved by uploading a new file, not by
  retraining (the platform has no pipeline to refit; `triggerRetrainService`
  refuses it). "Upload a new version" opens the same flow with
  `ModelDraft.targetModelId`; Save adds version N+1 (STAGING) in one transaction.
  It goes live through approval and promote like any version.
- **Uploaded versions of a trained model (MODEL-IMPORT-008).** A model trained
  here offers "Upload a new version" in its Retrain tab too. One rule
  (`lib/model-new-version.ts` `newVersionRefusal`), applied when the reference
  file is used in Step 1 and again at Save: same lab tag always; same input set
  only when the current version is itself an upload (a trained version's inputs
  are engineered/scaled features, not comparable to raw tags); and the tags come
  from the model's live schedule source (the schedule is per model, while the
  live feed follows each version's own feature columns). Serving instance,
  approval and the retrain refusal are all decided per VERSION
  (`version.algorithm`), so a model mixing trained and uploaded versions routes
  correctly on promote and rollback; the Retrain tab is replaced by the notice
  only while an uploaded version is live.
- **Comparing a new version (MODEL-IMPORT-009/010).** Steps 3 and 6 of a
  new-version draft compare the upload with the model's live version. Like for
  like where possible: `GET /model-drafts/:id/import/compare` has python replay
  the live version's recipe over the upload's reference rows
  (`/v1/preprocess/reference-compare`), scores the live version on the rows
  both can score through serving (per-version routing), and returns both
  metric sets over the identical rows. Otherwise (no live version, the
  reference lacks a tag its recipe reads, a sequence model) it returns the
  reason and the page shows each version's own figures instead. Writes nothing.
- **Abandoned drafts.** The draft sweeper (`MODEL-FLOW-011`) also deletes the
  upload's objects and the draft's raw import dataset bytes (rows kept, never for
  a saved model). Import datasets are hidden from every dataset list.

| Setting                                      | Default / meaning                                                |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `MODEL_IMPORT_MAX_UPLOAD_MB`                 | 256                                                              |
| `SERVING_IMPORTED_API_URL`                   | empty: uploaded models are refused (503), never sent to `SERVING_API_URL` |
| `SERVING_MODE` (apps/serving)                | `shared` (default) or `imported`                                 |

Trainer image 1.0.29 carries the `imported` and `inspect` modes. An older image
fails both. 1.0.30 adds `scoreAllRows` for reference-file runs; 1.0.29 ignores
it and scores only the later half of the reference rows.

The trust model, the approval gate and the two serving instances are in
`docs/SECURITY.md` §5. Azure runs the isolated instance as
`app-softsensor-serving-imported` (`infra/README.md`).

## Key Architectural Decisions

| Decision       | Choice                                       | Reason                                                |
| -------------- | -------------------------------------------- | ----------------------------------------------------- |
| HTTP adapter   | Fastify over Express                         | Performance; plugin API more explicit                 |
| Token storage  | HttpOnly cookie for refresh, JSON for access | XSS cannot read HttpOnly cookies                      |
| Monorepo tool  | Turborepo + pnpm                             | Shared Prisma package; parallel task pipelines        |
| Client state   | Jotai over Zustand                           | Atomic model fits workspace selector pattern          |
| Styling        | Tailwind v4 CSS-first                        | CSS variables for theming; no runtime style injection |
| Error throwing | `AppException` only                          | Consistent error envelope across all features         |
| Uploaded models | Load only in isolated processes, behind admin approval | A pickle runs its author's code when loaded; see SECURITY.md §5 |
