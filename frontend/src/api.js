import { apiUrl } from './launcherApi.js';

/**
 * Centralized Companion API fetch.
 * - Always sends session cookies (credentials: 'include').
 * - Surfaces the API's `error` message and Zod `details` on failure.
 */
export async function apiFetch(path, { method = 'GET', body } = {}) {
  const res = await fetch(apiUrl(path), {
    method,
    credentials: 'include',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    // Non-JSON or empty response body.
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.details = data?.details;
    throw err;
  }
  return data;
}
