import { shallowRef } from "vue";
import type { AppError } from "@/errors";
export const startupError = shallowRef<AppError | null>(null);
