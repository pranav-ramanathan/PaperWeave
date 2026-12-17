import { redirect } from 'next/navigation';
import { currentUser } from '../lib/server';
import { LandingPage } from './landing/LandingPage';

export const dynamic = 'force-dynamic';

export default async function Home() {
  if (await currentUser()) redirect('/projects');
  return <LandingPage />;
}
