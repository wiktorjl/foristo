import { useCallback, useEffect, useRef, useState } from 'react';

// Toasts live at the shell level, but their timer must be cleared with the app.
export default function useToast() {
  const [toastMessage, setToastMessage] = useState(null);
  const [toastCanUndo, setToastCanUndo] = useState(false);
  // Ideas whose branches the toast offers to tidy, or null.
  const [toastTidyIds, setToastTidyIds] = useState(null);
  const timerRef = useRef(null);

  const showToast = useCallback((msg, withUndo = false, { tidyIds = null } = {}) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToastMessage(msg);
    setToastCanUndo(Boolean(withUndo));
    setToastTidyIds(tidyIds);
    timerRef.current = setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
      setToastCanUndo(false);
    }, tidyIds ? 8000 : withUndo ? 4800 : 2400);
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return { toastMessage, toastCanUndo, toastTidyIds, setToastCanUndo, showToast };
}
