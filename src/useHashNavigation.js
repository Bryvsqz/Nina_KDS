import { useCallback, useEffect, useState } from 'react';

function readRoute(namespace, fallback, isValid) {
  const prefix = `#${namespace}/`;
  const candidate = window.location.hash.startsWith(prefix)
    ? window.location.hash.slice(prefix.length) : '';
  return isValid(candidate) ? candidate : fallback;
}

export default function useHashNavigation(namespace, fallback, isValid, enabled = true) {
  const [route, setRoute] = useState(() => readRoute(namespace, fallback, isValid));

  useEffect(() => {
    if (!enabled) return undefined;
    function sync() {
      const next = readRoute(namespace, fallback, isValid);
      if (window.location.hash !== `#${namespace}/${next}`) {
        window.history.replaceState(null, '', `#${namespace}/${next}`);
      }
      setRoute(next);
      document.querySelector('main')?.scrollTo(0, 0);
    }
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, [namespace, fallback, isValid, enabled]);

  const navigate = useCallback(next => {
    if (!enabled || !isValid(next) || next === route) return;
    window.history.pushState(null, '', `#${namespace}/${next}`);
    setRoute(next);
    document.querySelector('main')?.scrollTo(0, 0);
  }, [enabled, isValid, namespace, route]);

  return [route, navigate];
}
