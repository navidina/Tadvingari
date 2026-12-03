import type { Metadata } from 'next';
import { NewVideoPage } from '@/components/editor/EditorPage';

export const metadata: Metadata = {
  title: 'ویدیوی جدید',
  robots: { index: false },
};

export default function Page() {
  return <NewVideoPage />;
}
