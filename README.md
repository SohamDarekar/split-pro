# SplitPro, with per-expense settling

A self-hosted app for sharing expenses, where a household can choose to settle each expense on its own instead of through one running balance.

[![Integration tests](https://github.com/SohamDarekar/split-pro/actions/workflows/test-integration.yml/badge.svg?branch=main)](https://github.com/SohamDarekar/split-pro/actions/workflows/test-integration.yml)
[![Browser tests](https://github.com/SohamDarekar/split-pro/actions/workflows/test-e2e.yml/badge.svg?branch=main)](https://github.com/SohamDarekar/split-pro/actions/workflows/test-e2e.yml)
[![Production Docker tests](https://github.com/SohamDarekar/split-pro/actions/workflows/test-production-compose.yml/badge.svg?branch=main)](https://github.com/SohamDarekar/split-pro/actions/workflows/test-production-compose.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

> **This is a fork of [SplitPro by oss-apps](https://github.com/oss-apps/split-pro)**, an open source alternative to Splitwise. The original team built the app: expenses, groups, splitting, currencies, recurring expenses and much more. This page covers what I added.

<p align="center">
  <img src="docs/images/unsettled-expenses.webp" width="32%" alt="Balances screen listing unsettled expenses, each with its own button to settle it">
  <img src="docs/images/expense-details.webp" width="32%" alt="Expense screen showing who has paid their share of an electricity bill, with comments below">
  <img src="docs/images/sign-in.webp" width="32%" alt="Sign-in screen offering an emailed code, a password or a passkey">
</p>

**Figure 1.** Unsettled expenses, one expense with its shares, and signing in. All names and amounts are invented.

<details>
<summary>More screens</summary>

<p align="center">
  <img src="docs/images/group-unsettled.webp" width="32%" alt="Group screen listing the group's unsettled expenses">
  <img src="docs/images/bill-reminders.webp" width="32%" alt="Bill reminders, one past due with buttons to enter the amount or skip it, and three upcoming">
  <img src="docs/images/running-balances.webp" width="32%" alt="Balances screen in accumulated mode, with one running balance per person">
</p>
<p align="center">
  <img src="docs/images/security.webp" width="32%" alt="Security screen for setting a password, adding passkeys and signing out other devices">
  <img src="docs/images/admin.webp" width="32%" alt="Admin panel with totals and links to manage users, groups, expenses and settings">
  <img src="docs/images/accent-colours.webp" width="32%" alt="Accent colour picker with seven colours">
</p>

A group's unsettled expenses, bill reminders, running balances in `accumulated` mode, sign-in settings, the admin panel and accent colours.

</details>

## Why I forked it

I wanted an open source alternative to Splitwise, and SplitPro was a great start. What my housemates and I needed was to settle each expense on its own, so I forked it to add [Settlement Mode](#settlement-mode-explained).

We use it regularly for rent, groceries and other shared costs. Huge thanks to the SplitPro team for the app this is built on.

## What I added

**Settlement Mode** is the main one. The original nets everything two people owe each other into one balance. With `SETTLEMENT_MODE=per_expense`, every expense keeps its own list of who has paid, so you can match each bank transfer to the bill it was for. [See the worked example](#settlement-mode-explained). Figure 1 shows it on the left.

### Settling up

- **Settle one share:** someone who owes money marks their share paid, or the payer does it for them. The payer can undo it, and the other person is told.
- **Restore a deleted expense:** brings back an expense deleted by mistake, including both halves of a currency conversion.
- **Guests:** add someone to one group expense without adding them to the group. They see only the expenses they have a share in.

### Reminders

- **Unpaid shares:** a push notification on days 1, 3, 5, 7, 10, 15, 20, 25 and 30, then daily, with an email as well from day 10. Everything due is combined, so nobody gets more than one push and one email about it a day.
- **Bills:** a reminder for a bill whose amount you don't know yet, once or repeating. When it arrives, enter the amount and it becomes a shared expense.

### Sign-in

- **Passwords and passkeys:** both optional. The original has emailed sign-in and providers such as Google, which still work here.
- **Safer emailed codes:** 6 digits, valid for 10 minutes and 5 wrong tries, with a growing wait after repeated attempts.
- **Your devices:** sign out everywhere else, and get an email whenever a password or passkey changes.

### Admin

- **Admin panel:** search and manage users, groups and expenses from a phone, without opening the database.
- **Close registrations:** stop new accounts with a switch, without a restart.
- **Force settle:** in `per_expense`, clear everything two people owe each other in one currency.

### Interface

- **Accent colours:** seven, saved to your account, so they follow you to each device.
- **Group invite QR code:** people nearby can join by scanning it.
- **iPhone fix:** the page no longer zooms when you tap a field.
- **Quick navigation:** the tab you tap lights up straight away, and Add and Account open without waiting for the server.

The full list, with files and tests, is in [docs/FORK_FEATURES.md](docs/FORK_FEATURES.md).

## Settlement Mode explained

Asha and Ben share three expenses, each split equally:

| Expense         | Total | Paid by | Share owed         |
| --------------- | ----- | ------- | ------------------ |
| Groceries       | A$60  | Asha    | Ben owes Asha A$30 |
| Internet        | A$80  | Ben     | Asha owes Ben A$40 |
| Concert tickets | A$50  | Asha    | Ben owes Asha A$25 |

- In `accumulated`, the default, these become one balance: 30 + 25 − 40, so **Ben owes Asha A$15**.
- In `per_expense`, they stay **three separate debts** of A$30, A$40 and A$25. Paying one leaves the other two as they were.

Figure 2 shows both side by side.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/settlement-modes-dark.svg">
  <img src="docs/images/settlement-modes-light.svg" width="100%" alt="The three expenses in both modes. Accumulated: one balance, Ben owes Asha A$15, cleared by one payment. Per expense: Ben owes Asha A$30 for groceries, Asha owes Ben A$40 for internet and Ben owes Asha A$25 for concert tickets, each paid separately.">
</picture>

**Figure 2.** The same expenses netted into one balance, and settled one by one.

**Which to choose**

- `accumulated` suits people who settle now and then and want the fewest payments. It also has lump-sum payments, simplified group debts and currency conversion of balances, which `per_expense` turns off.
- `per_expense` suits people who pay each bill as it comes and want to see which ones are still open. It means more payments.

**Switching later**

The mode is one setting for the whole server. Switching doesn't change or delete anything, but each mode keeps its own record of what's been paid:

- **To `per_expense`:** lump-sum payments aren't matched to expenses, so expenses you've already squared up show as unpaid until you mark them settled.
- **To `accumulated`:** shares marked as paid still count towards the balance, so record a payment for them. The settle button is on the expense page in this mode too, but it only marks the share. It doesn't change the balance.

Settle up before you switch, and expect to tidy up afterwards.

## This fork and the original

|                  | This fork                                                                     | Original SplitPro                      |
| ---------------- | ----------------------------------------------------------------------------- | -------------------------------------- |
| Settling         | Running balance, or expense by expense                                        | Running balance                        |
| Reminders to pay | Push and email                                                                | No                                     |
| Bill reminders   | Yes                                                                           | No                                     |
| Sign-in          | Email, providers, password, passkey                                           | Email, providers                       |
| Admin panel      | Yes                                                                           | No                                     |
| Currencies       | [AUD and INR only](src/lib/supportedCurrencies.ts), unless you edit that file | **All the usual ones**                 |
| Public REST API  | Turned off, as it doesn't know `per_expense`                                  | **Yes**                                |
| Splitwise import | Not linked in the menus                                                       | **Yes**                                |
| Docker images    | `linux/amd64`, built from each push                                           | **`amd64` and `arm64`, with releases** |
| Maintained by    | One person                                                                    | **A team and community**               |

If you don't need the first five rows, use [the original](https://github.com/oss-apps/split-pro).

## How it works

One Next.js server and one PostgreSQL database do everything (Figure 3).

```mermaid
flowchart TB
    browser["Browser or installed app"]
    subgraph server["Next.js server"]
        pages["Pages and tRPC API"]
        signin["Sign-in"]
        timers["Hourly reminder checks"]
    end
    subgraph pg["PostgreSQL"]
        data[("Expenses, shares, sessions")]
        cron["pg_cron: adds recurring expenses"]
    end
    mail["Email: codes and reminders"]
    push["Push: expenses and reminders"]
    browser --> pages
    browser --> signin
    pages --> data
    signin --> data
    timers --> data
    cron --> data
    signin --> mail
    timers --> mail
    timers --> push
    pages --> push
```

**Figure 3.** The parts of the app. Recurring expenses are created inside the database, and reminders are sent by the server.

**A share knows whether it's paid.** `per_expense` needed no separate ledger, only a `settledAt` date on each person's share of an expense. An expense can then be partly paid, undoing a payment clears one date, and a share stays paid when someone fixes a typo in the expense. If its amount, payer or currency changes, it goes back to unpaid.

**Reminders are recorded before they're sent.** For unpaid shares, the server locks the person's row, checks whether they've had a reminder today, and saves today's before sending anything. Two servers checking at once can't both send. If sending fails, that reminder is missed rather than repeated.

**A password or passkey ends in the same kind of session as an emailed code.** Each creates the session row and cookie the original already used, so adding them signed nobody out and the rest of the app didn't change.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has diagrams of the life of an expense, signing in and the tables I added.

## Run it

You need Docker with Compose, an `amd64` computer, and a mail server or a sign-in provider such as Google. Without one of those, nobody can sign in.

1. Get the two files into a new folder:

   ```bash
   mkdir splitpro && cd splitpro
   curl -o docker-compose.yml https://raw.githubusercontent.com/SohamDarekar/split-pro/main/docker-compose.example.yml
   curl -o .env https://raw.githubusercontent.com/SohamDarekar/split-pro/main/.env.example
   ```

2. Change these in `.env`:

   | Variable                                                                                             | Set it to                                                                               |
   | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
   | `POSTGRES_PASSWORD`                                                                                  | A password of your own. Letters and digits only, as it becomes part of an address       |
   | `NEXTAUTH_SECRET`                                                                                    | The output of `openssl rand -base64 32`                                                 |
   | `NEXTAUTH_URL`                                                                                       | The address people will open. Passkeys need `https`, or `localhost`                     |
   | `FROM_EMAIL`, `EMAIL_SERVER_HOST`, `EMAIL_SERVER_PORT`, `EMAIL_SERVER_USER`, `EMAIL_SERVER_PASSWORD` | Your mail server. For Google instead, set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` |
   | `RECURRENCE_TIME_ZONE`                                                                               | Your time zone, such as `Australia/Melbourne`                                           |
   | `SETTLEMENT_MODE`                                                                                    | `accumulated` or `per_expense`                                                          |

3. Start it, then open <http://localhost:3000> and sign in:

   ```bash
   docker compose up -d
   ```

4. Make yourself the first admin, using your own email address:

   ```bash
   docker compose exec splitpro-db psql -U postgres -d splitpro \
     -c "UPDATE \"User\" SET \"isAdmin\" = true WHERE email = 'you@example.com';"
   ```

   The admin panel is then under Account. Admins can add others from there.

Push notifications need a pair of keys, and a reverse proxy needs `TRUSTED_PROXIES`. Both are in [docs/CONFIGURATION.md](docs/CONFIGURATION.md) and [.env.example](.env.example). Back up the database before each update.

**Coming from the original, or an older version of this fork?** Set `cron.timezone` in PostgreSQL to your time zone before the first start, as the example Compose file does. [Otherwise recurring expenses can move by a day](docs/RECURRING_TRANSACTIONS.md#upgrading-existing-recurrences).

## Development

You need Node.js 22, pnpm and Docker.

```bash
git clone https://github.com/SohamDarekar/split-pro.git && cd split-pro
cp .env.example .env    # then switch DATABASE_URL to the localhost line
pnpm d                  # install, start PostgreSQL, migrate, run on http://localhost:3000
pnpm db:seed            # optional sample data
```

Signing in needs a mail server here too. [Mailpit](https://mailpit.axllent.org) catches the emails on your own computer.

```bash
pnpm lint && pnpm tsc --noEmit                 # lint and types
pnpm test                                      # unit tests
pnpm test:db:up && pnpm test:integration       # against a throwaway PostgreSQL
pnpm exec playwright install chromium          # once, for the browser tests
pnpm test:e2e:db:up && pnpm test:e2e           # in Chromium
pnpm test:e2e:per-expense                      # per_expense screens
pnpm test:docker --e2e                         # against the production Docker image
```

[docs/testing-strategy.md](docs/testing-strategy.md) explains each kind of test.

## Staying up to date with the original

This fork includes the original up to commit [`0c3acca`](https://github.com/oss-apps/split-pro/commit/0c3acca77e33f6f2a7e3210c8663c072bf4bcc67) (21 December 2026). To bring in later changes:

```bash
git remote add upstream https://github.com/oss-apps/split-pro.git
git fetch upstream
git switch -c upstream-sync
git merge upstream/main
```

Resolve conflicts, run every test above, then work through [docs/FORK_FEATURES.md](docs/FORK_FEATURES.md) in both settlement modes. Never rename or edit a migration that has already run.

## Licence and credits

[MIT](LICENSE), copyright (c) 2024 OSS Apps, the same as the original.

Thank you to the maintainers and contributors of [SplitPro](https://github.com/oss-apps/split-pro), and to its translators on [Weblate](https://hosted.weblate.org/projects/splitpro/).
