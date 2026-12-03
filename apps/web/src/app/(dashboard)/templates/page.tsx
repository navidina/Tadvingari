import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TemplateLibrary } from './template-library';

export const metadata: Metadata = { title: 'کتابخانهٔ قالب' };

export default function Page() {
  return (
    <Suspense>
      <TemplateLibrary />
    </Suspense>
  );
}
