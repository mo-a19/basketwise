'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiFailure, messageOf } from '@/lib/api';
import { useSite } from '@/lib/state';
import type { User } from '@/lib/types';
import { Field, Notice } from './ui';

function Section({ title, children, onSubmit }: { title: string; children: ReactNode; onSubmit: (form: FormData) => Promise<string | void> }) {
  const [state, setState] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    try {
      const text = await onSubmit(new FormData(form));
      setState(text ? { tone: 'good', text } : null);
      form.querySelectorAll<HTMLInputElement>('[type=password]').forEach((i) => (i.value = ''));
    } catch (err) {
      const field = err instanceof ApiFailure ? Object.values(err.fields)[0] : undefined;
      setState({ tone: 'bad', text: field ?? messageOf(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="card grid gap-4 p-6">
      <h2>{title}</h2>
      {state && <Notice tone={state.tone}>{state.text}</Notice>}
      <fieldset disabled={busy} className="grid gap-4">
        {children}
      </fieldset>
    </form>
  );
}

export function AccountSettings({ user }: { user: User }) {
  const { stores, setUser } = useSite();
  const router = useRouter();
  return (
    <div className="grid max-w-xl gap-6">
      <Section
        title="Profile"
        onSubmit={async (f) => {
          const r = await api<{ user: User }>('PATCH', '/auth/me', { name: f.get('name'), loyaltyStoreIds: f.getAll('card') });
          setUser(r.user);
          return 'Saved.';
        }}
      >
        <p>
          Email: <strong>{user.email}</strong>
        </p>
        <Field label="Name" name="name" defaultValue={user.name} autoComplete="name" maxLength={80} required />
        <fieldset>
          <legend className="font-semibold">Loyalty cards you have</legend>
          {stores.filter((s) => s.loyaltyScheme).map((s) => (
            <label key={s.id} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="card" value={s.id} defaultChecked={user.loyaltyStoreIds.includes(s.id)} />
              {s.loyaltyScheme} ({s.name})
            </label>
          ))}
        </fieldset>
        <button className="btn btn-primary justify-self-start">Save profile</button>
      </Section>

      <Section
        title="Password"
        onSubmit={async (f) => {
          await api('POST', '/auth/change-password', { currentPassword: f.get('currentPassword'), newPassword: f.get('newPassword') });
          return 'Password changed. Other devices and the browser extension have been signed out.';
        }}
      >
        <Field label="Current password" name="currentPassword" type="password" autoComplete="current-password" required />
        <Field label="New password" name="newPassword" type="password" autoComplete="new-password" hint="At least 10 characters" required />
        <button className="btn btn-primary justify-self-start">Change password</button>
      </Section>

      <Section
        title="Delete account"
        onSubmit={async (f) => {
          if (!confirm('Delete your account and all saved lists? This cannot be undone.')) return;
          await api('DELETE', '/auth/me', { password: f.get('password') });
          setUser(null);
          router.push('/');
          router.refresh();
        }}
      >
        <p>This permanently deletes your account, saved lists and plans.</p>
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <button className="btn justify-self-start border border-bad text-bad hover:bg-bad-soft">Delete account</button>
      </Section>
    </div>
  );
}

export function PairingCode() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    try {
      setCode((await api<{ code: string }>('POST', '/auth/extension-code')).code);
      setError('');
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <div className="grid justify-items-start gap-3">
      {error && <Notice tone="bad">{error}</Notice>}
      {code && (
        <p role="status">
          <span className="price text-3xl tracking-widest">
            {code.slice(0, 5)}-{code.slice(5)}
          </span>
          <span className="block text-sm text-muted">Works once, for 10 minutes. Do not share it.</span>
        </p>
      )}
      <button type="button" className="btn btn-primary" onClick={create}>
        {code ? 'Get a new code' : 'Get a connection code'}
      </button>
    </div>
  );
}
