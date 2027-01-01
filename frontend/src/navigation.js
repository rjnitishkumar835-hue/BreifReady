// Single source of truth for navigation. Phase 1 ships the Dashboard view;
// the remaining sections are declared here so Phase 2 only has to swap in
// real pages without touching the layout.
export const NAV_SECTIONS = [
  { id: 'dashboard', label: 'Dashboard', description: 'Overview of your brief workspace.' },
  {
    id: 'briefs',
    label: 'My Briefs',
    description: 'Saved and in-progress project briefs will live here.',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Workspace, validation and integration settings will live here.',
  },
]
