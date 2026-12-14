# Trans-Sas Shop (client mobile app)

The iOS and Android shop app for Trans-Sas clients. Built with Expo (SDK 58) and Expo Router.
It talks only to the management API's `/api/v1/app` routes (`apps/api/src/modules/client-app.ts`).

- Browsing needs no account. Ordering needs a sign-in: a 6-digit code emailed to the client, or Sign in with Apple.
- An order becomes a **draft proforma** in the management app (marked "App"). Staff check it and issue it;
  the client then sees "Confirmed", can download the proforma PDF, and pays by MoMo, transfer, cheque or on delivery.
- The cart and saved items live on the phone. Prices are always re-read by the server when an order is placed.
- Clients can delete their account in the app (Account → Delete account), as Apple requires.

## Run it on your phone while developing

```sh
cd apps/mobile
pnpm start            # then scan the QR code with Expo Go (iPhone camera or the Expo Go app)
```

To try it against another API, set `EXPO_PUBLIC_API_URL` (for example `http://192.168.1.20:4000/api/v1`).

## Builds with EAS

One-time: `npm i -g eas-cli`, then `eas login` and, in this folder, `eas init` (links the project to your Expo account).

| What | Command |
| --- | --- |
| Android test app (APK to install directly) | `eas build -p android --profile preview` |
| iPhone test app (needs the Apple Developer account; registers your iPhone) | `eas device:create`, then `eas build -p ios --profile preview` |
| App Store build and upload to TestFlight | `eas build -p ios --profile production`, then `eas submit -p ios` |
| Play Store build | `eas build -p android --profile production` |

Build numbers go up automatically (`appVersionSource: remote`). Change `version` in `app.json` for each store release.

## Before submitting to the App Store

1. Set on the API (Vercel, `trans-sas-mgt-api`): `APP_REVIEW_EMAIL` and `APP_REVIEW_CODE` (a demo account and its fixed
   6-digit code for Apple's reviewers), and `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (a Sign in with Apple key, used
   to revoke Apple sign-ins when an account is deleted). `APPLE_BUNDLE_ID` defaults to `com.transsas.shop`.
2. In App Store Connect: the privacy policy URL is `https://www.trans-sas.com/privacy`; give the review account's email and code
   in "Sign-in required"; answer App Privacy as: contact info (name, email, phone, address), and purchases/order history,
   linked to the user, used for app functionality, not for tracking.
3. Screenshots: 6.9" iPhone and 13" iPad (the app supports iPad).
