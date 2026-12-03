/**
 * Provider-neutral contract for a CritCheck review runtime.
 *
 * Providers receive a review request and the backend's event callbacks. They
 * return the final text and report any provider-owned continuation handle
 * through the common onSessionId callback. A handle may be a Claude session ID
 * or OpenAI's local history object. It stays private to the backend job; only
 * canReply is exposed to clients. Resuming must not mutate the prior handle.
 * Recoverable evidence gaps call onEvidenceGap and onNotice; a completed job
 * remains replyable but is visibly marked partial rather than fully covered.
 */
export function defineReviewProvider({ id, run }) {
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError("review provider needs a non-empty id");
  }
  if (typeof run !== "function") {
    throw new TypeError(`review provider ${id} needs a run function`);
  }
  return Object.freeze({ id: id.trim(), run });
}
