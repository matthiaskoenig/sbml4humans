/** Safe user-facing failures from model processing or a public source. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "AppError";
  }
}
export function toAppError(error: unknown): AppError {
  return error instanceof AppError
    ? error
    : new AppError(error instanceof Error ? error.message : String(error));
}
