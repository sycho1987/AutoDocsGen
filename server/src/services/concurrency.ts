// 메모리 기반 동시 실행 제어(서버 한 대 전제). Chrome 렌더링·PDF·zip처럼 무거운 작업이 한꺼번에 몰리지 않게 한다.

/**
 * 동시에 limit개까지만 실행하고 나머지는 줄을 세운다.
 * 끝난 작업은 기다리던 다음 작업에 자리를 그대로 넘긴다(자리가 비는 순간 다른 요청이 끼어들어 한도를 넘지 않게).
 */
export function createSlots(limit: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (fn) => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

/** 같은 키(사용자)는 한 번에 하나만 실행한다. 이미 실행 중이면 busyError()를 던진다. */
export function createExclusive(busyError: () => Error): <T>(key: string, fn: () => Promise<T>) => Promise<T> {
  const busy = new Set<string>();
  return async (key, fn) => {
    if (busy.has(key)) throw busyError();
    busy.add(key);
    try {
      return await fn();
    } finally {
      busy.delete(key);
    }
  };
}

/** 같은 키는 차례로 실행한다(앞의 것이 끝나야 다음이 시작한다). 실패해도 다음 것은 돈다. */
export function createSerial(): <T>(key: string, fn: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<void>>();
  return (key, fn) => {
    const run = (tails.get(key) ?? Promise.resolve()).then(fn);
    const settled = run.then(
      () => {},
      () => {}
    );
    tails.set(key, settled);
    void settled.then(() => {
      if (tails.get(key) === settled) tails.delete(key);
    });
    return run;
  };
}
