import { isRedirect } from "@tanstack/react-router";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function isCancellationError(error: unknown): boolean {
  if (!error) return false;
  if (isRedirect(error)) return true;
  if (error instanceof Error) {
    if (error.name === "CancelledError" || error.name === "AbortError") return true;
    const msg = error.message.toLowerCase();
    if (msg.includes("cancelled") || msg.includes("aborted")) return true;
  }
  const errObj = error as { name?: string; message?: string };
  if (errObj.name === "CancelledError" || errObj.name === "AbortError") return true;
  if (typeof errObj.message === "string") {
    const msg = errObj.message.toLowerCase();
    if (msg.includes("cancelled") || msg.includes("aborted")) return true;
  }
  return false;
}

