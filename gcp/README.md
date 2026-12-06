# ShotStats — Google App Engine + Cloud Storage Deployment Guide

This directory contains the blueprint for hosting ShotStats on **Google App Engine (Standard, Node.js 22, F1)** backed by a **private Google Cloud Storage (GCS)** bucket and protected by **Google Identity-Aware Proxy (IAP)**.

Because all `.lrcat` parsing, DuckDB analytics, and snapshot generation still run 100% client-side in your browser, App Engine only needs to serve the built static bundle (`dist/`) and mint short-lived (15-minute) v4 GCS signed URLs for your compact `.shotstats` snapshot and `workspace.json`.

---

## 1. Prerequisites

- [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) authenticated to your project:
  ```bash
  gcloud auth login
  gcloud config set project YOUR_GCP_PROJECT_ID
  ```
- Node.js 22+ installed locally.
- App Engine initialized in your project (choose a region close to you, e.g., `us-central`):
  ```bash
  gcloud app create --region=us-central
  ```

---

## 2. Create a Private GCS Bucket

Create a private bucket with uniform bucket-level access (no public access):

```bash
export GCS_BUCKET="your-shotstats-bucket"

gcloud storage buckets create "gs://${GCS_BUCKET}" \
  --location=us-central1 \
  --uniform-bucket-level-access \
  --public-access-prevention
```

Update `GCS_BUCKET` in `gcp/app.yaml` to match your bucket name.

---

## 3. Configure GCS CORS for Browser Signed URLs

`CloudGcsStore` (`src/lib/snapshotStore.ts`) fetches and uploads the `.shotstats` snapshot **directly between your browser and GCS** using the v4 signed URLs minted by `gcp/server.mjs`. Configure CORS on the bucket to allow `GET` and `PUT` from your App Engine origin:

```bash
cat <<'EOF' > /tmp/shotstats-cors.json
[
  {
    "origin": ["https://YOUR_GCP_PROJECT_ID.uc.r.appspot.com"],
    "method": ["GET", "PUT", "HEAD", "OPTIONS"],
    "responseHeader": ["Content-Type", "Content-Length", "ETag"],
    "maxAgeSeconds": 3600
  }
]
EOF

gcloud storage buckets update "gs://${GCS_BUCKET}" \
  --cors-file=/tmp/shotstats-cors.json
```

*(Replace `.uc.r.appspot.com` with your region's App Engine domain if you did not use `us-central`, or add `http://localhost:8080` while testing locally.)*

---

## 4. Grant App Engine Service Account Permissions

App Engine Standard uses Application Default Credentials without a local private key file. To mint v4 signed URLs via IAM `signBlob` and read/write snapshot objects, grant the App Engine default service account (`YOUR_GCP_PROJECT_ID@appspot.gserviceaccount.com`) storage object permissions on the bucket and Token Creator on itself:

```bash
export PROJECT_ID="$(gcloud config get-value project)"
export APP_SA="${PROJECT_ID}@appspot.gserviceaccount.com"

gcloud storage buckets add-iam-policy-binding "gs://${GCS_BUCKET}" \
  --member="serviceAccount:${APP_SA}" \
  --role="roles/storage.objectAdmin"

gcloud iam service-accounts add-iam-policy-binding "${APP_SA}" \
  --member="serviceAccount:${APP_SA}" \
  --role="roles/iam.serviceAccountTokenCreator"
```

*(Ensure the IAM Service Account Credentials API is enabled: `gcloud services enable iamcredentials.googleapis.com`.)*

---

## 5. Install `@google-cloud/storage` for Deploy

`package.json` keeps client-side dependencies minimal. Install `@google-cloud/storage` so it is available to `gcp/server.mjs` when App Engine builds the Node.js runtime:

```bash
npm install @google-cloud/storage
```

---

## 6. Enable Google IAP on App Engine

To ensure only you (the owner) can access your photo library and API endpoints:

1. In the Google Cloud Console, open **APIs & Services → OAuth consent screen**, configure an **Internal** (Workspace) or **External (Testing)** consent screen, and add your Google account as a test user if External.
2. Open **Security → Identity-Aware Proxy (IAP)**, enable IAP for **App Engine app**, and add your Google account email with the **IAP-secured Web App User** (`roles/iap.httpsResourceAccessor`) role.
3. Keep `REQUIRE_IAP: "true"` in `gcp/app.yaml` so `gcp/server.mjs` rejects any request missing the `x-goog-authenticated-user-email` header injected by IAP. Optionally set `ALLOWED_IAP_EMAIL: "you@example.com"` in `gcp/app.yaml` as an extra defense-in-depth check.

---

## 7. Build and Deploy

From the `source/` directory:

```bash
npm run build && gcloud app deploy gcp/app.yaml
```

> **Note:** `gcloud app deploy gcp/app.yaml` uses the directory containing `app.yaml` as the deployment source root unless `app.yaml` is at the repository root or `dist/` and `package.json` are present alongside it. If you prefer deploying straight from `source/`, copy or symlink `gcp/app.yaml` to `source/app.yaml` (updating `entrypoint: node gcp/server.mjs`), or copy `dist/` and `package.json` into a temporary staging folder with `gcp/`.

---

## 8. Local Testing

To test `gcp/server.mjs` locally against your GCS bucket without IAP headers:

```bash
npm run build
GCS_BUCKET="your-shotstats-bucket" REQUIRE_IAP="false" node gcp/server.mjs
```

Then open <http://localhost:8080>. Make sure `gcloud auth application-default login` has been run (or `GOOGLE_APPLICATION_CREDENTIALS` is set to a service account key with `storage.objectAdmin`) so local signed URL generation succeeds.
