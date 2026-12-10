import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  CalendarClock,
  CheckCircle2,
  Eye,
  EyeOff,
  Moon,
  Shield,
  Sun,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { isNativeApp } from '../../lib/mobile';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { inputClassName } from '../ui/Primitives';

type AuthMode = 'login' | 'signup' | 'reset';

const LOGO_URL = '/assets/aistudio/APP_ICON_7ee20eca.png';

export const SignInView: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
    authErrorCode,
    clearAuthError,
  } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const { dict, tr } = useLanguage();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSuccessEmail, setResetSuccessEmail] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const authCardRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);

  const activeError =
    localError ||
    (authErrorCode ? dict.auth.errors[authErrorCode] : null);

  const clearErrors = () => {
    if (localError) setLocalError(null);
    if (authErrorCode) clearAuthError();
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setLocalError(null);
    setResetSuccessEmail(null);
    setConfirmPassword('');
    clearAuthError();
  };

  const scrollToAuth = (targetMode: AuthMode) => {
    switchMode(targetMode);
    authCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => {
      if (targetMode === 'signup') {
        nameInputRef.current?.focus();
      } else {
        emailInputRef.current?.focus();
      }
    }, 250);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetSuccessEmail(null);
    clearAuthError();

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setLocalError(dict.auth.errors.invalidEmail);
      return;
    }

    if (mode === 'reset') {
      setSubmitting(true);
      try {
        await sendPasswordReset(trimmedEmail);
        setResetSuccessEmail(trimmedEmail);
      } catch {
        // Error mapped via authErrorCode
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'login') {
      if (!password) {
        setLocalError(dict.auth.errors.missingPassword);
        return;
      }
    }

    if (mode === 'signup') {
      if (!fullName.trim()) {
        setLocalError(dict.auth.errors.nameRequired);
        return;
      }
      if (password.length < 6) {
        setLocalError(dict.auth.errors.passwordTooShort);
        return;
      }
      if (password !== confirmPassword) {
        setLocalError(dict.auth.errors.passwordMismatch);
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        await signUpWithEmail(fullName, trimmedEmail, password);
      } else {
        await signInWithEmail(trimmedEmail, password);
      }
    } catch {
      // Error mapped via authErrorCode
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAuth = async () => {
    setLocalError(null);
    clearAuthError();
    setGoogleSubmitting(true);
    try {
      await signInWithGoogle();
    } catch {
      // Error mapped via authErrorCode
    } finally {
      setGoogleSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* 3-Zone Navigation Bar */}
      <header className="sticky top-0 z-30 safe-pt border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a href="#top" className="flex items-center gap-2.5 shrink-0">
            {!logoError ? (
              <img
                src={LOGO_URL}
                alt={dict.common.appName}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-9 h-9 rounded-lg object-cover shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-[#0F2942] dark:bg-emerald-600 text-white font-bold flex items-center justify-center text-sm shrink-0">
                M
              </div>
            )}
            <span className="text-xl font-bold tracking-tight font-display text-[#0F2942] dark:text-white whitespace-nowrap shrink-0">
              {dict.common.appName}
            </span>
          </a>

          <nav
            aria-label={dict.shell.primaryNavAria}
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <a
              href="#features"
              className="hover:text-[#0F2942] dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {dict.auth.navFeatures}
            </a>
            <a
              href="#household"
              className="hover:text-[#0F2942] dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {dict.auth.navHousehold}
            </a>
            <a
              href="#how-it-works"
              className="hover:text-[#0F2942] dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {dict.auth.navHowItWorks}
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dict.auth.toggleThemeAria}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => scrollToAuth('signup')}
              className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F2942] hover:bg-[#163A5C] dark:bg-emerald-600 dark:hover:bg-emerald-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{dict.auth.getStartedBtn}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section + Authentic Auth Panel */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="order-2 lg:order-1 lg:col-span-7 pt-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {dict.common.personalHousehold}
              </p>

              <h1 className="mt-3 text-4xl sm:text-5xl font-bold tracking-tight text-[#0F2942] dark:text-slate-50 leading-[1.12] text-balance">
                {dict.auth.heroHeadline}
              </h1>

              <p className="mt-5 text-base sm:text-lg text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
                {dict.auth.heroParagraph}
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => scrollToAuth('signup')}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#0F2942] hover:bg-[#163A5C] dark:bg-emerald-600 dark:hover:bg-emerald-500 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{dict.auth.createAccountBtn}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <a
                  href="#features"
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  {dict.auth.exploreFeaturesBtn}
                </a>
              </div>

              <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-8 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{dict.auth.cardCashflowTitle}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.cardCashflowDesc}
                  </p>
                </div>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{dict.auth.cardPoliciesTitle}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.cardPoliciesDesc}
                  </p>
                </div>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{dict.auth.cardEncryptedTitle}</span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.cardEncryptedDesc}
                  </p>
                </div>
              </div>
            </div>

            {/* Sign Up / Log In Card */}
            <div className="order-1 lg:order-2 lg:col-span-5" ref={authCardRef}>
              <div className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-xs">
                <div className="flex items-center gap-3">
                  {!logoError ? (
                    <img
                      src={LOGO_URL}
                      alt={dict.common.appName}
                      referrerPolicy="no-referrer"
                      onError={() => setLogoError(true)}
                      className="w-10 h-10 rounded-xl object-cover shrink-0"
                    />
                  ) : null}
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                      {dict.auth.cardTitle}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {dict.auth.cardSubtitle}
                    </p>
                  </div>
                </div>

                {mode !== 'reset' && (
                  <div
                    role="tablist"
                    className="mt-5 grid grid-cols-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'login'}
                      onClick={() => switchMode('login')}
                      className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {dict.auth.tabLogIn}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'signup'}
                      onClick={() => switchMode('signup')}
                      className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        mode === 'signup'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {dict.auth.tabSignUp}
                    </button>
                  </div>
                )}

                {activeError && (
                  <div
                    role="alert"
                    className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {activeError}
                  </div>
                )}

                {resetSuccessEmail && (
                  <div
                    role="status"
                    className="mt-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{tr(dict.auth.resetEmailSentMsg, { email: resetSuccessEmail })}</span>
                  </div>
                )}

                <form onSubmit={handleSubmitForm} className="mt-5 space-y-3.5" noValidate>
                  {mode === 'signup' && (
                    <div>
                      <label
                        htmlFor="auth-fullname"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        {dict.auth.fullNameLabel}
                      </label>
                      <input
                        ref={nameInputRef}
                        id="auth-fullname"
                        type="text"
                        autoComplete="name"
                        required
                        value={fullName}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          clearErrors();
                        }}
                        placeholder={dict.auth.fullNamePlaceholder}
                        className={inputClassName}
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      {dict.auth.emailLabel}
                    </label>
                    <input
                      ref={emailInputRef}
                      id="auth-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        clearErrors();
                      }}
                      placeholder={dict.auth.emailPlaceholder}
                      className={inputClassName}
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="auth-password"
                          className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          {dict.auth.passwordLabel}
                        </label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => switchMode('reset')}
                            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            {dict.auth.forgotPasswordLink}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          required
                          minLength={mode === 'signup' ? 6 : undefined}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            clearErrors();
                          }}
                          placeholder={dict.auth.passwordPlaceholder}
                          className={`${inputClassName} pr-10`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          aria-label={
                            showPassword
                              ? dict.auth.hidePasswordAria
                              : dict.auth.showPasswordAria
                          }
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {mode === 'signup' && (
                    <div>
                      <label
                        htmlFor="auth-confirm-password"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        {dict.auth.confirmPasswordLabel}
                      </label>
                      <input
                        id="auth-confirm-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          clearErrors();
                        }}
                        placeholder={dict.auth.confirmPasswordPlaceholder}
                        className={inputClassName}
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || googleSubmitting}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F2942] hover:bg-[#163A5C] dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>
                      {mode === 'reset'
                        ? submitting
                          ? dict.auth.sendingResetBtn
                          : dict.auth.sendResetBtn
                        : mode === 'signup'
                          ? submitting
                            ? dict.auth.creatingAccountBtn
                            : dict.auth.createAccountBtn
                          : submitting
                            ? dict.auth.loggingInBtn
                            : dict.auth.logInBtn}
                    </span>
                  </button>

                  {mode === 'reset' && (
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="w-full text-center text-xs font-medium text-slate-600 dark:text-slate-400 hover:underline cursor-pointer pt-1"
                    >
                      {dict.auth.backToLoginLink}
                    </button>
                  )}
                </form>

                {mode !== 'reset' && (
                  <>
                    <div className="my-5 flex items-center gap-3">
                      <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                      <span className="text-[11px] uppercase tracking-wider text-slate-400">
                        {dict.auth.orDivider}
                      </span>
                      <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    </div>

                    <button
                      type="button"
                      onClick={handleGoogleAuth}
                      disabled={googleSubmitting || submitting}
                      className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/80 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                    >
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                      <span>
                        {googleSubmitting
                          ? dict.auth.signingIn
                          : mode === 'signup'
                            ? dict.auth.signUpGoogleBtn
                            : dict.auth.continueGoogle}
                      </span>
                    </button>
                    {isNativeApp() && (
                      <p className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {dict.mobile.googleNativeNote}
                      </p>
                    )}
                  </>
                )}

                <p className="mt-5 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {dict.auth.footerSecurityNote}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities Asymmetric Bento Grid */}
        <section
          id="features"
          className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 py-16 lg:py-20"
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {dict.auth.bentoEyebrow}
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0F2942] dark:text-white text-balance">
                {dict.auth.bentoHeading}
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-400">
                {dict.auth.bentoSubheading}
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 p-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                      01
                    </span>
                    <Wallet className="w-5 h-5 text-[#0F2942] dark:text-emerald-400" />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {dict.auth.featureReservationsTitle}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.featureReservationsDesc}
                  </p>
                </div>
              </div>

              <div className="lg:col-span-5 p-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                      02
                    </span>
                    <TrendingUp className="w-5 h-5 text-[#0F2942] dark:text-emerald-400" />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {dict.auth.featureForecastingTitle}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.featureForecastingDesc}
                  </p>
                </div>
              </div>

              <div
                id="household"
                className="lg:col-span-5 p-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                      03
                    </span>
                    <CalendarClock className="w-5 h-5 text-[#0F2942] dark:text-emerald-400" />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {dict.auth.featureDebtsTitle}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.featureDebtsDesc}
                  </p>
                </div>
              </div>

              <div className="lg:col-span-7 p-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                      04
                    </span>
                    <Bot className="w-5 h-5 text-[#0F2942] dark:text-emerald-400" />
                  </div>
                  <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {dict.auth.featureAiTitle}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {dict.auth.featureAiDesc}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="py-16 lg:py-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {dict.auth.stepsEyebrow}
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0F2942] dark:text-white text-balance">
                {dict.auth.stepsHeading}
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  01
                </div>
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  {dict.auth.step1Title}
                </h3>
                <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {dict.auth.step1Desc}
                </p>
              </div>
              <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  02
                </div>
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  {dict.auth.step2Title}
                </h3>
                <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {dict.auth.step2Desc}
                </p>
              </div>
              <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="text-xs font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  03
                </div>
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  {dict.auth.step3Title}
                </h3>
                <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {dict.auth.step3Desc}
                </p>
              </div>
            </div>

            <div className="mt-12 p-8 rounded-2xl bg-[#0F2942] dark:bg-slate-900 border border-[#0F2942] dark:border-slate-800 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <h3 className="text-xl font-bold tracking-tight text-balance">
                  {dict.auth.bottomCtaTitle}
                </h3>
                <p className="mt-1.5 text-sm text-slate-200 dark:text-slate-400 max-w-xl">
                  {dict.auth.bottomCtaDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => scrollToAuth('signup')}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-[#0F2942] bg-white hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{dict.auth.bottomCtaBtn}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            {!logoError ? (
              <img
                src={LOGO_URL}
                alt={dict.common.appName}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-7 h-7 rounded-md object-cover shrink-0"
              />
            ) : null}
            <span className="text-sm font-bold text-[#0F2942] dark:text-white">
              {dict.common.appName}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              · {dict.auth.footerRights}
            </span>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {dict.auth.trustMultilingual}
          </div>
        </div>
      </footer>
    </div>
  );
};
