/**
 * @fileoverview HTTP transport for AI provider requests.
 *
 * Kept separate from adapters so the transport can be swapped for tests or
 * for a background-worker proxy without touching request building.
 */

/**
 * Create a fetch-based transport.
 * @param {Object} [deps]
 * @param {Function} [deps.fetchImpl] - Fetch implementation
 * @param {Function} [deps.logger] - Optional logger
 * @returns {Function} Transport function taking a request descriptor
 */
export function createFetchTransport({ fetchImpl = null, logger = null } = {}) {
  const doFetch = fetchImpl || globalThis.fetch.bind(globalThis);
  const log = logger?.log || (() => {});

  return async function transport(request) {
    log(`POST ${request.url}`);

    let response;
    try {
      response = await doFetch(request.url, {
        method: request.method || "POST",
        headers: request.headers,
        body: JSON.stringify(request.body),
      });
    } catch (error) {
      throw new Error(
        `Network request failed. Check the endpoint and your connection. (${error.message})`,
      );
    }

    const rawText = await response.text();
    let data;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (_) {
      data = { raw: rawText };
    }

    if (!response.ok) {
      const message =
        data?.error?.message ||
        data?.error ||
        data?.message ||
        data?.detail ||
        (typeof data?.raw === "string" ? data.raw.slice(0, 400) : "") ||
        `${response.status} ${response.statusText}`;
      const error = new Error(`${response.status}: ${message}`);
      error.status = response.status;
      throw error;
    }

    return data;
  };
}
