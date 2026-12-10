# MoPlaSc Privacy Policy

**Effective Date:** December 2026  
**Application Name:** MoPlaSc  
**Bundle / Package Identifier:** `com.moplasc.app`

MoPlaSc is a personal and household financial organization application. MoPlaSc is not a bank, money-transfer provider, or lending institution, and it does not initiate payments or hold regulated funds.

## 1. Information You Provide
- **Account Authentication Data:** Email address, display name, and Firebase Authentication user identifier (`uid`) used strictly to authenticate your account and isolate your workspaces.
- **Manual Financial Records:** Accounts/wallets (names, masks, balances, currencies), transactions, budgets, savings goals, reservations, bills, reminders, debts, repayment records, contacts, and imported statement files or receipt documents that you intentionally record or upload.
- **Optional Camera & Photo Uploads:** When you choose "Take Photo / Receipt" or upload a document, MoPlaSc accesses your camera or photo library solely for that file upload into your private or household document vault.
- **Optional Household Sharing:** Records default to private (`personal`). Only records you explicitly mark as `shared` or workspaces where you invite household members are visible to those invited members under their assigned role permissions.

## 2. Device Security, Offline Storage & Biometrics
- **Hardware-Backed Biometric Unlock:** Face ID / Touch ID / Android BiometricPrompt runs strictly inside your device's operating system (`LocalAuthentication` / `BiometricPrompt`). MoPlaSc never reads, transmits, or stores biometric templates.
- **Encrypted Local Offline Storage:** When offline, transaction drafts and workspace snapshots are encrypted on-device using WebCrypto AES-256-GCM before storage and synced over HTTPS when connectivity returns.
- **No Unencrypted Android Cloud Backup:** Android auto-backup (`android:allowBackup="false"`) is disabled so sensitive local caches are not backed up unencrypted.

## 3. How Data Is Used & Protected
- All network communication between the mobile apps and the MoPlaSc server uses HTTPS/TLS.
- Authentication tokens are verified server-side via Firebase Admin SDK (`Authorization: Bearer <token>`).
- AI Assistant questions and optional PDF parsing requests are processed strictly when you trigger them and are not used for third-party advertising or cross-app tracking.
- MoPlaSc does **not** sell user data, display third-party ads, or embed advertising SDKs.

## 4. Data Retention, Export & Deletion
- You may export an encrypted `.moplasc` workspace backup or CSV reports at any time inside **More -> Settings**.
- You may delete individual accounts, transactions, documents, or offline drafts at any time, or request complete account and workspace deletion from your workspace administrator/support contact.

## 5. Contact
For privacy or data deletion requests, publish and link your live support email and hosted privacy policy URL on this page before submitting to Google Play Console and Apple App Store Connect.
