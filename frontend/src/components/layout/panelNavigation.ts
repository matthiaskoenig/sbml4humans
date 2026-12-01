import { inject, type InjectionKey, type Ref } from "vue";

export interface PanelNavigation {
  target: Ref<HTMLElement | null>;
  document?: Readonly<Ref<Document>>;
  /** Content scale relative to the surrounding document. */
  zoom?: Readonly<Ref<number>>;
  open: () => void;
}

export const PanelNavigationKey: InjectionKey<PanelNavigation> = Symbol("PanelNavigation");

/** Embedded views keep their controls in the workspace heading; focused views keep a toolbar. */
export function usePanelNavigation(): PanelNavigation | null {
  return inject(PanelNavigationKey, null);
}
