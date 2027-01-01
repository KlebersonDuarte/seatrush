'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { messageOf } from '@/lib/api';
import { organizer } from '@/lib/organizer';
import { useReady } from '@/lib/use-ready';
import { Notice } from '../notice';

export function SignInForm({ next }: { next: string }) {
  const router = useRouter();
  const isReady = useReady();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isShown, setIsShown] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const passwordField = useRef<HTMLInputElement>(null);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    if (isBusy) return;
    if (!username.trim() || !password) return setProblem('Type your user name and your password.');
    setIsBusy(true);
    setProblem(null);
    try {
      await organizer.signIn(username, password);
      router.replace(next);
      router.refresh();
    } catch (error) {
      setProblem(messageOf(error));
      setIsBusy(false);
      passwordField.current?.select();
    }
  };

  return (
    <form className="mt-7 space-y-5" onSubmit={signIn} noValidate inert={!isReady}>
      <label className="block">
        <span className="mb-1.5 block font-bold">User name</span>
        <input
          className="field text-lg"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={40}
          value={username}
          onChange={(change) => setUsername(change.target.value)}
        />
      </label>
      <label className="block">
        <span className="mb-1.5 block font-bold">Password</span>
        <input
          ref={passwordField}
          className="field text-lg"
          type={isShown ? 'text' : 'password'}
          autoComplete="current-password"
          maxLength={128}
          value={password}
          onChange={(change) => setPassword(change.target.value)}
        />
      </label>
      <label className="flex cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-6 accent-tungsten"
          checked={isShown}
          onChange={(change) => setIsShown(change.target.checked)}
        />
        Show password
      </label>
      <Notice message={problem ? { text: problem, isProblem: true } : null} />
      <button type="submit" className="button button-main min-h-14 w-full text-lg" disabled={isBusy}>
        {isBusy ? 'Opening the door' : 'Sign in'}
      </button>
      <p className="text-mist text-sm">
        Accounts are created by whoever runs the box office. Lost the password? Ask them for a new one.
      </p>
    </form>
  );
}
