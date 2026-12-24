// Minimal snapshot store. `set` is a no-op for the identical reference/value.
export function createStore(initial) {
  let current = initial;
  const listeners = [];

  function getSnapshot() {
    return current;
  }

  function set(next) {
    if (next === current) return;
    current = next;
    // Iterate over a copy so unsubscribe during notification cannot skip listeners.
    for (const fn of [...listeners]) fn();
  }

  function update(fn) {
    set(fn(current));
  }

  function subscribe(fn) {
    listeners.push(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = listeners.indexOf(fn);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  return { getSnapshot, set, update, subscribe };
}
