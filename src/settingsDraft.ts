import { createContext, useContext, useEffect } from 'react';

export const SettingsDraftContext = createContext<((dirty: boolean) => void) | null>(null);

export function useSettingsDraft(dirty: boolean) {
  const report = useContext(SettingsDraftContext);
  useEffect(() => {
    report?.(dirty);
    return () => report?.(false);
  }, [dirty, report]);
}
