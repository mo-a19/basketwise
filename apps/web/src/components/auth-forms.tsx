'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiFailure, messageOf } from '@/lib/api';
import { Photo } from './photo';
import { Field, Notice } from './ui';

function useSubmit(action: (values: Record<string, string>) => Promise<string | void>) {
  const [state, setState] = useState<{ busy: boolean; error?: string; code?: string; done?: string; fields: Record<string, string> }>({ busy: false, fields: {} });
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    setState({ busy: true, fields: {} });
    try {
      const done = await action(values);
      setState({ busy: false, done: done || undefined, fields: {} });
    } catch (err) {
      const fields = err instanceof ApiFailure ? err.fields : {};
      setState({
        busy: false, fields, code: err instanceof ApiFailure ? err.code : undefined,
        error: Object.keys(fields).length ? undefined : messageOf(err),
      });
    }
  };
  return { ...state, submit };
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card mx-auto grid max-w-5xl overflow-hidden md:grid-cols-2">
      <div className="relative hidden bg-beet md:block">
        <Photo src="/photos/bags.webp" eager className="absolute inset-0 size-full" />
        <p className="absolute inset-x-0 bottom-0 bg-beet p-8 font-display text-2xl leading-tight font-semibold text-white">
          Save your weekly shop once. See every total, every week.
        </p>
      </div>
      <div className="grid content-center gap-5 p-6 sm:p-10 md:min-h-[34rem]">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function LoginForm() {
  const router = useRouter();
  const wanted = useSearchParams().get('next');
  // Only paths on this site, so a crafted link cannot send people elsewhere.
  const next = wanted && /^\/(?![/\\])/.test(wanted) ? wanted : '/dashboard';
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const f = useSubmit(async (v) => {
    await api('POST', '/auth/login', v);
    router.push(next);
    router.refresh();
  });
  return (
    <Shell title="Sign in">
      <form onSubmit={f.submit} className="grid gap-4" noValidate>
        {f.error && <Notice tone="bad">{f.error}</Notice>}
        {f.code === 'unverified' && (
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => api<{ message: string }>('POST', '/auth/resend-verification', { email }).then((r) => setSent(r.message), (e) => setSent(messageOf(e)))}
          >
            Send a new link
          </button>
        )}
        {sent && <Notice>{sent}</Notice>}
        <Field label="Email" name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={f.fields.email} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" error={f.fields.password} />
        <button className="btn btn-primary" disabled={f.busy}>
          {f.busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="flex flex-wrap justify-between gap-3">
        <Link href="/register" className="link">
          Create an account
        </Link>
        <Link href="/forgot-password" className="link">
          Forgotten password
        </Link>
      </p>
    </Shell>
  );
}

export function RegisterForm() {
  const f = useSubmit(async (v) => (await api<{ message: string }>('POST', '/auth/register', v)).message);
  return (
    <Shell title="Create an account">
      {f.done ? (
        <Notice tone="good">{f.done}</Notice>
      ) : (
        <form onSubmit={f.submit} className="grid gap-4" noValidate>
          {f.error && <Notice tone="bad">{f.error}</Notice>}
          <Field label="Name" name="name" autoComplete="name" error={f.fields.name} />
          <Field label="Email" name="email" type="email" autoComplete="email" error={f.fields.email} />
          <Field label="Password" name="password" type="password" autoComplete="new-password" hint="At least 10 characters" error={f.fields.password} />
          <p className="text-sm text-muted">
            By creating an account you agree to the{' '}
            <Link href="/terms" className="link">
              terms of use
            </Link>
            . The{' '}
            <Link href="/privacy" className="link">
              privacy page
            </Link>{' '}
            explains how we use your details.
          </p>
          <button className="btn btn-primary" disabled={f.busy}>
            {f.busy ? 'Creating…' : 'Create account'}
          </button>
        </form>
      )}
      <Link href="/login" className="link justify-self-start">
        Sign in instead
      </Link>
    </Shell>
  );
}

export function ForgotForm() {
  const f = useSubmit(async (v) => (await api<{ message: string }>('POST', '/auth/forgot-password', v)).message);
  return (
    <Shell title="Reset your password">
      {f.done ? (
        <Notice tone="good">{f.done}</Notice>
      ) : (
        <form onSubmit={f.submit} className="grid gap-4" noValidate>
          {f.error && <Notice tone="bad">{f.error}</Notice>}
          <Field label="Email" name="email" type="email" autoComplete="email" error={f.fields.email} />
          <button className="btn btn-primary" disabled={f.busy}>
            Send reset link
          </button>
        </form>
      )}
    </Shell>
  );
}

export function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const f = useSubmit(async (v) => (await api<{ message: string }>('POST', '/auth/reset-password', { ...v, token })).message);
  return (
    <Shell title="Choose a new password">
      {f.done ? (
        <>
          <Notice tone="good">{f.done}</Notice>
          <Link href="/login" className="btn btn-primary">
            Sign in
          </Link>
        </>
      ) : (
        <form onSubmit={f.submit} className="grid gap-4" noValidate>
          {(f.error || f.fields.token) && <Notice tone="bad">{f.error ?? 'This link is invalid or has expired'}</Notice>}
          <Field label="New password" name="password" type="password" autoComplete="new-password" hint="At least 10 characters" error={f.fields.password} />
          <button className="btn btn-primary" disabled={f.busy}>
            Save password
          </button>
        </form>
      )}
    </Shell>
  );
}

/** Uses a button, because email scanners open links and would use up the token. */
export function VerifyForm() {
  const token = useSearchParams().get('token') ?? '';
  const f = useSubmit(async () => (await api<{ message: string }>('POST', '/auth/verify-email', { token })).message);
  return (
    <Shell title="Confirm your email">
      {f.done ? (
        <>
          <Notice tone="good">{f.done}</Notice>
          <Link href="/login" className="btn btn-primary">
            Sign in
          </Link>
        </>
      ) : (
        <form onSubmit={f.submit} className="grid gap-4">
          {(f.error || f.fields.token) && <Notice tone="bad">{f.error ?? 'This link is invalid or has expired'}</Notice>}
          <button className="btn btn-primary" disabled={f.busy}>
            Confirm email address
          </button>
        </form>
      )}
    </Shell>
  );
}
