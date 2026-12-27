# Google Drive storage

LRStat can save a `.lrstat` snapshot or a workspace file directly from
your browser to your Google Drive. In **More actions → Google Drive**,
sign in and choose **Load from Google Drive** or **Save to Google Drive**.
The dialog puts the selected operation first. Switch between **Snapshots**
and **Workspaces** to see the relevant files and save options. The **On
this device** group in the menu has the local import and export commands.
The Drive group appears when the build has a Google OAuth client ID.

- **Snapshots** contain derived catalog metadata, potentially including
  filenames, capture dates and GPS coordinates. Saving a snapshot uploads
  that file to Drive. Opening your Lightroom catalog reads the original
  `.lrcat` locally.
- **Workspaces** save dashboards and chart layouts, dashboard navigation,
  saved selections, theme, cleanup rules, lens decisions and lens
  specifications in a `.lrstat-workspace` file. Dashboard and chart counts
  in Drive include all saved custom boards. Loading shows a replacement
  preview in the browser. Confirm to apply the file and keep a local copy
  of the previous workspace. An omitted section keeps its current settings. Importing a chart list from an older file updates the
  original Custom Board and keeps other boards. Local import accepts
  `.lrstat-workspace` and legacy `.json` files, including
  `.lrstat-workspace.json`. The Drive picker lists legacy files that LRStat
  previously saved as workspaces.

LRStat creates the `LRStat/Snapshots` and `LRStat/Workspaces` folders in
Drive. The app requests Google's [per-file access scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)
(`drive.file`). LRStat lists the files it marks as snapshots and workspaces.
**Replace** keeps the Drive filename. **Trash** moves the selected file to
Drive's Trash, where it can be recovered using Drive. LRStat compares the
listed file version with Drive immediately before Replace or Trash and
stops if it has changed. A separate client can still make an edit after
that check. LRStat blocks Replace on files marked with a newer workspace
format. When using older versions of LRStat on another device, save your
upgraded workspace as a new Drive file to keep the older copy available.

A successful save or Trash action is reported independently of a file list
refresh. Use **Retry list** if the list fails. If Drive cannot confirm a
save or a move to Trash, use **Check Drive file list** and inspect the
result before repeating the action. For a move to Trash, also look in
Drive's Trash.

## Sign-in and browser storage

Google Identity Services loads when you sign in, reconnect, or disconnect.
A fresh, signed-out visit makes no Drive or Google Identity requests. A
returning visit can display your remembered profile picture from Google.
The Drive file list is requested when you open the Drive dialog.

LRStat uses `localStorage` to share your short-lived access token (typically
valid for about an hour) and remembered account across tabs and reloads.
This lets a returning visit open Drive without another Google prompt while
the token is valid. Scripts running on the same site can read browser
storage. If the browser blocks local storage, you can connect for the
current tab. When the token expires or Drive rejects it, **Reconnect**
asks Google for a new token and passes your remembered email.

Google sets the [user access token lifetime](https://docs.cloud.google.com/docs/authentication/token-types#user-access-tokens).
LRStat uses the full `expires_in` returned at sign-in, subject to earlier
revocation. Reloading or opening a second tab keeps the original deadline.
The browser-only [token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model#token_expiration)
requires a user action to request another token. LRStat does not keep a
refresh token. A server exchanging authorization codes and storing refresh
tokens would be a separate design and would change the privacy model.

- **Sign out** clears the saved Drive connection and remembered account
  from this browser. It leaves the Google authorization in place.
- **Disconnect Google Drive** asks Google to revoke LRStat's access and
  signs you out locally when Google confirms the revocation. If your
  session expired, reconnect first or remove LRStat from your
  [Google Account connections](https://myaccount.google.com/connections).
- **Clear Cached Catalog** removes the cached catalog. Your workspace settings and
  Drive connection stay in the browser.

## Configure a build

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Under **APIs & Services → Library**, enable the **Google Drive API**.
3. Configure the OAuth consent screen with the
   `https://www.googleapis.com/auth/drive.file` scope and set the privacy
   policy URL to `https://lrstat.com/privacy.html`. Add test users while
   the OAuth app is in Testing mode.
4. Create a **Web application** OAuth client ID and add the JavaScript
   origins where you run LRStat. Common origins are `http://localhost:5173`
   for Vite, `http://127.0.0.1:4173` for preview and `https://lrstat.com`
   for production.
5. Create `.env.local` in the repository root next to `package.json`. The
   browser uses a client ID and requires no client secret.
   ```sh
   VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ```
6. Rebuild with `npm run build`. Run the local Drive regression tests with
   `node --test scripts/test-drive.mjs` and Chrome installed. The tests
   simulate Google Identity and Drive.
