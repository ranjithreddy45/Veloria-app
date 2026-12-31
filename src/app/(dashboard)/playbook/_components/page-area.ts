// The menu takes a changing share of the window, so the layout follows the width
// of the page area. Keep these two in step with the breakpoints in playbook.css.
const stageWidth = (el: Element) => el.closest<HTMLElement>('.stage')?.clientWidth ?? window.innerWidth
export const isCompact = (el: Element) => stageWidth(el) < 849
export const isWide = (el: Element) => stageWidth(el) >= 1072

/** Bottom edge of the app's sticky header: anything above it is hidden. */
export const appHeaderBottom = () =>
  Math.max(0, document.querySelector('header.sticky')?.getBoundingClientRect().bottom ?? 0)
