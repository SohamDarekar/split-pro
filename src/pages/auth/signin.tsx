import { zodResolver } from '@hookform/resolvers/zod';
import {
  SiAuth0,
  SiAuthelia,
  SiAuthentik,
  SiGithub,
  SiGitlab,
  SiGoogle,
  SiKeycloak,
} from '@icons-pack/react-simple-icons';
import { KeyRound } from 'lucide-react';
import { type GetServerSideProps, type NextPage } from 'next';
import { type ClientSafeProvider, getProviders, signIn } from 'next-auth/react';
import { type TFunction, useTranslation } from 'next-i18next';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { LanguageSelector } from '~/components/LanguageSelector';
import { PasswordSignIn } from '~/components/SignIn/PasswordSignIn';
import { Button } from '~/components/ui/button';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
} from '~/components/ui/form';
import { Input } from '~/components/ui/input';
import { LoadingSpinner } from '~/components/ui/spinner';
import { env } from '~/env';
import { usePasskeySignIn } from '~/hooks/usePasskeySignIn';
import { getStartingEmail } from '~/lib/typedEmail';
import { getServerAuthSession } from '~/server/auth';
import { arePasskeysAvailable, getHomePath } from '~/server/signIn/config';
import { getSafePath } from '~/server/signIn/request';
import { customServerSideTranslations } from '~/utils/i18n/server';
import VerificationStep from './VerificationStep';

const providerSvgs = {
  github: <SiGithub />,
  google: <SiGoogle />,
  authentik: <SiAuthentik />,
  authelia: <SiAuthelia />,
  auth0: <SiAuth0 />,
  keycloak: <SiKeycloak />,
  gitlab: <SiGitlab />,
};

const providerTypeGuard = (providerId: string): providerId is keyof typeof providerSvgs =>
  providerId in providerSvgs;

const emailSchema = (t: TFunction) =>
  z.object({
    email: z
      .string({
        error: (issue) => (undefined === issue.input ? t('errors.email_required') : undefined),
      })
      .email({ message: t('errors.email_invalid') }),
  });

type EmailFormValues = z.infer<ReturnType<typeof emailSchema>>;

const Home: NextPage<{
  error: string;
  feedbackEmail: string;
  providers: ClientSafeProvider[];
  callbackUrl?: string;
  oauthAutoRedirect: boolean;
  passkeysAvailable: boolean;
}> = ({
  error,
  providers: serverProviders,
  feedbackEmail,
  callbackUrl,
  oauthAutoRedirect,
  passkeysAvailable,
}) => {
  const { t } = useTranslation();
  const [emailStatus, setEmailStatus] = useState<'idle' | 'sending' | 'success'>('idle');
  const [showVerificationStep, setShowVerificationStep] = useState(false);
  const [providers, setProviders] = useState<ClientSafeProvider[]>(serverProviders);
  const [method, setMethod] = useState<'code' | 'password'>('code');
  const [isLoadingProviders, setIsLoadingProviders] = useState(false);

  const emailForm = useForm<EmailFormValues>({
    resolver: zodResolver(emailSchema(t)),
    defaultValues: {
      email: '',
    },
  });

  const {
    supported: hasPasskeys,
    busy: passkeyBusy,
    error: passkeyError,
    onUsePasskey,
  } = usePasskeySignIn(passkeysAvailable, callbackUrl);
  const email = useWatch({ control: emailForm.control, name: 'email' });
  const hasEmail = providers.some((provider) => 'email' === provider.id);

  // Before anything renders again, which would empty a field that was typed in early
  useLayoutEffect(() => {
    const field = document.querySelector<HTMLInputElement>('input[name="email"]');
    emailForm.setValue('email', getStartingEmail(field));
  }, [emailForm]);

  // Client-side fallback for getProviders when server-side call fails
  useEffect(() => {
    if (serverProviders.length > 0) {
      return;
    }

    void (async () => {
      setIsLoadingProviders(true);
      try {
        const clientProviders = await getProviders();
        if (clientProviders && Object.keys(clientProviders).length > 0) {
          setProviders(Object.values(clientProviders));
        } else {
          throw new Error('No providers returned from getProviders()');
        }
      } catch (providerError) {
        console.error('Error fetching providers client-side:', providerError);
        toast.error(t('errors.no_providers'), { duration: 8000 });
      } finally {
        setIsLoadingProviders(false);
      }
    })();
  }, [serverProviders.length, t]);

  const describeError = useCallback(
    (code: string) => {
      switch (code) {
        case 'SignupDisabled':
          return t('errors.signup_disabled');
        case 'TooManyAttempts':
          return t('errors.too_many_codes');
        case 'Verification':
          return t('errors.link_expired');
        case 'EmailSignin':
          return t('errors.signin_failed');
        default:
          return t('errors.signin_error', { error: code });
      }
    },
    [t],
  );

  useEffect(() => {
    if (error && 'SessionRequired' !== error) {
      toast.error(describeError(error), { duration: 5000 });
    }
  }, [error, describeError]);

  useEffect(() => {
    const oauthProviders = providers.filter((provider) => 'oauth' === provider.type);
    // SessionRequired indicates an unauthenticated route redirect, not a failed sign-in.
    const hasSignInError = Boolean(error && 'SessionRequired' !== error);
    const shouldAutoRedirect =
      oauthAutoRedirect && !hasSignInError && 1 === oauthProviders.length && 1 === providers.length;

    const oauthProvider = oauthProviders[0];
    if (shouldAutoRedirect && oauthProvider && !showVerificationStep && !isLoadingProviders) {
      void signIn(oauthProvider.id, { callbackUrl }).catch(() => {
        toast.error(t('errors.signin_failed'));
      });
    }
  }, [
    oauthAutoRedirect,
    error,
    showVerificationStep,
    providers,
    isLoadingProviders,
    callbackUrl,
    t,
  ]);

  const onEmailSubmit = useCallback(async () => {
    setEmailStatus('sending');
    const result = await signIn('email', {
      email: emailForm.getValues().email.toLowerCase(),
      callbackUrl,
      redirect: false,
    });
    if (!result || result.error) {
      setEmailStatus('idle');
      toast.error(describeError(result?.error ?? 'EmailSignin'), { duration: 5000 });
      return;
    }
    setShowVerificationStep(true);
    setEmailStatus('success');
  }, [emailForm, callbackUrl, describeError]);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (showVerificationStep) {
        e.preventDefault();
        setShowVerificationStep(false);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
    };
  }, [showVerificationStep]);

  const handleProviderSignIn = useCallback(
    (providerId: string) => () => signIn(providerId, { callbackUrl }),
    [callbackUrl],
  );

  const renderField = useCallback(
    ({ field: formField }: any) => (
      <FormItem>
        <FormControl>
          <Input
            placeholder={t('auth.email_placeholder')}
            className="w-[300px] text-lg"
            type="email"
            autoComplete="username webauthn"
            {...formField}
          />
        </FormControl>
        <FormDescription />
        <FormMessage />
      </FormItem>
    ),
    [t],
  );

  const feedbackEmailLink = useMemo(() => `mailto:${feedbackEmail}`, [feedbackEmail]);

  if (showVerificationStep) {
    return (
      <VerificationStep feedbackEmail={feedbackEmail} email={email} callbackUrl={callbackUrl} />
    );
  }

  return (
    <>
      <main className="flex h-full flex-col justify-center lg:justify-normal">
        <div className="flex flex-col items-center lg:mt-20">
          <div className="mb-5 flex items-center gap-4">
            <p className="text-primary text-3xl">{t('meta.application_name')}</p>
          </div>
          <div className="mb-10 flex items-center gap-4">
            <LanguageSelector />
          </div>

          {isLoadingProviders ? (
            <div className="flex h-[200px] w-[300px] items-center justify-center">
              <LoadingSpinner className="h-8 w-8" />
            </div>
          ) : (
            <>
              {providers.length === 0 ? (
                <div className="text-muted-foreground flex w-[300px] flex-col items-center gap-4 text-center">
                  <p className="text-lg font-semibold">{t('auth.no_providers_configured')}</p>
                  <p className="text-sm">
                    {t('auth.no_providers_instructions')}{' '}
                    <a
                      className="text-primary underline"
                      href="https://github.com/oss-apps/split-pro/blob/main/docker/README.md"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t('auth.setup_instructions')}
                    </a>
                    .
                  </p>
                </div>
              ) : (
                <>
                  {providers
                    .filter((provider) => 'email' !== provider.id)
                    .map((provider) => (
                      <Button
                        className="mx-auto my-2 flex w-[300px] items-center gap-3 bg-white hover:bg-gray-100 focus:bg-gray-100"
                        onClick={handleProviderSignIn(provider.id)}
                        key={provider.id}
                      >
                        {providerTypeGuard(provider.id) && providerSvgs[provider.id]}
                        {t('auth.continue_with', { provider: provider.name })}
                      </Button>
                    ))}
                  {providers && 2 === providers.length && (
                    <div className="mt-6 flex w-[300px] items-center justify-between gap-2">
                      <p className="bg-background z-10 ml-[150px] -translate-x-1/2 px-4 text-sm">
                        {t('ui.or')}
                      </p>
                      <div className="absolute h-px w-[300px] bg-linear-to-r from-zinc-800 via-zinc-300 to-zinc-800" />
                    </div>
                  )}
                  {'password' === method ? (
                    <PasswordSignIn
                      email={email}
                      onEmailChange={(value) => emailForm.setValue('email', value)}
                      callbackUrl={callbackUrl}
                      canResetPassword={hasEmail}
                    />
                  ) : hasEmail ? (
                    <>
                      <Form {...emailForm}>
                        <form
                          onSubmit={emailForm.handleSubmit(onEmailSubmit)}
                          className="mt-6 space-y-8"
                        >
                          <FormField
                            control={emailForm.control}
                            name="email"
                            render={renderField}
                          />
                          <Button
                            className="mt-6 w-[300px] bg-white hover:bg-gray-100 focus:bg-gray-100"
                            type="submit"
                            disabled={'sending' === emailStatus}
                          >
                            {'sending' === emailStatus
                              ? t('auth.sending')
                              : t('auth.send_magic_link')}
                          </Button>
                        </form>
                      </Form>
                    </>
                  ) : null}
                  {('code' === method || hasEmail) && (
                    <Button
                      variant="secondary"
                      className="mt-4 w-[300px]"
                      onClick={() => setMethod('code' === method ? 'password' : 'code')}
                    >
                      {'code' === method ? t('auth.log_in_with_password') : t('auth.use_code')}
                    </Button>
                  )}
                  {hasPasskeys && (
                    <Button
                      variant="secondary"
                      className="mt-3 w-[300px]"
                      disabled={passkeyBusy}
                      onClick={onUsePasskey}
                    >
                      <KeyRound className="mr-2 size-4" />
                      {t('auth.use_passkey')}
                    </Button>
                  )}
                  {passkeyError && (
                    <p role="alert" className="mt-3 w-[300px] text-sm text-red-500">
                      {passkeyError}
                    </p>
                  )}
                </>
              )}
              {feedbackEmail && (
                <p className="text-muted-foreground mt-6 w-[300px] text-center text-sm">
                  {t('auth.trouble_logging_in')}
                  <br />
                  {/* oxlint-disable-next-line next/no-html-link-for-pages */}
                  <a className="underline" href={feedbackEmailLink}>
                    {feedbackEmail ?? ''}
                  </a>
                </p>
              )}
            </>
          )}
        </div>
      </main>
    </>
  );
};

export default Home;

export const getServerSideProps: GetServerSideProps = async (context) => {
  const session = await getServerAuthSession(context);
  let providers: Record<string, ClientSafeProvider> | null = null;
  try {
    providers = await getProviders();
  } catch (error) {
    console.error(error);
  }
  const { callbackUrl, error } = context.query;

  if (session) {
    return {
      redirect: {
        destination: getSafePath(callbackUrl) ?? getHomePath(),
        permanent: false,
      },
    };
  }

  return {
    props: {
      ...(await customServerSideTranslations(context.locale, ['common'])),
      error: typeof error === 'string' ? error : '',
      feedbackEmail: env.FEEDBACK_EMAIL ?? '',
      providers: Object.values(providers ?? {}),
      callbackUrl: getSafePath(callbackUrl) ?? '',
      oauthAutoRedirect: env.OAUTH_AUTO_REDIRECT,
      passkeysAvailable: arePasskeysAvailable(),
    },
  };
};
