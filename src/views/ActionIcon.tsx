import { Archive, ArchiveRestore, ClipboardCheck, FileDown, FileText, FileUp, Layers, Undo2, type LucideIcon } from 'lucide-react'

/* Lucide (ISC), the set shadcn/ui uses. Prefer it for new icons. */
const LUCIDE_ICONS = {
  import: FileUp,
  export: FileDown,
  backup: Archive,
  restore: ArchiveRestore,
  undo: Undo2,
  holdings: Layers,
  review: ClipboardCheck,
  sources: FileText,
} satisfies Record<string, LucideIcon>

const ICON_PATHS = {
  overview: 'M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z',
  moon: 'M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10Z',
  contrast: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0v18',
  sun:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  details: 'M4 4h16v16H4V4Zm5 0v16m3-11h5m-5 4h5',
  activity: 'M3 12h4l3-7 4 14 3-7h4',
  market: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3 12h18M12 3c3 4 3 14 0 18-3-4-3-14 0-18Z',
  close: 'm6 6 12 12M6 18 18 6',
  insights: 'M4 3v17h17M8 15l4-5 4 3 5-7',
  research: 'M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1Zm0 0v15',
  latest: 'M12 3v3m0 12v3M3 12h3m12 0h3M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12Zm0 4v4m-2-2h4',
  settings: 'm9 3-1 3-3 1-2 5 2 5 3 1 1 3h6l1-3 3-1 2-5-2-5-3-1-1-3H9Zm3 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  preferences: 'M4 7h9m4 0h3M4 17h3m4 0h9M13 4v6M7 14v6',
  privacy: 'm12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6l8-3Zm-3 9 2 2 4-4',
  device: 'M3 4h18v13H3V4Zm5 17h8m-4-4v4',
  external: 'M14 3h7v7m0-7L10 14M10 3H3v18h18v-7',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2Zm2-3v6m10-6v6M3 11h18m-13 4h2m4 0h2',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-11 12a2 2 0 0 0 4 0',
  warning: 'm12 3 10 18H2L12 3Zm0 6v5m0 3h.01',
} as const

export type ActionIconName = keyof typeof ICON_PATHS | keyof typeof LUCIDE_ICONS

export function ActionIcon({ name }: { name: ActionIconName }) {
  if (name in LUCIDE_ICONS) {
    const Icon = LUCIDE_ICONS[name as keyof typeof LUCIDE_ICONS]
    return <Icon className="action-icon" strokeWidth={1.75} aria-hidden="true" focusable="false" />
  }
  return <svg className="action-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={ICON_PATHS[name as keyof typeof ICON_PATHS]} /></svg>
}
