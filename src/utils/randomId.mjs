// `crypto.randomUUID` is only exposed in secure contexts. Self-hosted
// instances are often opened over plain HTTP on a LAN host, where `crypto` exists
// but `randomUUID` does not. Keep identifiers opaque and unique without assuming
// HTTPS; these values are ids, not authentication tokens.
export function randomId() {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

// The id of a record this client creates, such as node_3f9a…. The server keeps
// it, so a create retried after a lost reply is recognized as the same record.
export function clientId(prefix) {
  return `${prefix}_${randomId().replaceAll('-', '')}`;
}
