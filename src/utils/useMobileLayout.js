import { useEffect, useState } from 'react';
import { isMobileLayout, MOBILE_LAYOUT_QUERY } from './responsiveLayout.mjs';

export default function useMobileLayout() {
  const [isMobile, setIsMobile] = useState(isMobileLayout);
  useEffect(() => {
    const media = window.matchMedia(MOBILE_LAYOUT_QUERY);
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return isMobile;
}
