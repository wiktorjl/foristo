// Runs at most `max` tasks at once; later tasks wait in arrival order. With
// `maxWaiting`, a task arriving at a full queue is refused with `onFull()`
// instead of waiting, so a burst cannot queue unbounded work. Urgent tasks have
// a queue of the same length that is served first.
function createLimiter(max, { maxWaiting = Infinity, onFull = () => new Error('Too many tasks are waiting.') } = {}) {
  let active = 0;
  const waiting = [];
  const urgentWaiting = [];
  return async (task, { urgent = false } = {}) => {
    const queue = urgent ? urgentWaiting : waiting;
    if (active < max) active++;
    else if (queue.length >= maxWaiting) throw onFull();
    else await new Promise((resolve) => queue.push(resolve));
    try {
      return await task();
    } finally {
      // Hand the slot straight to the next waiting task, or free it.
      const next = urgentWaiting.shift() ?? waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

module.exports = { createLimiter };
