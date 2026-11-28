import { inject, type InjectionKey } from "vue";

import type { OdeSection } from "@/report/index";

export type InspectionTarget =
  | { kind: "equation"; entry: string | null; pk: string; field: OdeSection; position: number }
  | { kind: "source"; entry?: string | null; pk: string };

type Navigate = (target: InspectionTarget) => void | Promise<void>;

export const InspectionNavigationKey: InjectionKey<Navigate> = Symbol("InspectionNavigation");

export function useInspectionNavigation(): Navigate | null {
  return inject(InspectionNavigationKey, null);
}
