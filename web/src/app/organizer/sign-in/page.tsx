import type { Metadata } from 'next';
import { SignInForm } from '@/components/organizer/sign-in-form';
import { StageDoor } from '@/components/organizer/stage-door';
import { pageAfterSignIn } from '@/lib/sign-in-address';

export const metadata: Metadata = { title: 'Organizer sign-in' };

export default async function SignInPage({ searchParams }: PageProps<'/organizer/sign-in'>) {
  return (
    <StageDoor>
      <h1 className="title-big sign">Stage door</h1>
      <p className="mt-3 text-mist">Sign in to publish your shows and follow the sale from the booth.</p>
      <SignInForm next={pageAfterSignIn((await searchParams).next)} />
    </StageDoor>
  );
}
