# MoPlaSc — Android & iOS Mobile Release and Store Guide

## 1. Cross-Platform Architecture Choice: Capacitor 8
MoPlaSc uses **Capacitor 8 (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios`)** wrapping the existing React 19 + TypeScript + Tailwind CSS v4 + Vite 8 application (`com.moplasc.app`).

### Why Capacitor 8 Fits MoPlaSc
1. **100% Shared Business & Financial Logic:** Reuses the exact verified multi-currency math (`src/lib/currency.ts`), pending vs. cleared safe-to-spend metrics (`src/lib/financial-metrics.ts`), offline AES-256-GCM vault (`src/lib/encryption.ts`), and localization (`en`, `rw`, `fr` — 1,781 keys).
2. **Real-Time Multi-Device Backend & Auth:** Web, Android, and iOS apps connect directly to the live MoPlaSc Express + PostgreSQL + WebSocket (`/ws/sync`) backend and Firebase Authentication using strict origin CORS, persistent idempotent API writes (`X-Idempotency-Key`), optimistic locking (`expectedVersion` -> `409 VERSION_CONFLICT`), connected device registration/revocation (`/api/devices/*`), audit trails (`/api/audit-logs`), and sliding-window API/AI rate limiting.
3. **Native Mobile Capabilities Integrated:**
   - **Real-Time Sync & Resume Catch-Up:** First-message authenticated `/ws/sync` client (`src/lib/sync-client.ts`) with exponential backoff + automatic `appStateChange` foreground catch-up (`GET /api/sync/status`).
   - **Offline Queue & Auto-Sync:** `@capacitor/network` + AES-256-GCM encrypted `@capacitor/preferences` / IndexedDB queue (`src/lib/offline-queue.ts`) with duplicate-safe `X-Idempotency-Key` replay (`src/lib/idempotency.ts`).
   - **Biometric App Lock & Device Security:** `@capgo/capacitor-native-biometric` (Face ID / Touch ID / Android BiometricPrompt with `AccessControl.BIOMETRY_ANY`) and Settings remote session sign-out (`POST /api/devices/:deviceId/revoke`).
   - **Camera Receipt Capture:** `@capacitor/camera` inside **More -> Documents & Imports**.
   - **Local & Push Reminder Hooks:** `@capacitor/local-notifications` + `@capacitor/push-notifications` synced with MoPlaSc bills, debts, reminders, and daily check-in time.
   - **Native Navigation, Share Sheet, Status Bar, Keyboard & Haptics:** Android hardware back-button routing (`@capacitor/app` -> closes modals, navigates sub-sections back to Home, or minimizes cleanly on Home), `@capacitor/share`, `@capacitor/status-bar`, `@capacitor/keyboard`, `@capacitor/haptics`, `@capacitor/splash-screen`, and `moplasc://` deep-link routing.

---

## 2. Environment & Syncing Web Assets
The web bundle builds with Vite (`npm run build`) and syncs into `android/` and `ios/` via Capacitor:

```bash
npm run cap:sync
```

- **Web Hosting (`PORT=3000`):** Uses same-origin relative `/api/*` requests (`getApiBaseUrl()` returns `''`) and derives `ws://`/`wss://` from `window.location`.
- **Native Android & iOS Builds:** `Capacitor.isNativePlatform()` automatically resolves API and WebSocket requests to `VITE_API_BASE_URL` or the live production origin (`https://ais-pre-2msc4bjwmbwd7spp2dfo4h-840950640123.europe-west2.run.app` in `src/lib/api.ts` and `src/lib/sync-client.ts`).
- **Assets Regeneration:** Branded icons & light/dark splash screens live in `assets/` and regenerate via `npm run cap:assets`.

---

## 3. Building the Android Release (Google Play Store)
> **Host Requirement:** Final signed `.aab` / `.apk` compilation requires Android SDK + JDK 17+ + Gradle (run locally in Android Studio or a CI runner with Android SDK installed; not present in the Linux web container).

### Steps to Build & Sign `.aab`
1. Sync latest web build into Android:
   ```bash
   npm run cap:sync:android
   ```
2. Open `android/` in **Android Studio** (or configure `android/key.properties` for CLI signing):
   ```bash
   npx cap open android
   ```
3. Generate an upload keystore (keep private, never commit to git):
   ```bash
   keytool -genkey -v -keystore moplasc-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias moplasc
   ```
4. Configure release signing in `android/app/build.gradle` (reading keystore credentials from environment variables or `key.properties` outside git), increment `versionCode` and `versionName` (`1.0.0`), and run:
   ```bash
   cd android && ./gradlew bundleRelease
   ```
   Output: `android/app/build/outputs/bundle/release/app-release.aab`
5. *(Optional Push Notifications)* Download `google-services.json` for `com.moplasc.app` from Firebase Console and place at `android/app/google-services.json`.

### Android Manifest Verification Checklist
- `applicationId`: `com.moplasc.app`
- `minSdkVersion`: `24`, `targetSdkVersion`: `36`
- `android:allowBackup="false"`
- Permissions declared: `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA`, `POST_NOTIFICATIONS`, `USE_BIOMETRIC`
- Deep links: `moplasc://` scheme configured on `.MainActivity`

---

## 4. Building the iOS Release (Apple App Store / TestFlight)
> **Host Requirement:** Final `.ipa` archive compilation requires **macOS + Xcode 16+** and an Apple Developer account (Swift Package Manager dependencies are pre-configured in `ios/App/CapApp-SPM`; not compilable on Linux).

### Steps to Build & Upload via Xcode
1. Sync latest web build into iOS:
   ```bash
   npm run cap:sync:ios
   ```
2. Open the Xcode project on macOS:
   ```bash
   npx cap open ios
   ```
3. In Xcode (**App -> Signing & Capabilities**):
   - Select your Apple Developer **Team** and set **Bundle Identifier** to `com.moplasc.app`.
   - Enable **Push Notifications** capability (only when APNs key is configured in Apple Developer & Firebase Console) and **Associated Domains** if adding universal links later.
4. *(Optional Google Sign-In Native Redirect / APNs Push)* Add your iOS `GoogleService-Info.plist` into `ios/App/App/` if configuring native APNs or iOS Firebase client.
5. Set **Any iOS Device (arm64)** as target -> **Product -> Archive** -> **Distribute App -> App Store Connect / TestFlight**.

### iOS `Info.plist` Privacy & Compliance Checklist
- `CFBundleDisplayName`: `MoPlaSc`
- `NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSFaceIDUsageDescription` configured
- `ITSAppUsesNonExemptEncryption`: `false`
- `CFBundleURLTypes`: `moplasc` URL scheme registered

---

## 5. Store Listing Copy & Metadata

### Short Description (<= 80 chars)
`Simple daily money tracker, budgets, debts & bills for you and your family.`

### Full Store Description
MoPlaSc helps individuals and households organize their money clearly—without complicated banking jargon.

- **Know What Is Safe to Spend:** See your real account balances minus reserved money, while keeping expected/pending income separate until confirmed.
- **Fast Manual Entry:** Log expenses, income, transfers, or end-of-day batches in seconds across Cash, Bank, Mobile Money, and Digital Wallets.
- **Debts, Repayments & Reminders:** Track who owes you and who you owe, split installments, share friendly repayment reminders, and receive local due-date alerts.
- **Budgets, Goals & Forecasting:** Plan monthly budgets, savings goals, bills, and future cashflow scenarios with multi-currency support (`RWF`, `USD`, `EUR`, `GBP`, `CAD`, `CHF`, `AUD`, `JPY`).
- **Works Offline & Stays Private:** Save transactions offline with AES-256-GCM device encryption, lock access with Face ID / Fingerprint, and keep personal records private or share selected workspaces with family.
- **Multilingual:** Full support in English, Kinyarwanda, and French.

### Keywords (App Store, <= 100 chars)
`budget,expense tracker,household finance,money manager,debt tracker,savings,mobile money,RWF,bills`

### Screenshot Capture Matrix (Recommended)
1. **Home Overview:** Available to Spend, pending vs. cleared notice, Daily Check-In
2. **Quick Add & Batch Entry:** Fast manual expense logging & offline draft badge
3. **Accounts & Reserved Money:** Cash, Mobile Money, Bank & active reservations
4. **Debts & Repayments:** Payable/receivable schedule + Share Sheet reminder
5. **Budgets, Goals & Forecast:** Monthly progress & scenario forecast
6. **Security & Receipts:** Biometric Face ID/Fingerprint lock & receipt photo vault

---

## 6. Play Console Data Safety & Apple App Privacy Labels
- **Data Linked to User:**
  - *Contact Info (Email Address, Name)* & *User ID* — App Functionality & Account Management (Firebase Auth).
  - *Financial Info & User Content* (manually entered balances, transactions, budgets, debts, uploaded receipts) — App Functionality (stored in PostgreSQL under user/household scope).
- **Device-Only Security (Not Collected/Transmitted):**
  - *Biometric Data* — Verified locally by iOS LocalAuthentication / Android BiometricPrompt; never leaves device.
- **Data Sharing & Tracking:**
  - **No third-party data sharing for ads or marketing.**
  - **No cross-app tracking (`NSUserTrackingUsageDescription` not required).**
- **Data Encryption & Deletion:**
  - All API traffic encrypted in transit via HTTPS/TLS.
  - Users can delete records and request account deletion; export `.moplasc` encrypted backups anytime.
