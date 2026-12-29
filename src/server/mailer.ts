import { type Transporter, createTransport } from 'nodemailer';

import { env } from '~/env';
import { escapeHtml } from '~/lib/utils';

import { sendToDiscord } from './service-notification';

// oxlint-disable-next-line init-declarations
let transporter: Transporter;

export const mailServerConfig = {
  host: env.EMAIL_SERVER_HOST,
  port: parseInt(env.EMAIL_SERVER_PORT ?? ''),
  auth: { user: env.EMAIL_SERVER_USER, pass: env.EMAIL_SERVER_PASSWORD },
  tls: {
    rejectUnauthorized: env.NODE_ENV !== 'development' ? env.EMAIL_TLS_REJECT_UNAUTHORIZED : false,
  },
};

/** Browser tests run the development server, but send to a test mail server. */
const logsEmailsOnly = () => 'development' === env.NODE_ENV && !env.TEST_MODE;

const getTransporter = () => {
  if (transporter) {
    return transporter;
  }

  if (!mailServerConfig.host) {
    return undefined;
  }

  const transport = {
    ...mailServerConfig,
    secure: 465 === mailServerConfig.port,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  };

  transporter = createTransport(transport);
  return transporter;
};

export async function sendSignUpEmail(email: string, url: string, code: string) {
  const { host } = new URL(url);

  if (logsEmailsOnly()) {
    console.log('Sign in link : ', email, url, code);
    return true;
  }

  const subject = 'Sign in to SplitPro';
  const text = `Hey,\n\nYou can sign in to SplitPro by clicking the below URL:\n${url}\n\nYou can also use this code within 10 minutes: ${code}\n\nThanks,\nSplitPro Team`;
  const html = `<p>Hey,</p> <p>You can sign in to SplitPro by clicking the below URL:</p><p><a href="${url}">Sign in to ${host}</a></p><p>You can also use this code within 10 minutes: <b>${code}</b></p><br /><br /><p>Thanks,</p><br/>SplitPro Team</p>`;

  return await sendMail(email, subject, text, html);
}

export async function sendConfirmationEmail(email: string, code: string) {
  if (logsEmailsOnly()) {
    console.log('Confirmation code: ', email, code);
    return true;
  }

  const subject = "Confirm it's you on SplitPro";
  const explanation =
    "Use this code within 10 minutes to change how you sign in to SplitPro. If you didn't ask for it, someone may be using a device where you're signed in.";
  const text = `Hey,\n\n${explanation}\n\n${code}\n\nThanks,\nSplitPro Team`;
  const html = `<p>Hey,</p><p>${explanation}</p><p><b>${code}</b></p><p>Thanks,<br/>SplitPro Team</p>`;

  return await sendMail(email, subject, text, html);
}

export async function sendPasswordResetEmail(email: string, url: string) {
  if (logsEmailsOnly()) {
    console.log('Password reset link: ', email, url);
    return true;
  }

  const subject = 'Choose a new SplitPro password';
  const explanation =
    'Use this link within 30 minutes to choose a new password. It works once, and signs you out on all your devices.';
  const ignore = "If you didn't ask for this, you can ignore it. Nothing has changed.";
  const text = `Hey,\n\n${explanation}\n${url}\n\n${ignore}\n\nThanks,\nSplitPro Team`;
  const html = `<p>Hey,</p><p>${explanation}</p><p><a href="${url}">Choose a new password</a></p><p>${ignore}</p><p>Thanks,<br/>SplitPro Team</p>`;

  return await sendMail(email, subject, text, html);
}

const SECURITY_CHANGES = {
  password_added: 'A password was added to your account.',
  password_changed: 'Your password was changed, and your other devices were signed out.',
  password_reset:
    'Your password was reset with an emailed link, and all your devices were signed out.',
  passkey_added: 'A passkey was added to your account.',
  passkey_removed: 'A passkey was removed from your account.',
  passkey_renamed: 'A passkey on your account was renamed.',
  password_removed: 'The password was removed from your account.',
} as const;

export type SecurityChange = keyof typeof SECURITY_CHANGES;

/** Tells someone that a way to sign in to their account changed, in case it wasn't them. */
export async function sendSecurityEmail(email: string, change: SecurityChange) {
  if (logsEmailsOnly()) {
    console.log('Security email: ', email, change);
    return true;
  }

  const url = new URL('/account/security', env.NEXTAUTH_URL).toString();
  const subject = 'Your SplitPro sign-in settings changed';
  const warning =
    "If this wasn't you, sign in with an emailed code, check your settings and sign out everywhere else:";
  const text = `Hey,\n\n${SECURITY_CHANGES[change]}\n\n${warning}\n${url}\n\nThanks,\nSplitPro Team`;
  const html = `<p>Hey,</p><p>${SECURITY_CHANGES[change]}</p><p>${warning}</p><p><a href="${url}">Sign-in and security</a></p><p>Thanks,<br/>SplitPro Team</p>`;

  return await sendMail(email, subject, text, html);
}

export async function sendInviteEmail(email: string, name: string) {
  if (!env.ENABLE_SENDING_INVITES) {
    throw new Error('Sending invites is not enabled');
  }

  const { host } = new URL(env.NEXTAUTH_URL);

  if (logsEmailsOnly()) {
    console.log('Sending invite email', email, name);
    return true;
  }

  const subject = 'Invitation to SplitPro';
  const text = `Hey,\n\nYou have been invited to SplitPro by ${name}. It's a completely open source free alternative to splitwise. You can sign in to SplitPro by clicking the below URL:\n${env.NEXTAUTH_URL}\n\nThanks,\nSplitPro Team`;
  const html = `<p>Hey,</p> <p>You have been invited to SplitPro by ${escapeHtml(name)}. It's a completely open source free alternative to splitwise. You can sign in to SplitPro by clicking the below URL:</p><p><a href="${env.NEXTAUTH_URL}">Sign in to ${host}</a></p><br><p>Thanks,<br/>SplitPro Team</p>`;

  return await sendMail(email, subject, text, html);
}

export async function sendFeedbackEmail(
  feedback: string,
  user: { name?: string | null; email?: string | null },
) {
  console.log('Received feedback from: ', user.email, 'Feedback: ', feedback);

  if (!env.FEEDBACK_EMAIL) {
    return;
  }

  const subject = `Feedback received on SplitPro from ${user.name}`;
  const text = `Feedback created by ${user.name} :\n\nFeedback: ${feedback}\n\nemail: ${user.email}`;

  await sendMail(env.FEEDBACK_EMAIL, subject, text, text, user.email ?? undefined);
}

interface PaymentReminderDetails {
  recipientName: string;
  payerName: string;
  expenseName: string;
  /** What the recipient owes, never the full amount of the bill. */
  share: string;
  daysOutstanding: number;
}

const getPaymentReminderCopy = ({
  recipientName,
  payerName,
  expenseName,
  share,
  daysOutstanding,
}: PaymentReminderDetails) => {
  if (daysOutstanding <= 3) {
    return {
      subject: `Friendly reminder: ${payerName} paid for "${expenseName}", your share is ${share}`,
      greeting: `Hey ${recipientName},`,
      body: `Just a quick heads-up — ${payerName} covered "${expenseName}" ${daysOutstanding === 1 ? 'yesterday' : `${daysOutstanding} days ago`} and hasn't been reimbursed for your share of ${share} yet.\n\nWhenever you get a chance, it would be great if you could settle up!`,
      closing: `No rush, but sooner is always appreciated.\n\nCheers,\nSplitPro Team`,
    };
  }
  if (daysOutstanding <= 7) {
    return {
      subject: `Reminder: You owe ${payerName} ${share} for "${expenseName}"`,
      greeting: `Hi ${recipientName},`,
      body: `This is a gentle reminder that ${payerName} paid for "${expenseName}" ${daysOutstanding} days ago and is still waiting for your share of ${share}.\n\nPlease take a moment to settle this when you can.`,
      closing: `Thanks for your attention to this.\n\nBest,\nSplitPro Team`,
    };
  }
  if (daysOutstanding < 10) {
    return {
      subject: `Action needed: Reimburse ${payerName} ${share} for "${expenseName}"`,
      greeting: `Hi ${recipientName},`,
      body: `A week has passed since ${payerName} paid for "${expenseName}" on your behalf. Your share of ${share} is still outstanding.\n\nWe kindly ask that you settle this payment at your earliest convenience.`,
      closing: `Please don't delay further.\n\nRegards,\nSplitPro Team`,
    };
  }
  if (daysOutstanding < 20) {
    return {
      subject: `Overdue: ${share} owed to ${payerName} for "${expenseName}"`,
      greeting: `Hi ${recipientName},`,
      body: `${payerName} paid for "${expenseName}" ${daysOutstanding} days ago. Your share of ${share} is now significantly overdue.\n\nWe strongly urge you to reimburse ${payerName} immediately. Leaving payments unresolved for this long puts a strain on your shared finances.`,
      closing: `Please settle this today.\n\nSplitPro Team`,
    };
  }
  return {
    subject: `URGENT: ${daysOutstanding}-day overdue payment of ${share} to ${payerName}`,
    greeting: `${recipientName},`,
    body: `${payerName} paid for "${expenseName}" ${daysOutstanding} days ago. Your share of ${share} is seriously overdue and has not been addressed.\n\nYou must settle this payment immediately. ${payerName} has been waiting ${daysOutstanding} days for reimbursement — this is unacceptable and damaging to your relationship.`,
    closing: `Settle this now.\n\nSplitPro Team`,
  };
};

export async function sendPaymentReminderEmail(
  email: string,
  params: {
    recipientName: string;
    payerName: string;
    expenseName: string;
    /** What the recipient owes, never the full amount of the bill. */
    share: string;
    expenseUrl: string;
    daysOutstanding: number;
  },
) {
  const { expenseUrl } = params;
  const { subject, greeting, body, closing } = getPaymentReminderCopy(params);
  const text = `${greeting}\n\n${body}\n\n${closing}\n\nView expense: ${expenseUrl}`;
  const html = `
    <p>${escapeHtml(greeting)}</p>
    <p>${escapeHtml(body).replace(/\n/g, '<br/>')}</p>
    <p><a href="${expenseUrl}" style="background:#4f46e5;color:white;padding:10px 20px;border-radius:6px;text-decoration:none;display:inline-block;margin:8px 0;">View Expense</a></p>
    <p>${closing.replace(/\n/g, '<br/>')}</p>
  `;

  return await sendMail(email, subject, text, html);
}

interface CombinedPaymentReminder {
  recipientName: string;
  /** Oldest first. */
  expenses: {
    payerName: string;
    expenseName: string;
    /** What the recipient owes, never the full amount of the bill. */
    share: string;
    expenseUrl: string;
    daysOutstanding: number;
  }[];
  balancesUrl: string;
}

/** One email for everything a person is reminded about that day. */
export const sendCombinedPaymentReminderEmail = (
  email: string,
  { recipientName, expenses, balancesUrl }: CombinedPaymentReminder,
) => {
  const intro = 'These expenses were paid for you and are still waiting for your share:';
  const closing = 'Please settle them when you can.';
  const subject = `Reminder: ${expenses.length} expenses still to settle`;
  const lines = expenses.map(
    ({ payerName, expenseName, share, daysOutstanding, expenseUrl }) =>
      `- ${share} to ${payerName} for "${expenseName}", ${daysOutstanding} days ago\n  ${expenseUrl}`,
  );
  const text = `Hi ${recipientName},\n\n${intro}\n\n${lines.join('\n')}\n\n${closing}\n\nView balances: ${balancesUrl}\n\nSplitPro Team`;
  const rows = expenses.map(
    ({ payerName, expenseName, share, daysOutstanding, expenseUrl }) =>
      `<li><b>${escapeHtml(share)}</b> to ${escapeHtml(payerName)} for <a href="${expenseUrl}">${escapeHtml(expenseName)}</a>, ${daysOutstanding} days ago</li>`,
  );
  const html = `
    <p>Hi ${escapeHtml(recipientName)},</p>
    <p>${intro}</p>
    <ul>${rows.join('')}</ul>
    <p><a href="${balancesUrl}" style="background:#4f46e5;color:white;padding:10px 20px;border-radius:6px;text-decoration:none;display:inline-block;margin:8px 0;">View balances</a></p>
    <p>${closing}<br/><br/>SplitPro Team</p>
  `;

  return sendMail(email, subject, text, html);
};

async function sendMail(
  email: string,
  subject: string,
  text: string,
  html: string,
  replyTo?: string,
) {
  const mailTransporter = getTransporter();
  try {
    if (mailTransporter) {
      await mailTransporter.sendMail({
        to: email,
        from: env.FROM_EMAIL,
        subject,
        text,
        html,
        replyTo,
      });

      console.log('Email sent');
      return true;
    } else {
      console.log('SMTP server not configured, so skipping');
    }
  } catch (error) {
    console.log('Error sending email', error);
    await Promise.resolve(
      sendToDiscord(
        `Error sending email: ${
          error instanceof Error
            ? `error.message: ${error.message}\nerror.stack: ${error.stack}`
            : 'Unknown error'
        }`,
      ),
    ).catch((notificationError: unknown) => {
      console.error('Failed to report email error to Discord', notificationError);
    });
  }

  return false;
}
