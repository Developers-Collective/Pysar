/** Sidebar visibility and widths in CSS pixels, saved for new windows. */
export interface SidebarLayoutReport {
  /**
   * Whether the left sidebar shows: the archive navigation, or the sequence
   * editor's navigator. The View menu's Show/Hide Sidebar follows it.
   */
  shown: boolean;

  /** Width next to the tab's views. */
  width: number;

  /** Width next to the sequence editor's navigator. */
  editorWidth: number;
}
