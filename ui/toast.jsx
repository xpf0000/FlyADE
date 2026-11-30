import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { t } from './i18n.mjs';

const ToastContext = createContext(null);

export function ToastProvider({ children, initialError }) {
  const [notice, setNotice] = useState(() => initialError ? { text: initialError, error: true } : null);
  const [hosts, setHosts] = useState([]);
  const notify = useCallback((text, error = false) => setNotice({ text, error }), []);
  const registerHost = useCallback(dialog => {
    setHosts(previous => [...previous, dialog]);
    return () => setHosts(previous => previous.filter(host => host !== dialog));
  }, []);
  const service = useMemo(() => ({ notify, registerHost }), [notify, registerHost]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);

  const closeLabel = t('关闭提示');
  return <ToastContext.Provider value={service}>
    {children}
    {notice && createPortal(<div className={notice.error ? 'toast error' : 'toast'} role={notice.error ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      <button type="button" className="icon-button" aria-label={closeLabel} title={closeLabel} onClick={() => setNotice(null)}><X size={15} /></button>
    </div>, hosts.at(-1) ?? document.body)}
  </ToastContext.Provider>;
}

export function useToast() {
  return useContext(ToastContext).notify;
}

export function useModalToastHost(ref) {
  const { registerHost } = useContext(ToastContext);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    const unregister = registerHost(dialog);
    return () => {
      unregister();
      dialog.close();
    };
  }, [ref, registerHost]);
}
