export type EntityId<T extends string> = string & { readonly __entity: T };

export interface IdGenerator {
  next<T extends string>(namespace: T): EntityId<T>;
}

/** crypto.randomUUID() only exists in secure contexts (HTTPS/localhost). */
export function randomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class CryptoIdGenerator implements IdGenerator {
  next<T extends string>(namespace: T): EntityId<T> {
    return `${namespace}_${randomUuid()}` as EntityId<T>;
  }
}

export class SequentialIdGenerator implements IdGenerator {
  private sequence = 0;

  next<T extends string>(namespace: T): EntityId<T> {
    this.sequence += 1;
    return `${namespace}_${this.sequence}` as EntityId<T>;
  }
}
