# Fork features

Everything this fork adds or changes compared with upstream SplitPro at `0c3acca`, merged in
December 2026. Use it as the checklist after each merge: try every line in a real browser, in both
settlement modes.

Paths are relative to `src/` unless they start with `prisma/`, `public/` or a repo-level file.

## 1. Settlement mode

`SETTLEMENT_MODE=accumulated` (default) keeps running balances. `per_expense` settles each
expense on its own and never nets one against another.

- [ ] `/balances` in `per_expense`: list of unsettled expenses instead of friend balances
- [ ] Group page, Balances tab in `per_expense`: the group's unsettled expenses
- [ ] Debtor sees "Settle for me"; payer sees "Mark settled" for each debtor
- [ ] Payer cannot settle their own row; strangers cannot settle anyone
- [ ] Friend page in `per_expense`: the unsettled expenses shared with that friend
- [ ] Balance totals, group balances and friend balances are empty in `per_expense`
- [ ] No Settle up button in `per_expense`; the server also rejects lump-sum payments and conversions
- [ ] Editing an expense keeps a share paid unless its amount, the payer or the currency changes
- [ ] The simplify-debts switch and the "my balance" summary are hidden in `per_expense`
- [ ] Leaving, archiving or deleting a group, and removing a member, use unsettled shares in `per_expense`
- [ ] Settlements and currency conversions never appear as unsettled expenses

Files: `env.ts`, `server/api/routers/{expense,group,user,admin}.ts`,
`components/Expense/UnsettledExpenseList.tsx`, `pages/balances.tsx`, `pages/groups/[groupId].tsx`.
Procedures: `expense.getSettlementMode`, `getUnsettledExpenses`, `settleExpenseForUser`.
Table: `ExpenseParticipant.settledAt`
(`prisma/migrations/20260506120000_add_settled_at_to_expense_participant`).
Tests: `tests/integration/perExpenseMode.integration.test.ts`, `tests/e2e/per-expense.spec.ts`
(`pnpm test:e2e:per-expense`), and `tests/perExpense.test.ts`, which tests copies of the logic.

## 2. Settle and unsettle from the expense page

Reached from any expense: `/expenses/[id]`, `/groups/[id]/expenses/[id]`, `/balances/[id]/expenses/[id]`.

- [ ] Debtor can settle their own share
- [ ] Only the payer can undo a settled share
- [ ] Settled shares read "paid" with date and time; the payer reads "got" once everyone has paid
- [ ] The debtor is notified when a share is unsettled

Files: `components/Expense/ExpenseDetails.tsx`, `server/api/services/notificationService.ts`.
Procedure: `expense.unsettleExpenseForUser`.

## 3. Payment reminders

Background job, hourly. No screen.

- [ ] Push to people with an unpaid share on days 1, 3, 5, 7, 10, 15, 20, 25 and 30, then daily
- [ ] Email as well from day 10
- [ ] At most one push and one email per person per day, covering every expense due that day
- [ ] Push and email quote the person's own share
- [ ] Sent from 9 am in `RECURRENCE_TIME_ZONE`, counting calendar days
- [ ] Each reminder is sent once and missed days are not caught up; the payer is never reminded
- [ ] Skipped: anyone who no longer owes that payer, anyone owed a refund, deleted accounts

Files: `instrumentation.ts`, `server/api/services/notificationService.ts` (`sendDuePaymentReminders`),
`server/mailer.ts` (`sendPaymentReminderEmail`,
`sendCombinedPaymentReminderEmail`).
Table: `PaymentReminder` (`prisma/migrations/20260617120000_add_payment_reminder`).
Tests: `tests/integration/paymentReminders.integration.test.ts`.

## 4. Bill reminders

Account > Bill Reminders (`/account/bill-reminders`).

- [ ] Create a personal or group reminder, one-off or recurring
- [ ] Recurrence: monthly, quarterly, half-yearly, yearly, or every N days
- [ ] Choose which group members share the bill
- [ ] "Enter amount" turns the bill into an equally split expense
- [ ] Skip a cycle, update the next due date, dismiss, delete
- [ ] States: upcoming, past due, needs next date, completed
- [ ] Notifications before, on and after the due date (3, 7 and 14 days overdue)
- [ ] Days follow `RECURRENCE_TIME_ZONE`, also across daylight saving; notifications go out from 9 am
- [ ] Account > Debug info can send a test bill notification

Files: `pages/account/bill-reminders.tsx`, `components/Account/BillReminders/BillReminders.tsx`,
`components/Account/DebugInfo.tsx`, `lib/billReminder.ts`, `server/api/routers/billReminder.ts`,
`server/api/services/billReminderService.ts`, `instrumentation.ts`.
Tables: `BillReminder`, `BillReminderMember`, `BillReminderNotification`
(`prisma/migrations/20260715000000_bill_reminders`, `20260722000000_bill_reminder_recurrence_interval`).
Tests: `tests/billReminder.test.ts`, `billReminderService.test.ts`,
`billReminderTestNotification.test.ts`, `billRemindersNoDrawerNesting.test.ts`,
`melbourneTimeZone.test.ts`, `integration/billReminderTimeZone.integration.test.ts`.

## 5. Admin panel

Account > Admin Panel, for users with `isAdmin`. Everyone else is redirected or refused.

- [ ] `/admin`: totals, recent users, recent expenses
- [ ] `/admin/users`: search, delete, grant or remove admin, resend verification email
- [ ] `/admin/groups` and `/admin/groups/[groupId]`: search, rename, members, owner, delete
- [ ] `/admin/expenses`: search, view participants, delete
- [ ] `/admin/settings`: turn registrations off, pending invites
- [ ] Force settle, only in `per_expense`: settles what the two owe each other, never a third person
- [ ] Deleting a user keeps shared history, and is blocked with a list of debts while any are open

Files: `pages/admin/**`, `components/Admin/AdminLayout.tsx`, `server/api/routers/admin.ts`,
`server/api/trpc.ts` (`adminProcedure`), `server/auth.ts`.
Data: `User.isAdmin` (`prisma/migrations/20260617200000_add_admin_field`),
`AppMetadata` key `registrations_disabled`. Tests: `tests/integration/admin.integration.test.ts`.

## 6. Accent colours

Account > Accent color.

- [ ] Seven colours: default, blue, purple, lime, red, orange, yellow
- [ ] Saved per user and applied on every screen, including after signing in elsewhere

Files: `lib/accentColor.ts`, `components/Account/AccentColorPicker.tsx`, `styles/globals.css`,
`pages/_app.tsx`, `server/auth.ts`.
Data: `User.accentColor` (`prisma/migrations/20260713120000_add_accent_color`).
Tests: `tests/accentColor.test.ts`.

## 7. Group invite QR code

Group page > Add members.

- [ ] QR code sits inside upstream's Add members drawer and opens the group's join link

Files: `components/group/InviteQrCode.tsx`, `components/group/AddMembers.tsx` (`qrcode.react`).
Tests: none.

## 8. Comments

Bottom of every expense page.

- [ ] Add a comment (up to 5000 characters) and delete your own
- [ ] New comments appear without reloading (checked every 15 seconds)
- [ ] Comments are read-only on a deleted expense
- [ ] People involved in the expense are notified

Files: `components/Expense/ExpenseComments.tsx`, `server/api/routers/expense.ts`
(`addComment`, `deleteComment`), `server/api/services/notificationService.ts`.
Data: existing `ExpenseNote` table plus an index
(`prisma/migrations/20261027000000_expense_note_index`).

## 9. Restore deleted expenses

- [ ] A deleted expense has a Restore button; both halves of a currency conversion come back

Files: `components/Expense/RestoreExpense.tsx` and the expense pages,
`server/api/services/splitService.ts` (`restoreExpense`). Procedure: `expense.restoreExpense`.
Tests: none.

## 10. Activity search

- [ ] Search box on `/activity`, now upstream's server-side search, with this fork's "No matching
      activity" message

Files: `pages/activity.tsx`. Tests: `tests/e2e/search.spec.ts`.

## 11. Guests in group expenses

- [ ] Group members, and nobody else, can add people outside the group to a group expense
- [ ] A guest sees only expenses they have a share in: not the group, its members or other expenses
- [ ] Simplified debts never pair a guest with someone they shared no expense with
- [ ] Guests are listed on the group page; a guest can open the expense but gets no link to the group
- [ ] Members of your groups appear in your friends list

Files: `components/AddExpense/{SelectUserOrGroup,UserInput}.tsx`, `store/addStore.ts`,
`server/api/routers/{expense,group,user}.ts`.
Tests: `tests/addStore.test.ts`, `tests/integration/guests.integration.test.ts`.

## 12. iPhone and layout fixes

- [ ] Bottom navigation sits just above the home indicator, without a large gap, and is solid
- [ ] A tapped tab lights up straight away. Add and Account open without waiting for the server:
      they are prebuilt, and `useAppSettings` loads the server's settings once
- [ ] Focusing an input does not zoom the page
- [ ] Taller, rounded inputs; full-width buttons in confirmation dialogs

Files: `styles/globals.css`, `components/Layout/MainLayout.tsx`, `components/ui/{input,drawer}.tsx`,
`components/SimpleConfirmationDialog.tsx`, `hooks/useAppSettings.ts`, `pages/{_app,add,account}.tsx`.
Tests: `components/Layout/MainLayout.test.tsx`.

## 13. Smaller choices

- [ ] Only AUD and INR are offered, and AUD is the default (`lib/supportedCurrencies.ts`)
- [ ] The public REST API and API keys are turned off (`server/api/restApi.ts`)
- [ ] `/home` redirects to sign-in
- [ ] Category picker shows its label and a category is required
- [ ] Settlements show the time as well as the date
- [ ] Signing in lasts 365 days (`server/auth.ts`)
- [ ] Deleting your own account is blocked, with a list of who with, while anything is owed either way
- [ ] Account page has no language picker, GitHub star, sponsor, review or Splitwise import rows
- [ ] No Sponsor button on the add-expense page
- [ ] Push failures are logged with details and missing VAPID keys are reported
- [ ] Migrations are split safely around `$$` blocks (`migrations/splitSqlStatements.ts` and its test)
- [ ] Images are published to GHCR only (`.github/workflows/{docker-publish.yml,publish.yaml}`)
- [ ] `docker-compose.example.yml`

## 14. Password and passkey sign-in

All optional. Emailed codes and providers work as before, and nobody was signed out by the update.

- [ ] Sign-in page: emailed code first, then "Log in with password" and "Use a passkey". The typed
      email stays when switching
- [ ] The browser suggests passkeys on the email field, where it supports that
- [ ] A failed password sign-in shows one message, whatever the reason
- [ ] "Forgot password?" emails a link that works once, for 30 minutes. Opening it changes nothing
- [ ] Account, "Sign-in and security": password, passkeys and "Sign out everywhere else"
- [ ] Changing any of these first asks for an emailed code, the password or a passkey, which lasts 10
      minutes. An email reports every change
- [ ] Resetting a password signs out every session. Changing it keeps only the current one. Signing
      out a device also stops its push notifications until it signs in again
- [ ] The last way to sign in can't be removed
- [ ] Emailed codes have 6 digits, last 10 minutes, allow 5 wrong tries and are replaced by the next.
      The link in the same email lasts 24 hours and works once
- [ ] With registrations off, no provider can create an account either. Members can still invite
      people by email
- [ ] A provider account is linked only when its email matches, never to whoever is signed in

Good to know:

- **Passkeys belong to the domain in `NEXTAUTH_URL`.** If the app's address changes, they all stop
  working. People then sign in another way and add new ones.
- Passkeys need `https` (or `localhost`) and a domain name. Otherwise the app hides them.
- Set `TRUSTED_PROXIES` behind a reverse proxy. Without it, attempts are limited per account but not
  per IP address, and the server logs a warning.
- Without a mail server, "Forgot password" is hidden. Someone who only uses a provider then can't
  confirm it's them, so they can't add a password or passkey. The settings page says so.
- With `OAUTH_AUTO_REDIRECT`, people go straight to the provider and never see these options.
- Tokens and codes are stored only as hashes, and passwords as argon2id hashes in `UserPassword`.
  Never select these tables' secrets for the browser (`secrets.integration.test.ts` checks).

Files: `server/signIn/*`, `server/api/routers/security.ts`, `server/auth.ts`,
`pages/api/{sign-in,password-reset}/*`, `pages/api/auth/[...nextauth].ts`,
`pages/auth/{signin,forgot-password,reset-password}.tsx`, `pages/account/security.tsx`,
`components/{SignIn,Account/Security}/*`, `hooks/{usePasskeySignIn,usePushSubscriptionSync}.ts`.
Tables: `LoginCode`, `UserPassword`, `PasswordResetToken`, `Passkey`, `PasskeyChallenge`,
`SessionConfirmation`, `AuthAttempt` (`prisma/migrations/202612291*`).
Tests: `tests/integration/{session,loginCode,registrations,password,resetLink,passkey,secrets}.integration.test.ts`,
`tests/e2e/{sign-in,security}.spec.ts`.

## Known limits

1. A refund share in `per_expense` can only be settled with Force settle in the admin panel. Until
   then it stops its group from being archived, and either person's account from being deleted.
