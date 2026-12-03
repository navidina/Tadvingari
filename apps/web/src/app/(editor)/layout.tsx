import type { ReactNode } from 'react';

/** Route group (editor): /editor/[projectId] — full-viewport editor without the dashboard chrome. */
export default function EditorLayout({ children }: { children: ReactNode }) {
  return <div className="h-dvh overflow-hidden">{children}</div>;
}
