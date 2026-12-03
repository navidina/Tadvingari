import type { Metadata } from 'next';
import { SettingsPage } from './settings-page';

export const metadata: Metadata = { title: 'تنظیمات حساب' };

export default function Page() {
  return <SettingsPage />;
}
