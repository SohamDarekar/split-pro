# Architecture of the fork

How the parts this fork adds work. Figures 1 to 3 are in the [README](../README.md).

## The life of an expense

```mermaid
stateDiagram-v2
    state "Expense in use" as active {
        state "Share unpaid" as unpaid
        state "Share settled" as settled
        state "Fully settled" as full
        [*] --> unpaid: added and split
        unpaid --> unpaid: reminders sent
        unpaid --> settled: settled
        settled --> unpaid: unsettled or changed
        settled --> full: every share settled
        full --> unpaid: unsettled or changed
    }
    state "Deleted" as deleted
    active --> deleted: deleted
    deleted --> active: restored
```

**Figure 4.** What happens to each person's share. Restoring a deleted expense returns it to the state it was in.

- The person who owes the share, or the payer, can settle it. Only the payer can unsettle it. Changing
  its amount, the payer or the currency also makes it unpaid again.
- "Settled" is one date, `ExpenseParticipant.settledAt`. "Fully settled" isn't stored: it means every share owed to the payer has a date.
- Marking a share settled doesn't change balances in `accumulated` mode. There, a recorded payment does.
- Reminders go out from 9 am in `RECURRENCE_TIME_ZONE`, and count calendar days since the expense was added.

## Signing in

```mermaid
sequenceDiagram
    actor P as Person
    participant S as Server
    participant D as Database
    participant M as Mail server
    alt Emailed code
        P->>S: Email address
        S->>D: Save hashes of a code and a link
        S->>M: Send both
        M-->>P: Email
        P->>S: 6-digit code
        S->>D: Check the code, then use it up
        S-->>P: One-minute sign-in link, opened at once
    else Password
        P->>S: Email address and password
        S->>D: Check the argon2id hash
    else Passkey
        P->>S: Ask for a challenge
        S-->>P: Challenge, usable once
        P->>S: Challenge signed by the device
        S->>D: Check it with the saved public key
    end
    S->>D: Create a Session row
    S-->>P: Session cookie, up to 365 days
```

**Figure 5.** Three ways in, one kind of session. Links in emails and providers such as Google end the same way.

- NextAuth creates the session for codes, links and providers. `createUserSession` creates the same row and cookie for passwords and passkeys.
- Every method limits attempts, per account and per IP address. The counts are in the database, so they survive a restart.
- Changing a password or passkey first asks you to prove who you are again. That lasts 10 minutes and is kept in `SessionConfirmation`.

## What I added to the database

```mermaid
erDiagram
    Expense ||--o{ ExpenseParticipant : "split into"
    User ||--o{ ExpenseParticipant : "owes or is owed"
    Expense ||--o{ PaymentReminder : "reminded about"
    User ||--o{ PaymentReminder : receives
    User ||--o{ BillReminder : creates
    Group |o--o{ BillReminder : "may belong to"
    BillReminder |o--o| Expense : "can become"
    BillReminder ||--o{ BillReminderMember : "shared by"
    User ||--o{ BillReminderMember : "takes part"
    BillReminder ||--o{ BillReminderNotification : sent
    User ||--o{ BillReminderNotification : receives
    User ||--o| UserPassword : "may have"
    User ||--o{ PasswordResetToken : requests
    User ||--o{ Passkey : registers
    User |o--o{ PasskeyChallenge : "may be for"
    User ||--o{ Session : "signed in"
    Session ||--o| SessionConfirmation : "recently confirmed"
    ExpenseParticipant {
        datetime settledAt "added by this fork"
    }
    PaymentReminder {
        uuid expenseId PK
        int userId PK
        int dayOffset PK
    }
    BillReminderNotification {
        int billReminderId PK
        int userId PK
        int dayOffset PK
    }
    User {
        boolean isAdmin "added by this fork"
        string accentColor "added by this fork"
    }
```

**Figure 6.** `User`, `Group`, `Expense`, `ExpenseParticipant` and `Session` are the original's. The other tables are new.

- Two more new tables stand alone: `LoginCode` holds hashed codes, and `AuthAttempt` counts sign-in attempts.
- The three-part keys on the reminder tables mean the database refuses to record the same reminder twice.
- Passwords are apart from `User` because many queries send whole users to the browser.

The figures are Mermaid, in this file and the README. Figure 2 is an SVG in [`docs/images`](images), once for light and once for dark themes.
