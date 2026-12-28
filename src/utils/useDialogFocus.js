import { useEffect, useRef } from 'react';
import { registerDialogFocus } from './dialogFocus.mjs';

// Register for the surface's lifetime; responsive modality only toggles trapping.
// Return focus to the trigger when the surface closes, not when it resizes.
export default function useDialogFocus(isOpen, dialogRef, onClose, initialFocusRef, { modal = true } = {}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const modalRef = useRef(modal);
  modalRef.current = modal;
  const registrationRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const registration = registerDialogFocus(dialogRef, () => closeRef.current?.(), initialFocusRef, { modal: modalRef.current });
    registrationRef.current = registration;
    return () => {
      registrationRef.current = null;
      registration.deactivate();
    };
  }, [isOpen, dialogRef, initialFocusRef]);

  useEffect(() => {
    registrationRef.current?.setModal(modal);
  }, [modal]);
}
