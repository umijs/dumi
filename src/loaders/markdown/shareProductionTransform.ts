import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';

// file-system-cache writes directly to the destination. A reader from another
// target may open that file while it is being written, or an older service may
// be publishing the same key. Replace each complete entry in one rename.
export function publishProductionEntry(
  cache: {
    path(key: string): string;
    setSync(key: string, value: any): unknown;
  },
  key: string,
  value: unknown,
) {
  const temporary = randomUUID();
  try {
    cache.setSync(temporary, value);
    fs.renameSync(cache.path(temporary), cache.path(key));
  } finally {
    fs.rmSync(cache.path(temporary), { force: true });
  }
}

// A production service gives its worker processes the same cache session.
// A claim only coordinates work. The validated cache entry decides what to return.
export async function shareProductionTransform<T>(
  claim: string,
  read: () => T | undefined,
  compute: () => Promise<T>,
): Promise<T> {
  fs.mkdirSync(path.dirname(claim), { recursive: true });
  const deadline = Date.now() + 3000;
  for (let pause = 5; ; pause = Math.min(40, pause * 2)) {
    try {
      fs.mkdirSync(claim);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, pause);
    });
    // Do not repeatedly parse a large transform or hash its dependencies while
    // its producer still owns the claim. A crashed worker must never block a build.
    if (!fs.existsSync(claim)) {
      const published = read();
      if (published !== undefined) return published;
    } else if (Date.now() >= deadline) {
      return read() ?? compute();
    }
  }
  try {
    // The first producer may have finished between the initial miss and mkdir.
    return read() ?? (await compute());
  } finally {
    fs.rmdirSync(claim);
  }
}
