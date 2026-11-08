// A window's sidebar layout as the host stores it (pysar/ui/app/sidebar_layout.py). The page
// fills missing or invalid fields with defaults (src/sidebar/sidebarState.ts' parseLayout).

export interface SidebarLayoutReport {
  /** Also decides the View menu's Show/Hide Sidebar label */
  shown: boolean;
  /** Width next to the tab's views (src/sidebar/navLayout.ts) */
  width: number;
  /** Width next to the sequence editor's navigator */
  editorWidth: number;
}
