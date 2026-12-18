# 4. One private library per TinCan account

**Migration scope approved.** Preserve the existing screens and listening features. Limit changes to account isolation, migration and internal TestFlight distribution.

TinCan's original design lets every signed-in account read private feed URLs and remove shows for everyone. To let another listener use the same app and backend safely, each account will own one private library, including when two listeners use the same iPhone.

## TestFlight distribution

Use [internal TestFlight testing](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/) for trusted listeners so builds can be distributed [without TestFlight App Review](https://developer.apple.com/help/app-store-connect/reference/app-uploads/app-build-statuses/). No external group or Apple review account is needed. Each invited listener receives the App Store Connect Marketing role [restricted to TinCan](https://developer.apple.com/help/app-store-connect/manage-your-team/edit-access-to-apps/), without reports or signing resources. This grants some control over TinCan in App Store Connect beyond installing builds.

The administrator's existing group receives all builds. Use a separate internal group for listeners with automatic distribution of all uploads disabled. The release workflow will [grant that group access to builds](https://developer.apple.com/documentation/appstoreconnectapi/post-v1-builds-_id_-relationships-betagroups) automatically only for `main`, including scheduled builds. This keeps experimental builds out of listeners' automatic updates and gives them time to update before [each build expires after 90 days](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/).

## Account access

- TinCan remains invite-only. The administrator creates each listener's account manually. There is no public sign-up, and installing a TestFlight build grants no library access.
- Keep the existing sign-in screen and login credentials. For new accounts, the administrator sets a permanent password using the existing manual process.
- Defer first-login password setup and self-service password recovery until after the migration. Neither feature is required for library isolation.

## Library ownership

- Keep the original account's existing data where possible. Each new account starts with an empty library.
- Two listeners can subscribe to the same feed independently. Saving an older episode, playing it or unsubscribing affects only the listener who took that action.
- The backend must enforce ownership. On the phone, downloads, settings, cached data and unsent listening changes must stay private to the account that created them.
- Explicit sign-out clears downloaded episodes, the cached library and local preferences on that phone. It leaves the listener's cloud library and synced listening state intact. Session expiry alone preserves downloads for the same listener.
- Each listener's Audiobookshelf connection and book progress are private to their TinCan account.

## Migration

Assign the existing library directly to the verified original account. Skip a separate migration backup. The original listener is willing to re-add subscriptions if necessary. Preserve downloads, settings and pending offline changes through the upgrade. Never assign unowned data to whoever signs in first.

Before inviting another listener, check what carried over and report any missing data. Test isolation with two accounts. Both must be able to follow the same show, listen and unsubscribe independently. Check that neither account can read or change the other's data through the backend or after switching accounts on the same phone.
