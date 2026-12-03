import type { Metadata } from 'next';
import { ProjectEditorPage } from '@/components/editor/EditorPage';

export const metadata: Metadata = {
  title: 'ویرایشگر',
  robots: { index: false },
};

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectEditorPage projectId={projectId} />;
}
