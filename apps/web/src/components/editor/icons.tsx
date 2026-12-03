import type { ReactNode, SVGProps } from 'react';

/** Stroke icons (24×24, currentColor). Decorative by default (aria-hidden). */
type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function make(paths: ReactNode, displayName: string) {
  function Icon({ size = 20, ...rest }: IconProps) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
        {paths}
      </svg>
    );
  }
  Icon.displayName = displayName;
  return Icon;
}

export const IconPlay = make(<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />, 'IconPlay');
export const IconPause = make(
  <>
    <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
    <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
  </>,
  'IconPause',
);
export const IconUndo = make(<path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />, 'IconUndo');
export const IconRedo = make(<path d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />, 'IconRedo');
export const IconCaptions = make(
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M7 12h4M13 12h4M7 15.5h7" />
  </>,
  'IconCaptions',
);
export const IconPalette = make(
  <>
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5c0-4.1-4-7.4-9-7.4Z" />
    <circle cx="7.5" cy="11" r="1.2" fill="currentColor" />
    <circle cx="10.5" cy="7.5" r="1.2" fill="currentColor" />
    <circle cx="15" cy="8" r="1.2" fill="currentColor" />
  </>,
  'IconPalette',
);
export const IconSparkles = make(
  <>
    <path d="M12 3.5 13.6 8l4.4 1.6-4.4 1.6L12 15.7l-1.6-4.5L6 9.6 10.4 8z" />
    <path d="M18.5 14.5 19.3 16.7 21.5 17.5 19.3 18.3 18.5 20.5 17.7 18.3 15.5 17.5 17.7 16.7z" />
  </>,
  'IconSparkles',
);
export const IconTemplate = make(
  <>
    <rect x="3" y="3.5" width="8" height="8" rx="2" />
    <rect x="13" y="3.5" width="8" height="5" rx="2" />
    <rect x="13" y="10.5" width="8" height="10" rx="2" />
    <rect x="3" y="13.5" width="8" height="7" rx="2" />
  </>,
  'IconTemplate',
);
export const IconText = make(<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6" />, 'IconText');
export const IconMedia = make(
  <>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <circle cx="9" cy="10" r="1.8" />
    <path d="m21 16-5-5-8 9" />
  </>,
  'IconMedia',
);
export const IconMusic = make(
  <>
    <path d="M9 18V5.5l11-2V16" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </>,
  'IconMusic',
);
export const IconUpload = make(<path d="M12 16V4m0 0L7 9m5-5 5 5M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />, 'IconUpload');
export const IconDownload = make(<path d="M12 4v12m0 0 5-5m-5 5-5-5M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15" />, 'IconDownload');
export const IconShare = make(
  <>
    <circle cx="18" cy="5.5" r="2.5" />
    <circle cx="6" cy="12" r="2.5" />
    <circle cx="18" cy="18.5" r="2.5" />
    <path d="m8.2 10.8 7.6-4M8.2 13.2l7.6 4" />
  </>,
  'IconShare',
);
export const IconHistory = make(<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4h4M12 7.5V12l3 2" />, 'IconHistory');
export const IconClose = make(<path d="M6 6l12 12M18 6 6 18" />, 'IconClose');
export const IconCheck = make(<path d="m5 12.5 4.5 4.5L19 7.5" />, 'IconCheck');
export const IconSearch = make(
  <>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m20 20-4.2-4.2" />
  </>,
  'IconSearch',
);
export const IconScissors = make(
  <>
    <circle cx="6" cy="6.5" r="2.5" />
    <circle cx="6" cy="17.5" r="2.5" />
    <path d="M8.2 7.8 20 18M8.2 16.2 20 6" />
  </>,
  'IconScissors',
);
export const IconMerge = make(<path d="M7 4v5a5 5 0 0 0 5 5h0a5 5 0 0 1 5 5v1M17 4v5a5 5 0 0 1-2 4" />, 'IconMerge');
export const IconWand = make(<path d="m4 20 11-11M14 4v2M19 9h2M18 4.5l-1.5 1.5M9 3.5v1.5M20 14.5h-1.5M12.5 7.5l4 4" />, 'IconWand');
export const IconChevronRight = make(<path d="m9 5 7 7-7 7" />, 'IconChevronRight');
export const IconChevronLeft = make(<path d="m15 5-7 7 7 7" />, 'IconChevronLeft');
export const IconChevronDown = make(<path d="m5 9 7 7 7-7" />, 'IconChevronDown');
export const IconPlus = make(<path d="M12 5v14M5 12h14" />, 'IconPlus');
export const IconMinus = make(<path d="M5 12h14" />, 'IconMinus');
export const IconTrash = make(<path d="M4.5 7h15M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5h6V7" />, 'IconTrash');
export const IconCoin = make(
  <>
    <ellipse cx="12" cy="7" rx="7" ry="3.2" />
    <path d="M5 7v5c0 1.8 3.1 3.2 7 3.2s7-1.4 7-3.2V7M5 12v5c0 1.8 3.1 3.2 7 3.2s7-1.4 7-3.2v-5" />
  </>,
  'IconCoin',
);
export const IconTimeline = make(
  <>
    <rect x="3" y="5" width="11" height="4" rx="1.2" />
    <rect x="8" y="11" width="13" height="4" rx="1.2" />
    <rect x="3" y="17" width="8" height="3" rx="1.2" />
  </>,
  'IconTimeline',
);
export const IconLayers = make(<path d="m12 3.5 9 5-9 5-9-5zM3 13l9 5 9-5" />, 'IconLayers');
export const IconAlert = make(<path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17.2v.3" />, 'IconAlert');
export const IconLink = make(<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />, 'IconLink');
export const IconVolume = make(<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />, 'IconVolume');
export const IconMute = make(<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5" />, 'IconMute');
export const IconArrowBack = make(<path d="M14 5h5v14h-5M10 8l-4 4 4 4M6 12h10" />, 'IconArrowBack');
export const IconSettings = make(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z" />
  </>,
  'IconSettings',
);
