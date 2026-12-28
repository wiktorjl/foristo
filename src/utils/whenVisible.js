const callbacks = new Map();
let observer = null;

// Calls onVisible once, when the element is on screen or about to be. Returns a
// function that stops waiting.
export default function whenVisible(element, onVisible) {
  observer ||= new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      const run = callbacks.get(target);
      stop(target);
      run?.();
    }
  }, { rootMargin: '200px' });
  callbacks.set(element, onVisible);
  observer.observe(element);
  return () => stop(element);
}

function stop(element) {
  callbacks.delete(element);
  observer.unobserve(element);
}
