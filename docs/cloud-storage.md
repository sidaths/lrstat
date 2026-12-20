# Cloud Storage (Bring Your Own Storage)

LRStat supports optional, zero-backend cloud storage so you can keep `.lrstat` snapshots and workspaces in your own Google Drive account and access them across devices.

## How It Works

- **Google Drive (`drive.file` scope):** LRStat requests only `https://www.googleapis.com/auth/drive.file`, which limits access exclusively to files and folders created by LRStat (or explicitly opened with LRStat).
- **Drive folder layout:**
  - `LRStat/` (`appProperties.lrstatRole = "root"`)
  - `LRStat/Snapshots/` (`appProperties.lrstatRole = "snapshots"`) — multiple `.lrstat` Parquet snapshots (`appProperties.lrstatKind = "snapshot"`)
  - `LRStat/Workspaces/` (`appProperties.lrstatRole = "workspaces"`) — multiple workspace files (`.lrstat-workspace`, `appProperties.lrstatKind = "workspace"`)
- **Zero cold-load network requests:** Google Identity Services (`https://accounts.google.com/gsi/client`) is only loaded after the user clicks **Sign in with Google** (or **Reconnect**).
- **Cross-tab session persistence & 1-click reconnect:** Short-lived (~1 hour) OAuth access tokens (`lrstat.cloud.session.v1`) and the remembered account (`lrstat.cloud.account.v1`) are stored in `localStorage` so sessions persist across tabs and sync on sign-in/sign-out. When a token expires, the expired token is cleared while the remembered email provides a `hint` (`prompt: ''`) for 1-click reconnection; explicit sign-out clears both entries. Local OPFS and workspace data remain unaffected.

## Configuring `VITE_GOOGLE_CLIENT_ID`

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Enable the **Google Drive API** under *APIs & Services → Library*.
3. Configure the **OAuth consent screen** (*External* or *Internal*):
   - Add the non-sensitive scope `https://www.googleapis.com/auth/drive.file`.
   - Set the privacy policy URL to `https://lrstat.com/privacy.html`.
   - Add test users while the app is in Testing mode, or submit for standard verification for public access.
4. Create an **OAuth client ID** of type **Web application**:
   - **Authorized JavaScript origins:**
     - `http://localhost:5173` (Vite dev)
     - `http://127.0.0.1:4173` (Vite preview, if testing locally)
     - `https://lrstat.com` (production)
   - No client secret is used in browser-only SPAs.
5. Create `.env.local` (gitignored and never committed) in `source/`:
   ```sh
   VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ```
6. Rebuild (`npm run build`) before deploying (`npm run deploy:hosting`).

## Adding Future Providers

The UI and `useCloudStorage` hook talk only to the `CloudStorageProvider` interface in `src/lib/cloudStorage/types.ts`. Additional BYOS providers (such as Dropbox, OneDrive, or a local synced folder via File System Access API) can be added by implementing `CloudStorageProvider` and registering it in `src/lib/cloudStorage/registry.ts`.
