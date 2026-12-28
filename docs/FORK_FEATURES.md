# Fork features

Everything this fork adds or changes compared with upstream SplitPro at `b2863e6` (28 April 2026).
Recorded from `main` at `40f68f1`, before merging newer upstream code. This is the checklist for
the final check: every line must be tried in a real browser, in both settlement modes.

Paths are relative to `src/` unless they start with `prisma/`, `public/` or a repo-level file.

## 1. Settlement mode

`SETTLEMENT_MODE=accumulated` (default) keeps running balances. `per_expense` settles each
expense on its own and never nets one against another.

- [ ] `/balances` in `per_expense`: list of unsettled expenses instead of friend balances
- [ ] Group page, Balances tab in `per_expense`: the group's unsettled expenses
- [ ] Debtor sees "Settle for me"; payer sees "Mark settled" for each debtor
- [ ] Payer cannot settle their own row; strangers cannot settle anyone
- [ ] Balance totals, group balances and friend balances are empty in `per_expense`
- [ ] The simplify-debts switch and the "my balance" summary are hidden in `per_expense`
- [ ] Leaving, archiving or deleting a group, and removing a member, use unsettled shares in `per_expense`
- [ ] Settlements and currency conversions never appear as unsettled expenses

Files: `env.ts`, `server/api/routers/{expense,group,user,admin}.ts`,
`components/Expense/UnsettledExpenseList.tsx`, `pages/balances.tsx`, `pages/groups/[groupId].tsx`.
Procedures: `expense.getSettlementMode`, `getUnsettledExpenses`, `settleExpenseForUser`.
Table: `ExpenseParticipant.settledAt`
(`prisma/migrations/20260506120000_add_settled_at_to_expense_participant`).
Tests: `tests/perExpense.test.ts`. It tests copies of the logic, not the real procedures.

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
- [ ] Each reminder is sent once; the payer is never reminded

Files: `instrumentation.ts`, `server/api/services/notificationService.ts` (`checkPaymentReminders`),
`server/mailer.ts` (`sendPaymentReminderEmail`).
Table: `PaymentReminder` (`prisma/migrations/20260617120000_add_payment_reminder`). Tests: none.

## 4. Bill reminders

Account > Bill Reminders (`/account/bill-reminders`).

- [ ] Create a personal or group reminder, one-off or recurring
- [ ] Recurrence: monthly, quarterly, half-yearly, yearly, or every N days
- [ ] Choose which group members share the bill
- [ ] "Enter amount" turns the bill into an equally split expense
- [ ] Skip a cycle, update the next due date, dismiss, delete
- [ ] States: upcoming, past due, needs next date, completed
- [ ] Notifications before, on and after the due date (3, 7 and 14 days overdue)
- [ ] Account > Debug info can send a test bill notification

Files: `pages/account/bill-reminders.tsx`, `components/Account/BillReminders/BillReminders.tsx`,
`components/Account/DebugInfo.tsx`, `lib/billReminder.ts`, `server/api/routers/billReminder.ts`,
`server/api/services/billReminderService.ts`, `instrumentation.ts`.
Tables: `BillReminder`, `BillReminderMember`, `BillReminderNotification`
(`prisma/migrations/20260715000000_bill_reminders`, `20260722000000_bill_reminder_recurrence_interval`).
Tests: `tests/billReminder.test.ts`, `billReminderService.test.ts`,
`billReminderTestNotification.test.ts`, `billRemindersNoDrawerNesting.test.ts`.

## 5. Admin panel

Account > Admin Panel, for users with `isAdmin`. Everyone else is redirected or refused.

- [ ] `/admin`: totals, recent users, recent expenses
- [ ] `/admin/users`: search, delete, grant or remove admin, resend verification email
- [ ] `/admin/groups` and `/admin/groups/[groupId]`: search, rename, members, owner, delete
- [ ] `/admin/expenses`: search, view participants, delete
- [ ] `/admin/settings`: turn registrations off, force a settlement, pending invites

Files: `pages/admin/**`, `components/Admin/AdminLayout.tsx`, `server/api/routers/admin.ts`,
`server/api/trpc.ts` (`adminProcedure`), `server/auth.ts`.
Data: `User.isAdmin` (`prisma/migrations/20260617200000_add_admin_field`),
`AppMetadata` key `registrations_disabled`. Tests: none.

## 6. Monthly statistics

- [ ] Charts by category, personal and group totals, biggest expense

**Not reachable today.** `919641e` ("fix: remove stats") took it off `/balances`. The component and
the procedure still exist.

Files: `components/Expense/MonthlyStats.tsx` (uses `recharts`). Procedure: `expense.getMonthlyStats`.
Tests: none.

## 7. Accent colours

Account > Accent color.

- [ ] Seven colours: default, blue, purple, lime, red, orange, yellow
- [ ] Saved per user and applied on every screen, including after signing in elsewhere

Files: `lib/accentColor.ts`, `components/Account/AccentColorPicker.tsx`, `styles/globals.css`,
`pages/_app.tsx`, `server/auth.ts`.
Data: `User.accentColor` (`prisma/migrations/20260713120000_add_accent_color`).
Tests: `tests/accentColor.test.ts`.

## 8. Group invite QR code

Group page > Add members.

- [ ] QR code opens the group's join link

Files: `components/group/InviteQrCode.tsx`, `components/group/AddMembers.tsx` (`qrcode.react`).
Tests: none.

## 9. Comments

Bottom of every expense page.

- [ ] Add a comment (up to 1000 characters) and delete your own
- [ ] New comments appear without reloading (checked every 15 seconds)
- [ ] Comments are read-only on a deleted expense
- [ ] People involved in the expense are notified

Files: `components/Expense/ExpenseComments.tsx`, `server/api/routers/expense.ts`
(`addComment`, `deleteComment`), `server/api/services/notificationService.ts`.
Data: existing `ExpenseNote` table plus an index
(`prisma/migrations/20261027000000_expense_note_index`). Tests: none.

## 10. Restore deleted expenses

- [ ] A deleted expense has a Restore button; both halves of a currency conversion come back

Files: `components/Expense/ExpenseDetails.tsx` and the expense pages,
`server/api/services/splitService.ts` (`restoreExpense`). Procedure: `expense.restoreExpense`.
Tests: none.

## 11. Activity search

- [ ] Search box on `/activity` matches expense name, payer name or email, and group name

Files: `components/Activity/ActivitySearch.tsx`, `lib/activitySearch.ts`, `pages/activity.tsx`.
Tests: `tests/activitySearch.test.ts`.

## 12. Guests in group expenses

- [ ] People outside the group can be added to a group expense
- [ ] Guests are listed on the group page; a guest can open the expense but gets no link to the group
- [ ] Members of your groups appear in your friends list

Files: `components/AddExpense/{SelectUserOrGroup,UserInput}.tsx`, `store/addStore.ts`,
`server/api/routers/{group,user}.ts`. Tests: `tests/addStore.test.ts`.

## 13. iPhone and layout fixes

- [ ] Bottom navigation clears the home indicator and has a solid background
- [ ] Focusing an input does not zoom the page
- [ ] Taller, rounded inputs; full-width buttons in confirmation dialogs

Files: `styles/globals.css`, `components/Layout/MainLayout.tsx`, `components/ui/{input,drawer}.tsx`,
`components/SimpleConfirmationDialog.tsx`, `pages/_app.tsx`.

## 14. Smaller choices

- [ ] AUD is the default currency
- [ ] `/home` redirects to sign-in
- [ ] Category picker shows its label and a category is required
- [ ] Settlements show the time as well as the date
- [ ] Account page has no language picker, GitHub star, sponsor, review or Splitwise import rows
- [ ] No Sponsor button on the add-expense page
- [ ] Push failures are logged with details and missing VAPID keys are reported
- [ ] Migrations are split safely around `$$` blocks (`migrations/splitSqlStatements.ts` and its test)
- [ ] Images are published to GHCR only (`.github/workflows/{docker-publish.yml,publish.yaml}`)
- [ ] `docker-compose.example.yml`

## Problems already present on `main`

Found while recording the above; not caused by the merge.

1. `/account/bill-reminders` shows raw keys such as `navigation.balances` and logs a hydration error.
2. Editing an expense, even just its name, clears every `settledAt` on it, because participants are
   deleted and recreated without it.
3. In `accumulated` mode settling up does not set `settledAt`, so payment reminders keep going.
4. Payment reminders quote the whole expense amount, not the person's share.
5. Deleting a user in the admin panel erases every expense they paid or added, changing other
   people's balances.
6. "Force settle balance" has no effect on balances in `accumulated` mode.
7. Bill due dates use the server's time zone. On a UTC server, a date picked in Melbourne counts as
   the day before.
